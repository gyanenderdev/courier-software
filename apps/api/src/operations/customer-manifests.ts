/**
 * ITD "Customer Incoming Transfer Manifest": a customer hands over many AWBs in one go.
 * The customer makes it on the portal (or staff make it for them); the hub then receives it by
 * scanning each AWB, which in-scans the shipment. Status: SUBMITTED -> PARTIAL -> RECEIVED (or CANCELLED).
 */
import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { csvCell } from '../common/csv';
import { ci } from '../common/db';
import { assertHub, yymmdd } from '../common/scope';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { customerSection } from '../masters/party-settings';
import { PortalGuard } from '../portal/portal.module';
import { PrismaService } from '../prisma/prisma.service';
import { istRange } from '../reports/aggregate';
import { ShipmentsModule } from '../shipments/shipments.module';
import { ShipmentsService } from '../shipments/shipments.service';

const awbList = z.array(z.string().trim().min(1).max(40)).min(1).max(500);
const CreateSchema = z.object({
  customerId: z.string(),
  hubId: z.string().optional().nullable(),
  awbNos: awbList,
  bags: z.coerce.number().int().min(0).max(9999).default(0),
  vehicleNo: z.string().trim().max(20).optional().nullable(),
  remarks: z.string().trim().max(300).optional().nullable(),
});
const PortalCreateSchema = CreateSchema.omit({ customerId: true, hubId: true });
const ListSchema = z.object({
  manifestNo: z.string().trim().optional(),
  customerId: z.string().optional(),
  hubId: z.string().optional(),
  awbNo: z.string().trim().optional(),
  status: z.enum(['SUBMITTED', 'PARTIAL', 'RECEIVED', 'CANCELLED']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const ReceiveSchema = z.object({ awbNo: z.string().trim().min(1), weight: z.coerce.number().positive().optional() });

/** AWBs a customer may still hand over: their own, not yet received at a hub, not on another live manifest. */
const OPEN_STATUSES = ['BOOKED', 'PICKED_UP'] as const;
const itemShipment = { select: { id: true, awbNo: true, bookingDate: true, status: true, pieces: true, actualWeight: true, chargeableWeight: true, destCountry: true, destCity: true, consignee: true, inScannedAt: true, inScanWeight: true, service: { select: { code: true } } } } as const;

@Injectable()
export class CustomerManifestService {
  constructor(private readonly prisma: PrismaService, private readonly shipments: ShipmentsService) {}

  available(customerId: string) {
    return this.prisma.shipment.findMany({
      where: { customerId, status: { in: [...OPEN_STATUSES] }, inScannedAt: null, customerManifestItems: { none: { manifest: { status: { not: 'CANCELLED' } } } } },
      orderBy: { bookingDate: 'desc' },
      take: 500,
      select: { id: true, awbNo: true, bookingDate: true, pieces: true, actualWeight: true, destCountry: true, consignee: true, referenceNo: true },
    });
  }

  async create(b: z.infer<typeof CreateSchema>, u: AuthUser) {
    const customer = await this.prisma.customer.findUnique({ where: { id: b.customerId } });
    if (!customer) throw new BadRequestException('Unknown customer');
    const hubId = b.hubId || customerSection(customer.settings, 'portal').pickupHubId || customer.originHubId || null;
    if (hubId && !(await this.prisma.hub.findUnique({ where: { id: hubId } }))) throw new BadRequestException('Unknown hub');
    const awbs = [...new Set(b.awbNos.map((a) => a.toUpperCase()))];
    const ok = await this.available(customer.id);
    const byAwb = new Map(ok.map((s) => [s.awbNo, s]));
    const bad = awbs.filter((a) => !byAwb.has(a));
    if (bad.length) throw new BadRequestException(`These AWBs can't go on a manifest (not yours, already received, or on another manifest): ${bad.slice(0, 20).join(', ')}`);
    const m = await this.prisma.$transaction(async (tx) => {
      const manifestNo = await nextNumber(tx, `CM${yymmdd()}`, 3);
      return tx.customerManifest.create({
        data: { manifestNo, customerId: customer.id, hubId, bags: b.bags, vehicleNo: b.vehicleNo ?? null, remarks: b.remarks ?? null, createdById: u.id, items: { create: awbs.map((a) => ({ shipmentId: byAwb.get(a)!.id })) } },
      });
    });
    await audit(this.prisma, u.id, 'customer_manifest', m.id, 'create', { awbs: awbs.length });
    return this.get(m.id);
  }

  async list(q: z.infer<typeof ListSchema>, u: AuthUser, customerId?: string) {
    const mine = customerId || u.permissions.includes('*') || u.hubIds.length === 0 ? undefined : u.hubIds;
    const where: Prisma.CustomerManifestWhereInput = {
      customerId: customerId ?? (q.customerId || undefined),
      hubId: q.hubId || undefined,
      status: q.status,
      manifestNo: q.manifestNo ? { contains: q.manifestNo.toUpperCase(), ...ci() } : undefined,
      manifestDate: q.from || q.to ? istRange(q.from ?? '2000-01-01', q.to ?? '2999-12-31') : undefined,
      items: q.awbNo ? { some: { shipment: { awbNo: q.awbNo.toUpperCase() } } } : undefined,
      AND: mine ? [{ OR: [{ hubId: null }, { hubId: { in: mine } }] }] : undefined,
    };
    const rows = await this.prisma.customerManifest.findMany({
      where, orderBy: { manifestDate: 'desc' }, take: 300,
      include: { customer: { select: { code: true, name: true } }, hub: { select: { code: true } }, items: { select: { receivedAt: true, shipment: { select: { pieces: true, actualWeight: true } } } } },
    });
    return rows.map(({ items, ...m }) => ({
      ...m,
      awbs: items.length,
      parcels: items.reduce((t, i) => t + i.shipment.pieces, 0),
      weight: Math.round(items.reduce((t, i) => t + Number(i.shipment.actualWeight), 0) * 1000) / 1000,
      received: items.filter((i) => i.receivedAt).length,
    }));
  }

  async get(id: string, customerId?: string) {
    const m = await this.prisma.customerManifest.findFirst({
      where: { OR: [{ id }, { manifestNo: id.toUpperCase() }], customerId },
      include: { customer: { select: { id: true, code: true, name: true } }, hub: { select: { id: true, code: true, name: true } }, items: { include: { shipment: itemShipment }, orderBy: { shipment: { awbNo: 'asc' } } } },
    });
    if (!m) throw new NotFoundException('Manifest not found');
    return m;
  }

  private async settle(id: string) {
    const items = await this.prisma.customerManifestItem.findMany({ where: { manifestId: id }, select: { receivedAt: true } });
    const got = items.filter((i) => i.receivedAt).length;
    const status = got === 0 ? 'SUBMITTED' : got === items.length ? 'RECEIVED' : 'PARTIAL';
    await this.prisma.customerManifest.update({ where: { id }, data: { status, receivedAt: status === 'RECEIVED' ? new Date() : null } });
  }

  /** Scan one AWB of the manifest at the hub: in-scans it (with the weight, if given) and ticks it. */
  async receive(id: string, b: z.infer<typeof ReceiveSchema>, u: AuthUser) {
    const m = await this.get(id);
    if (m.hubId) assertHub(u, m.hubId);
    if (m.status === 'CANCELLED') throw new BadRequestException('This manifest is cancelled');
    const awb = b.awbNo.toUpperCase();
    const item = m.items.find((i) => i.shipment.awbNo === awb);
    if (!item) throw new BadRequestException(`${awb} is not on manifest ${m.manifestNo}`);
    if (item.receivedAt) throw new BadRequestException(`${awb} is already received`);
    if (!item.shipment.inScannedAt) await this.shipments.inScan(item.shipment.id, b.weight, u);
    await this.prisma.customerManifestItem.update({ where: { id: item.id }, data: { receivedAt: new Date(), receivedById: u.id } });
    await this.settle(m.id);
    await audit(this.prisma, u.id, 'customer_manifest', m.id, 'receive', { awb });
    return this.get(m.id);
  }

  /** Receive every AWB not yet received (no weights: the booked weight stays). */
  async receiveAll(id: string, u: AuthUser) {
    const m = await this.get(id);
    if (m.hubId) assertHub(u, m.hubId);
    if (m.status === 'CANCELLED') throw new BadRequestException('This manifest is cancelled');
    for (const i of m.items.filter((x) => !x.receivedAt)) {
      if (!i.shipment.inScannedAt) await this.shipments.inScan(i.shipment.id, undefined, u);
      await this.prisma.customerManifestItem.update({ where: { id: i.id }, data: { receivedAt: new Date(), receivedById: u.id } });
    }
    await this.settle(m.id);
    await audit(this.prisma, u.id, 'customer_manifest', m.id, 'receive_all');
    return this.get(m.id);
  }

  async cancel(id: string, u: AuthUser, customerId?: string) {
    const m = await this.get(id, customerId);
    if (m.items.some((i) => i.receivedAt)) throw new BadRequestException('Some AWBs are already received; this manifest cannot be cancelled');
    if (m.status === 'CANCELLED') return m;
    await this.prisma.customerManifest.update({ where: { id: m.id }, data: { status: 'CANCELLED' } });
    await audit(this.prisma, u.id, 'customer_manifest', m.id, 'cancel');
    return this.get(m.id);
  }
}

@Controller('customer-manifests')
export class CustomerManifestsController {
  constructor(private readonly svc: CustomerManifestService) {}

  @Get() @RequirePermission('transfer:view')
  list(@ZodQuery(ListSchema) q: z.infer<typeof ListSchema>, @CurrentUser() u: AuthUser) { return this.svc.list(q, u); }

  @Get('export.csv') @RequirePermission('transfer:export')
  async csv(@ZodQuery(ListSchema) q: z.infer<typeof ListSchema>, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const rows = await this.svc.list(q, u);
    const line = (x: unknown[]) => x.map(csvCell).join(',');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="customer-incoming-manifests.csv"');
    res.send('\uFEFF' + [line(['Manifest No.', 'Manifest Date', 'Customer Code', 'Customer Name', 'Hub', 'No of AWBs', 'No of Parcels', 'Weight', 'Received', 'Bags', 'Status', 'Created']),
      ...rows.map((m) => line([m.manifestNo, m.manifestDate.toISOString().slice(0, 10), m.customer.code, m.customer.name, m.hub?.code ?? '', m.awbs, m.parcels, m.weight, m.received, m.bags, m.status, m.createdAt.toISOString()]))].join('\r\n'));
  }

  @Get('available/:customerId') @RequirePermission('transfer:create')
  available(@Param('customerId') customerId: string) { return this.svc.available(customerId); }

  @Post() @RequirePermission('transfer:create')
  create(@ZodBody(CreateSchema) b: z.infer<typeof CreateSchema>, @CurrentUser() u: AuthUser) { return this.svc.create(b, u); }

  @Get(':id') @RequirePermission('transfer:view')
  get(@Param('id') id: string) { return this.svc.get(id); }

  @Post(':id/receive') @RequirePermission('awb:inscan')
  receive(@Param('id') id: string, @ZodBody(ReceiveSchema) b: z.infer<typeof ReceiveSchema>, @CurrentUser() u: AuthUser) { return this.svc.receive(id, b, u); }

  @Post(':id/receive-all') @RequirePermission('awb:inscan')
  receiveAll(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.receiveAll(id, u); }

  @Post(':id/cancel') @RequirePermission('transfer:update')
  cancel(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.cancel(id, u); }
}

@Controller('portal/manifests')
@UseGuards(PortalGuard)
export class PortalManifestsController {
  constructor(private readonly svc: CustomerManifestService, private readonly prisma: PrismaService) {}

  private async open(u: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { id: u.customerId! }, select: { settings: true, active: true } });
    if (!c?.active || !customerSection(c.settings, 'portal').allowBooking) throw new ForbiddenException('Manifests are not open for your account. Please contact us.');
  }

  @Get() @RequirePermission('portal:use')
  list(@ZodQuery(ListSchema) q: z.infer<typeof ListSchema>, @CurrentUser() u: AuthUser) { return this.svc.list(q, u, u.customerId!); }

  @Get('available') @RequirePermission('portal:use')
  available(@CurrentUser() u: AuthUser) { return this.svc.available(u.customerId!); }

  @Post() @RequirePermission('portal:use')
  async create(@ZodBody(PortalCreateSchema) b: z.infer<typeof PortalCreateSchema>, @CurrentUser() u: AuthUser) {
    await this.open(u);
    return this.svc.create({ ...b, customerId: u.customerId!, hubId: null }, u);
  }

  @Get(':id') @RequirePermission('portal:use')
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.get(id, u.customerId!); }

  @Post(':id/cancel') @RequirePermission('portal:use')
  cancel(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.cancel(id, u, u.customerId!); }
}

@Module({
  imports: [ShipmentsModule],
  providers: [CustomerManifestService, PortalGuard],
  controllers: [CustomerManifestsController, PortalManifestsController],
})
export class CustomerManifestsModule {}
