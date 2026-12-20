import { istEnd, istStart } from '../common/dates';
import { BadRequestException, Controller, Delete, Get, Module, Param, Patch, Post, Put, Res } from '@nestjs/common';
import { csvCell, csvObjects } from '../common/csv';
import { IMPORT_COLUMNS, IMPORT_SAMPLE, rowToBooking } from './import';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { CarriersModule } from '../carriers/carriers.service';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { ShipmentStatus } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { RatesModule } from '../rates/rates.module';
import { commercialInvoiceHtml } from './commercial-invoice';
import { CreateShipmentInput, CreateShipmentSchema, ListShipmentsSchema, UpdateShipmentInput, UpdateShipmentSchema, SalesBillingInput, SalesBillingSchema } from './shipments.schemas';
import { ShipmentsService } from './shipments.service';
import { ci, jsonNameContains } from '../common/db';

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
          { awbNo: { contains: term, ...ci() } },
          { forwardingNo: { contains: term, ...ci() } },
          { referenceNo: { contains: term, ...ci() } },
          ...(jsonNameContains('consignee', term) as Prisma.ShipmentWhereInput[]),
        ],
      });
    }
    if (q.customerId) and.push({ customerId: q.customerId });
    if (q.serviceId) and.push({ serviceId: q.serviceId });
    if (q.hubId) and.push({ hubId: q.hubId });
    if (q.status) and.push({ status: { in: q.status.split(',') as ShipmentStatus[] } });
    if (q.destCountry) and.push({ destCountry: q.destCountry.toUpperCase() });
    if (q.from) and.push({ bookingDate: { gte: istStart(q.from) } });
    if (q.to) and.push({ bookingDate: { lte: istEnd(q.to) } });
    if (q.invoiced) and.push(q.invoiced === 'true' ? { invoiceId: { not: null } } : { invoiceId: null });
    if (q.manifested) and.push(q.manifested === 'true' ? { bagId: { not: null } } : { bagId: null });
    if (q.onHold) and.push({ onHold: q.onHold === 'true' });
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

  @Get('import/template')
  @RequirePermission('awb:import')
  template(@Res() res: Response) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="awb-import-template.csv"');
    res.send('\uFEFF' + [IMPORT_COLUMNS.map((c) => c.replace('*', '')).map(csvCell).join(','), IMPORT_SAMPLE.map(csvCell).join(',')].join('\r\n'));
  }

  /**
   * Bulk booking from CSV text (see the template). Each row is validated and
   * booked on its own; the response says which rows failed and why.
   */
  @Post('import')
  @RequirePermission('awb:import')
  async import(@ZodBody(z.object({ csv: z.string().min(1).max(5_000_000), dryRun: z.boolean().default(false) })) b: { csv: string; dryRun: boolean }, @CurrentUser() user: AuthUser) {
    const rows = csvObjects(b.csv);
    if (!rows.length) throw new BadRequestException('CSV has no data rows');
    if (rows.length > 1000) throw new BadRequestException('Max 1000 rows per import');
    const [customers, services] = await Promise.all([
      this.prisma.customer.findMany({ select: { id: true, code: true } }),
      this.prisma.service.findMany({ select: { id: true, code: true } }),
    ]);
    const cust = new Map(customers.map((c) => [c.code, c.id]));
    const svc = new Map(services.map((s) => [s.code, s.id]));
    const results: { row: number; ok: boolean; awbNo?: string; error?: string }[] = [];
    for (const [i, r] of rows.entries()) {
      const row = i + 2; // header is row 1
      try {
        const { customerCode, serviceCode, body } = rowToBooking(r);
        const customerId = cust.get(customerCode);
        const serviceId = svc.get(serviceCode);
        if (!customerId) throw new Error(`Unknown customer code "${customerCode}"`);
        if (!serviceId) throw new Error(`Unknown service code "${serviceCode}"`);
        const parsed = CreateShipmentSchema.safeParse({ ...body, customerId, serviceId });
        if (!parsed.success) throw new Error(parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; '));
        if (b.dryRun) {
          results.push({ row, ok: true, awbNo: parsed.data.awbNo });
          continue;
        }
        const s = await this.shipments.create(parsed.data, user);
        results.push({ row, ok: true, awbNo: s.awbNo });
      } catch (e) {
        const msg = (e as any)?.response?.message ?? (e as Error).message;
        results.push({ row, ok: false, error: Array.isArray(msg) ? msg.join('; ') : String(msg) });
      }
    }
    return { total: rows.length, ok: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, dryRun: b.dryRun, results };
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

  /** Commercial / proforma invoice for export paperwork (HTML, print to PDF). */
  @Get(':id/commercial-invoice')
  @RequirePermission('awb:view')
  async commercialInvoice(@Param('id') id: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const s = await this.shipments.get(id, user);
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: s.customerId }, select: { name: true, iec: true, gstin: true, adCode: true, lutNo: true } });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.send(commercialInvoiceHtml(s, c));
  }

  @Post(':id/hold')
  @RequirePermission('awb:hold')
  hold(@Param('id') id: string, @ZodBody(z.object({ reason: z.string().trim().min(3).max(200) })) b: { reason: string }, @CurrentUser() user: AuthUser) {
    return this.shipments.hold(id, true, b.reason, user);
  }

  @Post(':id/unhold')
  @RequirePermission('awb:hold')
  unhold(@Param('id') id: string, @ZodBody(z.object({ reason: z.string().trim().max(200).optional() })) b: { reason?: string }, @CurrentUser() user: AuthUser) {
    return this.shipments.hold(id, false, b.reason ?? '', user);
  }

  /** Who did what to this AWB: edits, holds, scans and status changes, newest first. */
  @Get(':id/history')
  @RequirePermission('awb:view')
  history(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.shipments.history(id, user);
  }

  /** Sales billing tab: manual freight, FSC, charges, discount or reverse total. */
  @Put(':id/sales-billing')
  @RequirePermission('awb.sales:edit')
  salesBilling(@Param('id') id: string, @ZodBody(SalesBillingSchema) b: SalesBillingInput, @CurrentUser() user: AuthUser) {
    return this.shipments.setSalesBilling(id, b, user);
  }

  /** Back to the contract price. */
  @Delete(':id/sales-billing')
  @RequirePermission('awb.sales:edit')
  resetSalesBilling(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.shipments.setSalesBilling(id, null, user);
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
