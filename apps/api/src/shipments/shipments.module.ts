import { Controller, Get, Module, Param, Patch, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { CarriersModule } from '../carriers/carriers.service';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { ShipmentStatus } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { RatesModule } from '../rates/rates.module';
import { CreateShipmentInput, CreateShipmentSchema, ListShipmentsSchema, UpdateShipmentInput, UpdateShipmentSchema } from './shipments.schemas';
import { ShipmentsService } from './shipments.service';

@Controller('shipments')
export class ShipmentsController {
  constructor(
    private readonly shipments: ShipmentsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @RequirePermission('awb:view')
  async list(@ZodQuery(ListShipmentsSchema) q: z.infer<typeof ListShipmentsSchema>, @CurrentUser() user: AuthUser) {
    const and: Prisma.ShipmentWhereInput[] = [this.shipments.hubScope(user)];
    if (user.customerId) and.push({ customerId: user.customerId });
    if (q.q) {
      const term = q.q;
      and.push({
        OR: [
          { awbNo: { contains: term, mode: 'insensitive' } },
          { forwardingNo: { contains: term, mode: 'insensitive' } },
          { referenceNo: { contains: term, mode: 'insensitive' } },
          { consignee: { path: ['name'], string_contains: term } },
        ],
      });
    }
    if (q.customerId) and.push({ customerId: q.customerId });
    if (q.serviceId) and.push({ serviceId: q.serviceId });
    if (q.hubId) and.push({ hubId: q.hubId });
    if (q.status) and.push({ status: { in: q.status.split(',') as ShipmentStatus[] } });
    if (q.destCountry) and.push({ destCountry: q.destCountry.toUpperCase() });
    if (q.from) and.push({ bookingDate: { gte: q.from } });
    if (q.to) and.push({ bookingDate: { lte: new Date(q.to.getTime() + 86_399_999) } });
    if (q.invoiced) and.push(q.invoiced === 'true' ? { invoiceId: { not: null } } : { invoiceId: null });
    if (q.manifested) and.push(q.manifested === 'true' ? { bagId: { not: null } } : { bagId: null });
    const where = { AND: and };
    const [total, items] = await Promise.all([
      this.prisma.shipment.count({ where }),
      this.prisma.shipment.findMany({
        where,
        orderBy: { bookingDate: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        omit: { labelData: true, rateBreakup: true },
        include: {
          customer: { select: { code: true, name: true } },
          service: { select: { code: true, name: true } },
          invoice: { select: { invoiceNo: true } },
        },
      }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items: items.map((s) => this.shipments.redact(s, user)) };
  }

  @Post()
  @RequirePermission('awb:create')
  create(@ZodBody(CreateShipmentSchema) body: CreateShipmentInput, @CurrentUser() user: AuthUser) {
    return this.shipments.create(body, user);
  }

  @Get(':id')
  @RequirePermission('awb:view')
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.shipments.get(id, user);
  }

  @Patch(':id')
  @RequirePermission('awb:update')
  update(@Param('id') id: string, @ZodBody(UpdateShipmentSchema) body: UpdateShipmentInput, @CurrentUser() user: AuthUser) {
    return this.shipments.update(id, body, user);
  }

  /** Hub in-scan by AWB number, optionally with the scale weight. */
  @Post('inscan')
  @RequirePermission('awb:inscan')
  inScan(@ZodBody(z.object({ awbNo: z.string().min(1), weight: z.coerce.number().positive().optional() })) b: { awbNo: string; weight?: number }, @CurrentUser() user: AuthUser) {
    return this.shipments.inScan(b.awbNo, b.weight, user);
  }

  @Post(':id/carrier-book')
  @RequirePermission('awb:carrier_book')
  carrierBook(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.shipments.bookWithCarrier(id, user);
  }

  @Patch(':id/forwarding-no')
  @RequirePermission('awb.vendor:edit')
  forwarding(@Param('id') id: string, @ZodBody(z.object({ forwardingNo: z.string().trim().min(3).max(40) })) b: { forwardingNo: string }, @CurrentUser() user: AuthUser) {
    return this.shipments.setForwardingNo(id, b.forwardingNo, user);
  }

  @Get(':id/label')
  @RequirePermission('awb:view')
  async label(@Param('id') id: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const l = await this.shipments.label(id, user);
    const type = l.format === 'PNG' ? 'image/png' : l.format === 'ZPL' ? 'text/plain' : 'application/pdf';
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `inline; filename="${l.awbNo}.${l.format.toLowerCase()}"`);
    res.send(l.data);
  }

  @Post(':id/cancel')
  @RequirePermission('awb:delete')
  cancel(@Param('id') id: string, @ZodBody(z.object({ reason: z.string().trim().min(3).max(200) })) b: { reason: string }, @CurrentUser() user: AuthUser) {
    return this.shipments.cancel(id, b.reason, user);
  }
}

@Module({
  imports: [RatesModule, CarriersModule],
  providers: [ShipmentsService],
  controllers: [ShipmentsController],
  exports: [ShipmentsService],
})
export class ShipmentsModule {}
