/**
 * Report builder (ITD Master > Report Master + the 59 custom report links).
 * A saved report = an ordered list of AWB columns + filter switches + who may run it.
 * Running it takes the usual filters (dates, customer, service, hub, AWB) on top.
 */
import { BadRequestException, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { audit } from '../common/audit';
import { csvCell } from '../common/csv';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PortalGuard } from '../portal/portal.module';
import { PrismaService } from '../prisma/prisma.service';
import { istDay, istRange } from './aggregate';
import { UNMANIFESTED } from '../manifests/split-awb';
import { chargeColumns, ITD_REPORT_COLUMNS, ReportCtx } from './itd-columns';

type Row = Prisma.ShipmentGetPayload<{ include: typeof INCLUDE }>;
const INCLUDE = {
  customer: { select: { code: true, name: true, gstin: true, city: true, accountCode: true, customerType: true } },
  service: { select: { code: true, name: true, mode: true, vendor: { select: { code: true, name: true } } } },
  hub: { select: { code: true, name: true } },
  invoice: { select: { invoiceNo: true, invoiceDate: true, einvoice: { select: { status: true, irn: true, ackNo: true, ackDate: true } } } },
  bag: { select: { bagNo: true, manifest: { select: { manifestNo: true, createdAt: true, mawbNo: true, flightNo: true, runNo: true, vendorWeight: true } } } },
  pickupRequest: { select: { pickupNo: true, commitId: true } },
  items: { select: { description: true, hsCode: true, quantity: true, unitValue: true, igstAmount: true } },
  events: { orderBy: { eventAt: 'desc' }, take: 1, select: { code: true, description: true, eventAt: true, location: true } },
  drsItems: { orderBy: { id: 'desc' }, take: 1, select: { result: true, reason: true, drs: { select: { drsNo: true, date: true, createdAt: true, vehicleNo: true, hub: { select: { code: true } }, deliveryBoy: { select: { name: true } } } } } },
  boxes: { select: { length: true, breadth: true, height: true, weight: true, count: true } },
} satisfies Prisma.ShipmentInclude;

export interface ReportColumn {
  key: string;
  label: string;
  group: string;
  /** cost / vendor columns: need awb.vendor:view and never shown on the portal */
  cost?: boolean;
  num?: boolean;
  get: (s: Row, ctx: ReportCtx) => unknown;
}

const addr = (j: unknown) => (j ?? {}) as Record<string, string | undefined>;
const day = (d: Date | null | undefined) => (d ? istDay(d) : '');
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const C = (group: string, key: string, label: string, get: ReportColumn['get'], extra: Partial<ReportColumn> = {}): ReportColumn => ({ key, label, group, get, ...extra });
const N = (group: string, key: string, label: string, get: ReportColumn['get'], extra: Partial<ReportColumn> = {}) => C(group, key, label, (s, ctx) => n(get(s, ctx)), { num: true, ...extra });

export const REPORT_COLUMNS: ReportColumn[] = [
  // AWB
  C('AWB', 'awbNo', 'AWB number', (s) => s.awbNo),
  C('AWB', 'bookingDate', 'Booking date', (s) => day(s.bookingDate)),
  C('AWB', 'bookingTime', 'Booking time', (s) => new Date(s.bookingDate.getTime() + 5.5 * 3600_000).toISOString().slice(11, 16)),
  C('AWB', 'status', 'AWB status', (s) => s.status),
  C('AWB', 'onHold', 'On hold', (s) => (s.onHold ? 'Yes' : '')),
  C('AWB', 'holdReason', 'Hold reason', (s) => s.holdReason ?? ''),
  C('AWB', 'docType', 'Type (DOX/NDOX)', (s) => s.docType),
  C('AWB', 'product', 'Product', (s) => s.productCode ?? ''),
  C('AWB', 'referenceNo', 'Reference number', (s) => s.referenceNo ?? ''),
  C('AWB', 'forwardingNo', 'Forwarding number 1', (s) => s.forwardingNo ?? ''),
  C('AWB', 'forwardingNo2', 'Forwarding number 2', (s) => s.forwardingNo2 ?? ''),
  C('AWB', 'mawbNo', 'MAWB no.', (s) => s.mawbNo ?? s.bag?.manifest?.mawbNo ?? ''),
  C('AWB', 'contents', 'Content', (s) => s.contents ?? ''),
  C('AWB', 'paymentMode', 'Payment method', (s) => s.paymentMode),
  C('AWB', 'ewayBillNo', 'E-way bill', (s) => s.ewayBillNo ?? ''),
  C('AWB', 'poNumber', 'PO number', (s) => s.poNumber ?? ''),
  C('AWB', 'projectCode', 'Project', (s) => s.projectCode ?? ''),
  C('AWB', 'remarks', 'Remarks', (s) => s.remarks ?? ''),
  C('AWB', 'appointmentDate', 'Appointment date', (s) => day(s.appointmentAt)),
  ...([['tokenNo', 'Token no.'], ['jobNo', 'Job number'], ['shippingBillNo', 'Shipping bill no.'], ['entryNo', 'Entry number'], ['uspsNo', 'USPS number'], ['runNo', 'Run number'], ['forwarder', 'Forwarder'], ['brand', 'Brand'], ['estimateNo', 'Estimate no.'], ['projectName', 'Project name']] as const).map(([k, l]) =>
    C('AWB', k, l, (s) => String(((s.bookingExtra ?? {}) as Record<string, unknown>)[k] ?? '')),
  ),
  C('AWB', 'materials', 'Materials', (s) => ((s.materials ?? []) as { name: string; quantity: number }[]).map((m) => `${m.name} x${m.quantity}`).join('; ')),
  N('AWB', 'materialAmount', 'Material amount', (s) => ((s.materials ?? []) as { amount: number }[]).reduce((t, m) => t + Number(m.amount || 0), 0)),
  C('AWB', 'csbForm', 'CSB form', (s) => s.csbForm ?? ''),
  C('AWB', 'exportType', 'Export type', (s) => s.exportType ?? ''),
  C('AWB', 'incoterm', 'Incoterm', (s) => s.incoterm ?? ''),
  N('AWB', 'declaredValue', 'Shipment value', (s) => s.declaredValue),
  C('AWB', 'currency', 'Currency', (s) => s.currency),
  C('AWB', 'isOda', 'ODA', (s) => (s.isOda ? 'Yes' : '')),
  // Parties
  C('Customer', 'customerCode', 'Customer code', (s) => s.customer.code),
  C('Customer', 'customerName', 'Customer', (s) => s.customer.name),
  C('Customer', 'customerGstin', 'Customer GSTIN', (s) => s.customer.gstin ?? ''),
  C('Shipper', 'shipperName', 'Shipper name', (s) => addr(s.shipper).name ?? ''),
  C('Shipper', 'shipperCompany', 'Shipper company', (s) => addr(s.shipper).company ?? ''),
  C('Shipper', 'shipperPhone', 'Shipper contact', (s) => addr(s.shipper).phone ?? ''),
  C('Shipper', 'shipperCity', 'Shipper city', (s) => addr(s.shipper).city ?? ''),
  C('Shipper', 'shipperState', 'Shipper state', (s) => addr(s.shipper).state ?? ''),
  C('Shipper', 'shipperPincode', 'Shipper pincode', (s) => addr(s.shipper).pincode ?? ''),
  C('Consignee', 'consigneeName', 'Consignee name', (s) => addr(s.consignee).name ?? ''),
  C('Consignee', 'consigneeCompany', 'Consignee company', (s) => addr(s.consignee).company ?? ''),
  C('Consignee', 'consigneePhone', 'Consignee contact', (s) => addr(s.consignee).phone ?? ''),
  C('Consignee', 'consigneeAddress', 'Consignee address', (s) => [addr(s.consignee).line1, addr(s.consignee).line2].filter(Boolean).join(', ')),
  C('Consignee', 'consigneeCity', 'Consignee city', (s) => s.destCity ?? addr(s.consignee).city ?? ''),
  C('Consignee', 'consigneeState', 'Consignee state', (s) => addr(s.consignee).state ?? ''),
  C('Consignee', 'consigneePincode', 'Consignee pincode', (s) => s.destPincode ?? ''),
  C('Consignee', 'destination', 'Destination country', (s) => s.destCountry),
  C('Consignee', 'origin', 'Origin country', (s) => s.originCountry),
  // Route
  C('Route', 'hub', 'Origin hub', (s) => s.hub?.code ?? ''),
  C('Route', 'serviceCode', 'Service code', (s) => s.service.code),
  C('Route', 'service', 'Service', (s) => s.service.name),
  C('Route', 'mode', 'Mode', (s) => s.service.mode),
  C('Route', 'vendorCode', 'Vendor code', (s) => s.service.vendor.code, { cost: true }),
  C('Route', 'vendor', 'Vendor', (s) => s.service.vendor.name, { cost: true }),
  C('Route', 'bagNo', 'Bag no.', (s) => s.bag?.bagNo ?? ''),
  C('Route', 'manifestNo', 'Manifest no.', (s) => s.bag?.manifest?.manifestNo ?? ''),
  C('Route', 'manifestDate', 'Manifest date', (s) => day(s.bag?.manifest?.createdAt)),
  C('Route', 'flightNo', 'Flight no.', (s) => s.bag?.manifest?.flightNo ?? ''),
  C('Route', 'inScanDate', 'In-scan date', (s) => day(s.inScannedAt)),
  C('Route', 'expectedDelivery', 'Expected delivery (EDD)', (s) => day(s.expectedDeliveryAt)),
  C('Route', 'deliveryDate', 'Delivery date', (s) => day(s.deliveredAt)),
  C('Route', 'receiverName', 'Receiver name', (s) => s.receiverName ?? ''),
  C('Route', 'podUploaded', 'POD uploaded', (s) => (s.podPath ? 'Yes' : 'No')),
  C('Route', 'carrierStatus', 'Carrier status', (s) => s.carrierStatus ?? ''),
  // Weight
  N('Weight', 'pieces', 'PCS', (s) => s.pieces),
  N('Weight', 'actualWeight', 'Actual weight', (s) => s.actualWeight),
  N('Weight', 'volumetricWeight', 'Volumetric weight', (s) => s.volumetricWeight),
  N('Weight', 'chargeableWeight', 'Chargeable weight', (s) => s.chargeableWeight),
  N('Weight', 'consignerWeight', 'Consigner weight', (s) => s.consignerWeight),
  N('Weight', 'addWeight', 'ADD weight', (s) => s.addWeight),
  N('Weight', 'inScanWeight', 'In-scan weight', (s) => s.inScanWeight),
  N('Weight', 'vendorWeight', 'Vendor weight', (s) => s.vendorWeight, { cost: true }),
  C('Weight', 'dimensions', 'Dimensions', (s) => s.boxes.map((b) => `${n(b.length)}x${n(b.breadth)}x${n(b.height)}${b.count && b.count > 1 ? ` x${b.count}` : ''}`).join('; ')),
  // Billing
  N('Billing', 'freight', 'Freight', (s) => s.freight),
  N('Billing', 'fuelSurcharge', 'FSC', (s) => s.fuelSurcharge),
  N('Billing', 'otherCharges', 'Other charges', (s) => s.otherCharges),
  N('Billing', 'discount', 'Discount', (s) => s.discount),
  N('Billing', 'taxableAmount', 'Sub total (taxable)', (s) => s.taxableAmount),
  N('Billing', 'nonTaxable', 'Non-taxable', (s) => s.nonTaxableAmount),
  N('Billing', 'codAmount', 'COD amount', (s) => s.codAmount),
  C('Billing', 'invoiceNo', 'Invoice number', (s) => s.invoice?.invoiceNo ?? ''),
  C('Billing', 'invoiceDate', 'Invoice date', (s) => day(s.invoice?.invoiceDate)),
  C('Billing', 'billed', 'Billed', (s) => (s.invoiceId ? 'Yes' : 'No')),
  N('Billing', 'purchaseAmount', 'Purchase (contract)', (s) => s.purchaseAmount, { cost: true }),
  N('Billing', 'vendorCost', 'Vendor cost (actual)', (s) => s.vendorCost, { cost: true }),
  N('Billing', 'profit', 'Profit', (s) => (s.vendorCost ?? s.purchaseAmount) === null ? null : Number(s.taxableAmount) - Number(s.vendorCost ?? s.purchaseAmount), { cost: true }),
  ...(ITD_REPORT_COLUMNS as unknown as ReportColumn[]),
];

export const REPORT_FILTERS: { key: string; label: string; where: () => Prisma.ShipmentWhereInput }[] = [
  { key: 'unbilled', label: 'Show only unbilled', where: () => ({ invoiceId: null }) },
  { key: 'billed', label: 'Show only billed', where: () => ({ invoiceId: { not: null } }) },
  { key: 'undelivered', label: 'Show only undelivered', where: () => ({ status: { notIn: ['DELIVERED', 'CANCELLED', 'RTO'] } }) },
  { key: 'delivered', label: 'Show only delivered', where: () => ({ status: 'DELIVERED' }) },
  { key: 'podMissing', label: 'POD not uploaded', where: () => ({ status: 'DELIVERED', podPath: null }) },
  { key: 'podUploaded', label: 'POD uploaded', where: () => ({ podPath: { not: null } }) },
  { key: 'zeroFreight', label: 'Zero freight', where: () => ({ freight: 0 }) },
  { key: 'zeroFsc', label: 'Zero FSC', where: () => ({ fuelSurcharge: 0 }) },
  { key: 'zeroTotal', label: 'Zero grand total', where: () => ({ taxableAmount: 0 }) },
  { key: 'onHold', label: 'Show only hold', where: () => ({ onHold: true }) },
  { key: 'rto', label: 'Show only RTO', where: () => ({ status: 'RTO' }) },
  { key: 'manifested', label: 'Show only manifested', where: () => ({ OR: [{ bag: { manifestId: { not: null } } }, { parts: { some: { bag: { manifestId: { not: null } } } } }] }) },
  { key: 'unmanifested', label: 'Show only unmanifested', where: () => UNMANIFESTED },
  { key: 'split', label: 'Show only split AWBs', where: () => ({ parts: { some: {} } }) },
  { key: 'inScanned', label: 'Show only in-scanned', where: () => ({ inScannedAt: { not: null } }) },
  { key: 'notInScanned', label: 'Show only not in-scanned', where: () => ({ inScannedAt: null }) },
  { key: 'missingForwarding', label: 'Forwarding number 1 missing', where: () => ({ forwardingNo: null }) },
  { key: 'missingForwarding2', label: 'Forwarding number 2 missing', where: () => ({ forwardingNo2: null }) },
  { key: 'crossedEdd', label: 'Crossed EDD (not delivered)', where: () => ({ expectedDeliveryAt: { lt: new Date() }, status: { notIn: ['DELIVERED', 'CANCELLED', 'RTO'] } }) },
  { key: 'includeCancelled', label: 'Include cancelled AWBs', where: () => ({}) },
  // more ITD Report Master switches
  { key: 'voidOnly', label: 'Show void (cancelled) AWB data', where: () => ({ status: 'CANCELLED' }) },
  { key: 'hideRto', label: 'Hide RTO AWB', where: () => ({ status: { not: 'RTO' } }) },
  { key: 'unholdOnly', label: 'Show unhold AWB data (released from hold)', where: () => ({ onHold: false, heldAt: { not: null } }) },
  { key: 'manifestedOrTransfer', label: 'Show manifested or transfer manifested AWBs', where: () => ({ OR: [{ bag: { manifestId: { not: null } } }, { transferItems: { some: {} } }] }) },
  { key: 'zeroOtherCharges', label: 'Show zero other charges', where: () => ({ otherCharges: 0 }) },
  { key: 'exportsOnly', label: 'Show only exports', where: () => ({ originCountry: 'IN', destCountry: { not: 'IN' } }) },
  { key: 'domesticOnly', label: 'Show only domestic', where: () => ({ originCountry: 'IN', destCountry: 'IN' }) },
  // row / scope switches (not a where): handled in run()
  { key: 'parcelWise', label: 'Show parcel wise data (one row per box)', where: () => ({}) },
  { key: 'itemWise', label: 'Show free form line item wise data (one row per item)', where: () => ({}) },
  { key: 'materialWise', label: 'Material single line export (one row per material)', where: () => ({}) },
  { key: 'salesScope', label: 'Show data to Sales & CS as per customer master', where: () => ({}) },
];
const ROW_SWITCHES = ['includeCancelled', 'parcelWise', 'itemWise', 'materialWise', 'salesScope'];

const SaveSchema = z.object({
  name: z.string().trim().min(2).max(120),
  columns: z.array(z.string()).min(1).max(150),
  filters: z.record(z.string(), z.boolean()).default({}),
  roles: z.array(z.string()).default([]),
  portal: z.boolean().default(false),
  active: z.boolean().optional(),
  settings: z.object({ fixedColumns: z.array(z.object({ name: z.string().trim().min(1).max(60), value: z.string().trim().max(200).default('') })).max(10).default([]) }).default({ fixedColumns: [] }),
});
const RunQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateField: z.enum(['booking', 'invoice', 'delivery', 'inscan', 'appointment']).default('booking'),
  customerId: z.string().optional(),
  serviceId: z.string().optional(),
  hubId: z.string().optional(),
  destCountry: z.string().length(2).optional(),
  awb: z.string().trim().max(2000).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(100),
});
type RunQ = z.infer<typeof RunQuery>;
const MAX_EXPORT = 50_000;

@Injectable()
export class ReportBuilderService {
  constructor(private readonly prisma: PrismaService) {}

  /** All columns: the fixed list plus one sales / purchase column per charge master code. */
  async columns(): Promise<ReportColumn[]> {
    const ch = await this.prisma.chargeMaster.findMany({ select: { code: true, name: true }, orderBy: { code: 'asc' } });
    return [...REPORT_COLUMNS, ...(chargeColumns(ch) as unknown as ReportColumn[])];
  }

  private async ctx(): Promise<ReportCtx> {
    const [users, hubs, vendors, companies] = await Promise.all([
      this.prisma.user.findMany({ where: { customerId: null }, select: { id: true, name: true, email: true } }),
      this.prisma.hub.findMany({ select: { id: true, code: true, name: true } }),
      this.prisma.vendor.findMany({ select: { id: true, code: true, name: true } }),
      this.prisma.company.findMany({ select: { id: true, code: true, name: true } }),
    ]);
    const map = <T extends { id: string }>(l: T[]) => new Map(l.map((x) => [x.id, x]));
    return { users: map(users), hubs: map(hubs), vendors: map(vendors), companies: map(companies) };
  }

  async catalog(u: AuthUser) {
    const cost = hasPermission(u.permissions, 'awb.vendor:view');
    const roles = await this.prisma.role.findMany({ select: { name: true }, orderBy: { name: 'asc' } });
    const all = await this.columns();
    return {
      roles: roles.map((r) => r.name),
      columns: all.filter((c) => cost || !c.cost).map(({ key, label, group, cost: isCost, num }) => ({ key, label, group, cost: !!isCost, num: !!num })),
      filters: REPORT_FILTERS.map(({ key, label }) => ({ key, label })),
    };
  }

  private canRun(r: { roles: unknown; active: boolean }, u: AuthUser) {
    if (hasPermission(u.permissions, 'reports:update')) return true;
    const roles = (r.roles as string[]) ?? [];
    return r.active && (!roles.length || roles.includes(u.role));
  }

  async list(u: AuthUser) {
    const all = await this.prisma.savedReport.findMany({ orderBy: { name: 'asc' } });
    return all.filter((r) => this.canRun(r, u));
  }

  private async check(b: z.infer<typeof SaveSchema>) {
    const all = await this.columns();
    const bad = b.columns.filter((k) => !all.some((c) => c.key === k));
    if (bad.length) throw new BadRequestException(`Unknown column(s): ${bad.join(', ')}`);
    const badF = Object.keys(b.filters).filter((k) => !REPORT_FILTERS.some((f) => f.key === k));
    if (badF.length) throw new BadRequestException(`Unknown filter(s): ${badF.join(', ')}`);
    if (b.portal && b.columns.some((k) => all.find((c) => c.key === k)?.cost)) throw new BadRequestException('A portal report cannot have vendor / cost columns');
  }

  async save(b: z.infer<typeof SaveSchema>, u: AuthUser, id?: string) {
    await this.check(b);
    const dup = await this.prisma.savedReport.findFirst({ where: { name: b.name, ...(id ? { NOT: { id } } : {}) } });
    if (dup) throw new BadRequestException(`A report named "${b.name}" already exists`);
    const data = { ...b, columns: b.columns as any, filters: b.filters as any, roles: b.roles as any, settings: b.settings as any };
    const r = id ? await this.prisma.savedReport.update({ where: { id }, data }) : await this.prisma.savedReport.create({ data: { ...data, createdById: u.id } });
    await audit(this.prisma, u.id, 'saved_report', r.id, id ? 'update' : 'create', b);
    return r;
  }

  async get(id: string) {
    const r = await this.prisma.savedReport.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Report not found');
    return r;
  }

  private where(r: { filters: unknown }, q: RunQ, scope: Prisma.ShipmentWhereInput): Prisma.ShipmentWhereInput {
    const f = (r.filters ?? {}) as Record<string, boolean>;
    const range = istRange(q.from, q.to);
    const dateWhere: Prisma.ShipmentWhereInput =
      q.dateField === 'invoice' ? { invoice: { invoiceDate: range } } : q.dateField === 'delivery' ? { deliveredAt: range } : q.dateField === 'inscan' ? { inScannedAt: range } : q.dateField === 'appointment' ? { appointmentAt: range } : { bookingDate: range };
    const awbs = q.awb?.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
    return {
      AND: [
        scope,
        dateWhere,
        { customerId: q.customerId, serviceId: q.serviceId, hubId: q.hubId, destCountry: q.destCountry?.toUpperCase() },
        awbs?.length ? { OR: [{ awbNo: { in: awbs } }, { forwardingNo: { in: awbs } }] } : {},
        f.includeCancelled || f.voidOnly ? {} : { status: { not: 'CANCELLED' } },
        ...REPORT_FILTERS.filter((x) => f[x.key] && !ROW_SWITCHES.includes(x.key)).map((x) => x.where()),
      ],
    };
  }

  async run(id: string, q: RunQ, u: AuthUser, scope: Prisma.ShipmentWhereInput, portal = false, all = false) {
    const r = await this.get(id);
    if (portal ? !(r.portal && r.active) : !this.canRun(r, u)) throw new ForbiddenException('You cannot run this report');
    const cost = !portal && hasPermission(u.permissions, 'awb.vendor:view');
    const allCols = await this.columns();
    const cols = (r.columns as string[]).map((k) => allCols.find((c) => c.key === k)).filter((c): c is ReportColumn => !!c && (cost || !c.cost));
    const f = (r.filters ?? {}) as Record<string, boolean>;
    // ITD "show data to Sales & CS as per customer master": sales / CS users see their customers only
    const salesOnly = f.salesScope && !portal && !hasPermission(u.permissions, 'reports:update') && /sales|cs|customer service/i.test(u.role ?? '');
    const where = salesOnly ? { AND: [this.where(r, q, scope), { OR: [{ salesmanId: u.id }, { customer: { salesmanId: u.id } }] }] } : this.where(r, q, scope);
    const ctx = await this.ctx();
    const [total, rows] = await Promise.all([
      this.prisma.shipment.count({ where }),
      this.prisma.shipment.findMany({
        where, include: INCLUDE, orderBy: [{ bookingDate: 'asc' }, { awbNo: 'asc' }],
        skip: all ? 0 : (q.page - 1) * q.pageSize, take: all ? MAX_EXPORT : q.pageSize,
      }),
    ]);
    // ITD row modes: one row per box / item / material, with that line's columns at the end
    type Line = Record<string, unknown>;
    const mode = f.parcelWise ? 'parcel' : f.itemWise ? 'item' : f.materialWise ? 'material' : null;
    const lineCols: { key: string; label: string; num?: boolean }[] =
      mode === 'parcel' ? [{ key: 'parcelNo', label: 'Parcel no.' }, { key: 'length', label: 'L (cm)', num: true }, { key: 'breadth', label: 'B (cm)', num: true }, { key: 'height', label: 'H (cm)', num: true }, { key: 'weight', label: 'Box actual wt', num: true }, { key: 'count', label: 'Box count', num: true }]
      : mode === 'item' ? [{ key: 'lineNo', label: 'Item sr no.' }, { key: 'description', label: 'Item description' }, { key: 'hsCode', label: 'Item HS code' }, { key: 'quantity', label: 'Item quantity', num: true }, { key: 'unitValue', label: 'Item unit rate', num: true }, { key: 'igstAmount', label: 'Item IGST', num: true }]
      : mode === 'material' ? [{ key: 'name', label: 'Material name' }, { key: 'inventoryNo', label: 'Inventory no.' }, { key: 'hsCode', label: 'Material HS code' }, { key: 'quantity', label: 'Material quantity', num: true }, { key: 'unitRate', label: 'Material rate', num: true }, { key: 'amount', label: 'Material cost', num: true }]
      : [];
    const linesOf = (x: any): Line[] => {
      if (mode === 'parcel') return (x.boxes as Line[]).map((b, i) => ({ ...b, parcelNo: i + 1 }));
      if (mode === 'item') return (x.items as Line[]).map((b, i) => ({ ...b, lineNo: i + 1 }));
      if (mode === 'material') return ((x.materials ?? []) as Line[]);
      return [];
    };
    const fixed = (((r as any).settings ?? {}).fixedColumns ?? []) as { name: string; value: string }[];
    const out: unknown[][] = [];
    for (const x of rows) {
      const base = cols.map((c) => (c.key === 'srNo' ? out.length + 1 + (all ? 0 : (q.page - 1) * q.pageSize) : c.get(x, ctx)));
      const lines = mode ? linesOf(x) : [];
      if (!mode || !lines.length) out.push([...base, ...lineCols.map(() => ''), ...fixed.map((c) => c.value)]);
      else for (const l of lines) out.push([...base, ...lineCols.map((c) => (c.num ? (l[c.key] === undefined || l[c.key] === null ? null : Number(l[c.key])) : String(l[c.key] ?? ''))), ...fixed.map((c) => c.value)]);
    }
    const columns = [...cols.map((c) => ({ key: c.key, label: c.label, num: !!c.num })), ...lineCols.map((c) => ({ key: `line:${c.key}`, label: c.label, num: !!c.num })), ...fixed.map((c, i) => ({ key: `fixed${i}`, label: c.name, num: false }))];
    // Totals of number columns over the page (all rows on export). With line rows, AWB-level numbers are counted once per AWB.
    const totals = columns.map((c, i) => {
      if (!c.num) return null;
      if (i < cols.length) return rows.reduce((s, x) => s + (Number(cols[i].get(x, ctx)) || 0), 0);
      return out.reduce((s, row) => s + (Number(row[i]) || 0), 0);
    });
    return {
      report: { id: r.id, name: r.name }, total, page: q.page, pageSize: q.pageSize,
      columns,
      rows: out,
      totals: totals.map((t) => (t === null ? null : Math.round(t * 1000) / 1000)),
      truncated: all && total > MAX_EXPORT,
    };
  }
}

const sendCsv = (res: Response, name: string, out: Awaited<ReturnType<ReportBuilderService['run']>>) => {
  const line = (cells: unknown[]) => cells.map(csvCell).join(',');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^A-Za-z0-9_-]+/g, '-')}.csv"`);
  res.send('\uFEFF' + [line(out.columns.map((c) => c.label)), ...out.rows.map(line)].join('\r\n'));
};

@Controller('report-builder')
export class ReportBuilderController {
  constructor(private readonly svc: ReportBuilderService, private readonly prisma: PrismaService) {}

  private scope(u: AuthUser): Prisma.ShipmentWhereInput {
    if (u.permissions.includes('*') || u.hubIds.length === 0) return {};
    return { OR: [{ hubId: { in: u.hubIds } }, { hubId: null }] };
  }

  @Get('catalog') @RequirePermission('reports:view') catalog(@CurrentUser() u: AuthUser) { return this.svc.catalog(u); }
  @Get('reports') @RequirePermission('reports:view') list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get('reports/:id') @RequirePermission('reports:view') get(@Param('id') id: string) { return this.svc.get(id); }
  @Post('reports') @RequirePermission('reports:create') create(@ZodBody(SaveSchema) b: z.infer<typeof SaveSchema>, @CurrentUser() u: AuthUser) { return this.svc.save(b, u); }
  @Patch('reports/:id') @RequirePermission('reports:update')
  async update(@Param('id') id: string, @ZodBody(SaveSchema) b: z.infer<typeof SaveSchema>, @CurrentUser() u: AuthUser) {
    await this.svc.get(id);
    return this.svc.save(b, u, id);
  }
  @Delete('reports/:id') @RequirePermission('reports:delete')
  async remove(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await this.svc.get(id);
    await this.prisma.savedReport.delete({ where: { id } });
    await audit(this.prisma, u.id, 'saved_report', id, 'delete');
    return { ok: true };
  }
  @Get('reports/:id/run') @RequirePermission('reports:view')
  run(@Param('id') id: string, @ZodQuery(RunQuery) q: RunQ, @CurrentUser() u: AuthUser) { return this.svc.run(id, q, u, this.scope(u)); }
  @Get('reports/:id/run.csv') @RequirePermission('reports:export')
  async csv(@Param('id') id: string, @ZodQuery(RunQuery) q: RunQ, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const out = await this.svc.run(id, q, u, this.scope(u), false, true);
    sendCsv(res, `${out.report.name}-${q.from}-to-${q.to}`, out);
  }
}

/** Customer portal: reports marked "Is customer portal active", only their own AWBs. */
@Controller('portal/reports')
@UseGuards(PortalGuard)
export class PortalReportsController {
  constructor(private readonly svc: ReportBuilderService, private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('portal:use')
  list() { return this.prisma.savedReport.findMany({ where: { portal: true, active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }); }
  @Get(':id/run') @RequirePermission('portal:use')
  run(@Param('id') id: string, @ZodQuery(RunQuery) q: RunQ, @CurrentUser() u: AuthUser) {
    return this.svc.run(id, { ...q, customerId: undefined }, u, { customerId: u.customerId! }, true);
  }
  @Get(':id/run.csv') @RequirePermission('portal:use')
  async csv(@Param('id') id: string, @ZodQuery(RunQuery) q: RunQ, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const out = await this.svc.run(id, { ...q, customerId: undefined }, u, { customerId: u.customerId! }, true, true);
    sendCsv(res, `${out.report.name}-${q.from}-to-${q.to}`, out);
  }
}

@Module({ providers: [ReportBuilderService, PortalGuard], controllers: [ReportBuilderController, PortalReportsController], exports: [ReportBuilderService] })
export class ReportBuilderModule {}
