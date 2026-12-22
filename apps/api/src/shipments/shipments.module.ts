import { istEnd, istStart } from '../common/dates';
import { BadRequestException, Controller, Delete, Get, Module, Param, Patch, Post, Put, Res } from '@nestjs/common';
import { csvCell, csvObjects } from '../common/csv';
import { hasPermission } from '../auth/permissions';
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
import { awbLabelHtml } from './awb-label';
import { bookingFieldCatalog, bookingSections } from './booking-fields';
import { auditChange } from '../common/audit';
import { CreateShipmentInput, CreateShipmentSchema, ListShipmentsSchema, UpdateShipmentInput, UpdateShipmentSchema, SalesBillingInput, SalesBillingSchema } from './shipments.schemas';
import { ShipmentsService } from './shipments.service';
import { ci, jsonKeyContains, jsonNameContains } from '../common/db';
import { BAGGED } from '../manifests/split-awb';

@Controller('shipments')
export class ShipmentsController {
  constructor(
    private readonly shipments: ShipmentsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @RequirePermission('awb:view')
  async list(@ZodQuery(ListShipmentsSchema) q: z.infer<typeof ListShipmentsSchema>, @CurrentUser() user: AuthUser) {
    const where = this.where(q, user);
    const [total, items] = await Promise.all([
      this.prisma.shipment.count({ where }),
      this.prisma.shipment.findMany({
        where,
        orderBy: SORTS[q.sort],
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

  private where(q: z.infer<typeof ListShipmentsSchema>, user: AuthUser): Prisma.ShipmentWhereInput {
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
    if (q.manifested) and.push(q.manifested === 'true' ? BAGGED : { NOT: BAGGED });
    if (q.onHold) and.push({ onHold: q.onHold === 'true' });
    for (const x of listFilters(q)) and.push(x);
    return { AND: and };
  }

  /** ITD "Export" on All AWB Entry: the filtered list as CSV (up to 20,000 rows). */
  @Get('export.csv')
  @RequirePermission('awb:export')
  async exportCsv(@ZodQuery(ListShipmentsSchema) q: z.infer<typeof ListShipmentsSchema>, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const rows = await this.prisma.shipment.findMany({
      where: this.where(q, user), orderBy: SORTS[q.sort], take: 20_000,
      select: {
        awbNo: true, bookingDate: true, forwardingNo: true, referenceNo: true, pieces: true, actualWeight: true, chargeableWeight: true, productCode: true, status: true,
        originCountry: true, destCountry: true, destCity: true, shipper: true, consignee: true, contents: true, declaredValue: true, currency: true, paymentMode: true,
        taxableAmount: true, inScannedAt: true, deliveredAt: true,
        customer: { select: { code: true, name: true } }, service: { select: { code: true, vendor: { select: { code: true } } } }, invoice: { select: { invoiceNo: true } },
      },
    });
    const vendor = hasPermission(user.permissions, 'awb.vendor:view');
    const head = ['AWB Number', 'Booking Date', 'Forwarding Number', 'Reference', 'PCS', 'Actual Wt', 'Chargeable Wt', 'Customer Code', 'Customer', 'Product', 'Service', ...(vendor ? ['Vendor'] : []), 'Origin', 'Destination', 'Dest. City', 'Shipper', 'Consignee', 'Contents', 'Declared Value', 'Currency', 'Payment', 'Status', 'Inscan', 'Delivered', 'Invoice No.', 'Taxable Amount'];
    const name = (a: unknown) => ((a as { name?: string } | null)?.name ?? '');
    const lines = rows.map((r) => [r.awbNo, r.bookingDate.toISOString(), r.forwardingNo ?? '', r.referenceNo ?? '', r.pieces, Number(r.actualWeight), Number(r.chargeableWeight), r.customer.code, r.customer.name, r.productCode ?? '', r.service.code, ...(vendor ? [r.service.vendor.code] : []), r.originCountry, r.destCountry, r.destCity ?? '', name(r.shipper), name(r.consignee), r.contents ?? '', Number(r.declaredValue), r.currency, r.paymentMode, r.status, r.inScannedAt?.toISOString() ?? '', r.deliveredAt?.toISOString() ?? '', r.invoice?.invoiceNo ?? '', Number(r.taxableAmount)]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="awbs.csv"');
    res.send('\uFEFF' + [head, ...lines].map((l) => l.map(csvCell).join(',')).join('\r\n'));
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

  /** ITD booking form sections (extra fields and carrier API blocks) for the web form. */
  @Get('booking-fields')
  @RequirePermission('awb:view')
  async bookingFields() {
    const layout = await this.prisma.masterRecord.findUnique({ where: { type_code: { type: 'app-setting', code: 'BOOKING_FORM' } }, select: { data: true } });
    const hidden = ((layout?.data as { hidden?: string[] } | null)?.hidden ?? []).filter((g) => bookingSections().includes(g));
    return { ...bookingFieldCatalog(), sections: bookingSections(), hidden };
  }

  /** Booking form layout: sections hidden for everyone (a hidden section still shows when an AWB has data in it). */
  @Put('booking-fields/layout')
  @RequirePermission('masters:update')
  async bookingLayout(@ZodBody(z.object({ hidden: z.array(z.string().max(60)).max(50) })) b: { hidden: string[] }, @CurrentUser() u: AuthUser) {
    const bad = b.hidden.filter((g) => !bookingSections().includes(g));
    if (bad.length) throw new BadRequestException(`Unknown section: ${bad.join(', ')}`);
    const key = { type: 'app-setting', code: 'BOOKING_FORM' };
    const old = await this.prisma.masterRecord.findUnique({ where: { type_code: key } });
    const data = { hidden: [...new Set(b.hidden)] };
    const rec = old
      ? await this.prisma.masterRecord.update({ where: { id: old.id }, data: { data } })
      : await this.prisma.masterRecord.create({ data: { ...key, name: 'Booking form layout', data, createdById: u.id } });
    await auditChange(this.prisma, u.id, 'master', rec.id, { hidden: (old?.data as { hidden?: string[] } | null)?.hidden ?? [] }, data, 'booking_layout');
    return this.bookingFields();
  }

  /** Own AWB labels, one 4x6 page each (ITD bulk label print). ids: AWB nos. or ids, comma separated. */
  @Get('awb-labels')
  @RequirePermission('awb:view')
  async awbLabels(@ZodQuery(z.object({ ids: z.string().min(1).max(20_000) })) q: { ids: string }, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const keys = [...new Set(q.ids.split(/[\s,]+/).filter(Boolean))].slice(0, 500);
    const list = [];
    for (const k of keys) list.push(await this.shipments.get(k, user));
    await this.printed(list.map((s) => s.id), user, 'awb');
    this.sendLabels(res, list);
  }

  /** Every label print is logged: it drives the "label printed / printed again" alerts. */
  private async printed(ids: string[], user: AuthUser, kind: 'awb' | 'carrier') {
    if (ids.length) await this.prisma.auditLog.createMany({ data: ids.map((entityId) => ({ userId: user.id, entity: 'shipment', entityId, action: 'label_print', data: { kind } })) });
  }

  @Get(':id/awb-label')
  @RequirePermission('awb:view')
  async awbLabel(@Param('id') id: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const s = await this.shipments.get(id, user);
    await this.printed([s.id], user, 'awb');
    this.sendLabels(res, [s]);
  }

  private sendLabels(res: Response, list: any[]) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:");
    res.send(awbLabelHtml(list));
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
    await this.printed([l.id], user, 'carrier');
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

const SORTS = {
  booking_desc: { bookingDate: 'desc' },
  booking_asc: { bookingDate: 'asc' },
  awb_asc: { awbNo: 'asc' },
  awb_desc: { awbNo: 'desc' },
} as const;

/** The extra ITD "All AWB Entry" filters, each an AND condition. */
export function listFilters(q: z.infer<typeof ListShipmentsSchema>): Prisma.ShipmentWhereInput[] {
  const out: Prisma.ShipmentWhereInput[] = [];
  const has = (t?: string) => ({ contains: t!, ...ci() });
  const range = (from?: Date, to?: Date) => ({ gte: from ? istStart(from) : undefined, lte: to ? istEnd(to) : undefined });
  if (q.awbFrom || q.awbTo) out.push({ awbNo: { gte: q.awbFrom?.toUpperCase(), lte: q.awbTo?.toUpperCase() } });
  if (q.parentCustomerId) out.push({ customer: { OR: [{ id: q.parentCustomerId }, { parentCustomerId: q.parentCustomerId }] } });
  if (q.vendorId) out.push({ OR: [{ costVendorId: q.vendorId }, { costVendorId: null, service: { vendorId: q.vendorId } }] });
  if (q.productCode) out.push({ productCode: q.productCode });
  if (q.mode) out.push({ service: { mode: q.mode } });
  if (q.docType) out.push({ docType: q.docType });
  if (q.paymentMode) out.push({ paymentMode: q.paymentMode });
  if (q.companyId) out.push({ companyId: q.companyId });
  if (q.salesmanId) out.push({ salesmanId: q.salesmanId });
  if (q.createdById) out.push({ createdById: q.createdById });
  if (q.forwardingNo) out.push({ OR: [{ forwardingNo: has(q.forwardingNo) }, { forwardingNo2: has(q.forwardingNo) }, { forwardingNo3: has(q.forwardingNo) }] });
  if (q.referenceNo) out.push({ referenceNo: has(q.referenceNo) });
  if (q.mawbNo) out.push({ mawbNo: has(q.mawbNo) });
  if (q.destCity) out.push({ destCity: has(q.destCity) });
  if (q.destPincode) out.push({ destPincode: q.destPincode });
  if (q.contents) out.push({ contents: has(q.contents) });
  if (q.shipperName) out.push(jsonKeyContains('shipper', 'name', q.shipperName) as Prisma.ShipmentWhereInput);
  if (q.shipperCity) out.push(jsonKeyContains('shipper', 'city', q.shipperCity) as Prisma.ShipmentWhereInput);
  if (q.shipperPhone) out.push(jsonKeyContains('shipper', 'phone', q.shipperPhone) as Prisma.ShipmentWhereInput);
  if (q.consigneeName) out.push(jsonKeyContains('consignee', 'name', q.consigneeName) as Prisma.ShipmentWhereInput);
  if (q.consigneePhone) out.push(jsonKeyContains('consignee', 'phone', q.consigneePhone) as Prisma.ShipmentWhereInput);
  if (q.inscanFrom || q.inscanTo) out.push({ inScannedAt: range(q.inscanFrom, q.inscanTo) });
  if (q.invoiceFrom || q.invoiceTo) out.push({ invoice: { invoiceDate: range(q.invoiceFrom, q.invoiceTo) } });
  if (q.createdFrom || q.createdTo) out.push({ createdAt: range(q.createdFrom, q.createdTo) });
  if (q.inscanned) out.push({ inScannedAt: q.inscanned === 'true' ? { not: null } : null });
  if (q.delivered) out.push(q.delivered === 'true' ? { status: 'DELIVERED' } : { status: { not: 'DELIVERED' } });
  if (q.oda) out.push({ isOda: q.oda === 'true' });
  return out;
}
