import { swOn, switchesSaved, applies } from '../notifications/switch-map';
import { customerSection } from '../masters/party-settings';
import { CustomInvoicesController, customInvoiceHtml, layoutFor } from './custom-invoice';
import { istEnd, istStart, istToday } from '../common/dates';
import { BadRequestException, Controller, Get, Injectable, Module, NotFoundException, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { D, Decimal, money } from '../common/money';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { computeGst } from '../rates/rate-engine';
import { EInvoiceModule, EInvoiceService } from '../einvoice/einvoice.module';
import { lockRows } from '../common/db';

const PeriodSchema = z.object({
  customerId: z.string(),
  from: z.coerce.date(),
  to: z.coerce.date(),
  serviceId: z.string().optional(),
  shipmentIds: z.array(z.string()).optional(), // pick a subset; default = all unbilled in period
});
const CreateSchema = PeriodSchema.extend({ seriesId: z.string(), invoiceDate: z.coerce.date().optional() });

// Invoice periods are Indian dates (see common/dates).
const norm = (s?: string | null) => (s ?? '').trim().toLowerCase();

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly einvoice: EInvoiceService,
  ) {}

  private unbilledWhere(p: z.infer<typeof PeriodSchema>): Prisma.ShipmentWhereInput {
    return {
      customerId: p.customerId,
      invoiceId: null,
      status: { not: 'CANCELLED' },
      onHold: false,
      bookingDate: { gte: istStart(p.from), lte: istEnd(p.to) },
      serviceId: p.serviceId,
      id: p.shipmentIds ? { in: p.shipmentIds } : undefined,
    };
  }

  private totals(ships: { freight: any; fuelSurcharge: any; otherCharges: any; discount: any; nonTaxableAmount: any; taxableAmount: any; noGst?: boolean }[], gstRate: number, sameState: boolean, tax: TaxMode = { taxMode: 'GST', roundTotal: false }) {
    const sum = (k: 'freight' | 'fuelSurcharge' | 'otherCharges' | 'discount' | 'nonTaxableAmount' | 'taxableAmount', list = ships) => money(list.reduce((s, x) => s.add(x[k] ?? 0), D(0)));
    const taxable = sum('taxableAmount');
    const nonTaxable = sum('nonTaxableAmount');
    // Service switch "GST applicable" off: those AWBs carry no GST.
    const exempt = sum('taxableAmount', ships.filter((x) => x.noGst));
    const gst = computeGst(taxable.sub(exempt), gstRate, sameState);
    // Charges outside GST (duty, reimbursements) are added after tax. Reverse charge: the customer pays the tax to the government.
    const exact = money((tax.taxMode === 'RCM' ? taxable : gst.total.add(exempt)).add(nonTaxable));
    const total = tax.roundTotal ? exact.toDecimalPlaces(0, Decimal.ROUND_HALF_UP) : exact;
    return { freight: sum('freight'), fuelSurcharge: sum('fuelSurcharge'), otherCharges: sum('otherCharges'), discount: sum('discount'), nonTaxableAmount: nonTaxable, taxableAmount: taxable, gstRate: D(gstRate), ...gst, taxMode: tax.taxMode, roundOff: money(total.sub(exact)), total: money(total) };
  }

  /** Marks AWBs whose service has "GST applicable" off. */
  private async withNoGst<T extends { id: string }>(ships: T[], db: { shipment: PrismaService['shipment'] } = this.prisma): Promise<(T & { noGst: boolean })[]> {
    const rows = await db.shipment.findMany({ where: { id: { in: ships.map((s) => s.id) } }, select: { id: true, service: { select: { settings: true } } } });
    const off = new Set(rows.filter((r) => !applies(r.service.settings, 'is_gst_apply')).map((r) => r.id));
    return ships.map((s) => ({ ...s, noGst: off.has(s.id) }));
  }

  private async context(customerId: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, include: { billingCompany: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    if (!customer.billingCompany) throw new BadRequestException('Set a billing company on the customer first');
    const tax = taxModeOf(customer.settings);
    const gstRate = tax.taxMode === 'LUT' || tax.taxMode === 'NONE' ? 0 : Number(process.env.GST_RATE ?? 18);
    const sameState = tax.taxMode !== 'SEZ_IGST' && !!customer.state && norm(customer.state) === norm(customer.billingCompany.state);
    return { customer, company: customer.billingCompany, gstRate, sameState, tax };
  }

  async preview(p: z.infer<typeof PeriodSchema>) {
    const { customer, company, gstRate, sameState, tax } = await this.context(p.customerId);
    const shipments = await this.prisma.shipment.findMany({
      where: this.unbilledWhere(p),
      orderBy: { bookingDate: 'asc' },
      select: { id: true, awbNo: true, bookingDate: true, forwardingNo: true, destCountry: true, pieces: true, chargeableWeight: true, freight: true, fuelSurcharge: true, otherCharges: true, discount: true, nonTaxableAmount: true, taxableAmount: true, service: { select: { code: true } } },
    });
    return { customer: { id: customer.id, name: customer.name, state: customer.state }, company: { id: company.id, name: company.name, state: company.state }, shipments, ...this.totals(await this.withNoGst(shipments), gstRate, sameState, tax) };
  }

  async create(p: z.infer<typeof CreateSchema>, user: AuthUser) {
    const { customer, company, gstRate, sameState, tax } = await this.context(p.customerId);
    const invoice = await this.prisma.$transaction(async (tx) => {
      const series = await tx.invoiceSeries.findUnique({ where: { id: p.seriesId } });
      if (!series || !series.active || series.companyId !== company.id) throw new BadRequestException("Invoice series doesn't belong to the customer's billing company");
      // Lock the rows so a parallel invoice can't take the same AWBs.
      const ids = (await tx.shipment.findMany({ where: this.unbilledWhere(p), select: { id: true } })).map((s) => s.id);
      if (!ids.length) throw new BadRequestException('No unbilled shipments in this period');
      await lockRows(tx, 'Shipment', ids);
      const ships = await tx.shipment.findMany({ where: { id: { in: ids }, invoiceId: null } });
      if (ships.length !== ids.length) throw new BadRequestException('Some shipments were just invoiced by someone else. Try again.');
      const zeroRated = ships.filter((s) => D(s.taxableAmount).lte(0)).map((s) => s.awbNo);
      if (zeroRated.length) throw new BadRequestException(`These AWBs have no rate: ${zeroRated.slice(0, 10).join(', ')}`);

      const rows = await tx.$queryRaw<{ no: number }[]>`
        UPDATE "InvoiceSeries" SET "nextNo" = "nextNo" + 1 WHERE "id" = ${series.id} RETURNING "nextNo" - 1 AS no`;
      const invoiceNo = series.prefix + String(Number(rows[0].no)).padStart(series.width, '0') + (series.suffix ?? '');
      const t = this.totals(await this.withNoGst(ships, tx), gstRate, sameState, tax);
      const inv = await tx.invoice.create({
        data: {
          invoiceNo,
          invoiceDate: p.invoiceDate ?? istToday(),
          companyId: company.id,
          customerId: customer.id,
          periodFrom: p.from,
          periodTo: p.to,
          ...t,
          // Open until someone locks it ("Lock all invoices" or the lock button).
          locked: false,
          createdById: user.id,
        },
      });
      await tx.shipment.updateMany({ where: { id: { in: ids } }, data: { invoiceId: inv.id } });
      return inv;
    });
    await audit(this.prisma, user.id, 'invoice', invoice.id, 'create');
    await this.einvoice.autoGenerate('invoice', invoice.id, user);
    return this.get(invoice.id);
  }

  async get(id: string) {
    const inv = await this.prisma.invoice.findFirst({
      where: { OR: [{ id }, { invoiceNo: id }] },
      include: {
        company: true,
        customer: true,
        einvoice: { select: { status: true, irn: true, ackNo: true, ackDate: true, mode: true, error: true } },
        shipments: {
          orderBy: { bookingDate: 'asc' },
          select: {
            id: true, awbNo: true, bookingDate: true, forwardingNo: true, destCountry: true, destCity: true, pieces: true, chargeableWeight: true, freight: true, fuelSurcharge: true, otherCharges: true, discount: true, nonTaxableAmount: true, taxableAmount: true,
            service: { select: { code: true, name: true, mode: true, vendor: { select: { code: true } } } },
            // for custom invoice layouts
            referenceNo: true, shipper: true, consignee: true, docType: true, productCode: true, contents: true, actualWeight: true, volumetricWeight: true, declaredValue: true, forwardingNo2: true, mawbNo: true,
            commercialInvoiceNo: true, remarks: true, receiverName: true, deliveredAt: true, inScannedAt: true, originCountry: true, bookingExtra: true, rateBreakup: true,
            hub: { select: { code: true, name: true } }, boxes: { select: { length: true, breadth: true, height: true, count: true } },
          },
        },
      },
    });
    if (!inv) throw new NotFoundException('Invoice not found');
    return inv;
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    const inv = await this.get(id);
    if (inv.status === 'CANCELLED') throw new BadRequestException('Already cancelled');
    const [paid, notes] = await Promise.all([
      this.prisma.receiptAllocation.count({ where: { invoiceId: inv.id, receipt: { status: 'ACTIVE' } } }),
      this.prisma.customerNote.count({ where: { invoiceId: inv.id, status: 'ACTIVE' } }),
    ]);
    if (paid || notes) throw new BadRequestException('Receipts or credit/debit notes are linked to this invoice. Cancel those first.');
    if (await this.einvoice.hasActiveIrn('invoice', inv.id)) throw new BadRequestException('This invoice has an IRN. Cancel the IRN first (within 24 hours of generation), or issue a credit note.');
    await this.prisma.$transaction([
      this.prisma.shipment.updateMany({ where: { invoiceId: inv.id }, data: { invoiceId: null } }),
      // Number is kept (no gaps in GST series); the invoice stays as CANCELLED.
      this.prisma.invoice.update({ where: { id: inv.id }, data: { status: 'CANCELLED', locked: true } }),
    ]);
    await audit(this.prisma, user.id, 'invoice', inv.id, 'cancel', { reason, awbs: inv.shipments.map((s) => s.awbNo) });
    return this.get(inv.id);
  }

  /** Lock or unlock one invoice. A locked invoice freezes its AWBs, even for users with awb:unlock. */
  async setLock(id: string, locked: boolean, reason: string | undefined, user: AuthUser) {
    const inv = await this.prisma.invoice.findFirst({ where: { OR: [{ id }, { invoiceNo: id }] } });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (inv.status === 'CANCELLED') throw new BadRequestException('Invoice is cancelled');
    if (inv.locked === locked) throw new BadRequestException(locked ? 'Already locked' : 'Already unlocked');
    if (!locked && !reason) throw new BadRequestException('Give a reason to unlock');
    await this.prisma.invoice.update({ where: { id: inv.id }, data: { locked } });
    await audit(this.prisma, user.id, 'invoice', inv.id, locked ? 'lock' : 'unlock', reason ? { reason } : undefined);
    return this.get(inv.id);
  }

  /** ITD "Lock all invoices": locks every open invoice, optionally up to an invoice date. */
  async lockAll(p: { customerId?: string; to?: Date }, user: AuthUser) {
    const where: Prisma.InvoiceWhereInput = { locked: false, status: { not: 'CANCELLED' }, customerId: p.customerId, invoiceDate: p.to ? { lte: istEnd(p.to) } : undefined };
    const ids = (await this.prisma.invoice.findMany({ where, select: { id: true } })).map((i) => i.id);
    if (ids.length) await this.prisma.invoice.updateMany({ where: { id: { in: ids } }, data: { locked: true } });
    await audit(this.prisma, user.id, 'invoice', 'all', 'lock_all', { count: ids.length, customerId: p.customerId, to: p.to });
    return { locked: ids.length };
  }
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const inr = (v: unknown) => Number(v ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export type IrnBlock = { irn: string; ackNo: string; ackDate: Date; qrSvg: string; sandbox: boolean } | null;

type TaxMode = { taxMode: 'GST' | 'LUT' | 'SEZ_IGST' | 'RCM' | 'NONE'; roundTotal: boolean };

/**
 * Customer switches for tax on invoices. "GST applicable" off (once switches are
 * saved) means no GST; SEZ without GST (LUT) and SEZ with IGST win over it.
 */
export function taxModeOf(settings: unknown): TaxMode {
  const saved = switchesSaved(settings);
  const on = (k: string) => swOn(settings, k);
  const taxMode = on('is_lut_apply') ? 'LUT' : on('sez_igst') ? 'SEZ_IGST' : !applies(settings, 'is_gst_apply') ? 'NONE' : on('reverse_charge_mechanism_gst') ? 'RCM' : 'GST';
  return { taxMode, roundTotal: saved && !on('dont_round_invoice_total') };
}

export function invoiceHtml(inv: Awaited<ReturnType<InvoicesService['get']>>, irn: IrnBlock = null) {
  // Customer switches for the invoice PDF.
  const st = inv.customer.settings;
  const hideFreight = swOn(st, 'hide_freight_in_invoice_pdf');
  const hideRef = swOn(st, 'hide_ref_in_invoice_pdf');
  const fwdForRef = swOn(st, 'show_forwarding_no_instead_of_reference_no_in_invoice_pdf');
  const refOf = (s: { referenceNo: string | null; forwardingNo: string | null }) => (fwdForRef ? s.forwardingNo : s.referenceNo) ?? '';
  const opts = customerSection(st, 'options');
  const custom = swOn(st, 'display_custom_billing_details_in_invoice') && opts.placeOfSupplyName
    ? `<br><b>Place of supply</b><br>${esc(opts.placeOfSupplyName)}<br>${esc(opts.placeOfSupplyAddress ?? '')} ${esc(opts.placeOfSupplyState ?? '')}` : '';
  const taxNote = inv.taxMode === 'LUT' ? 'Supply meant for SEZ / export under LUT without payment of IGST' : inv.taxMode === 'SEZ_IGST' ? 'Supply to SEZ with payment of IGST' : inv.taxMode === 'RCM' ? 'Tax payable on reverse charge: Yes' : inv.taxMode === 'NONE' ? 'GST not charged' : '';
  const rows = inv.shipments
    .map(
      (s, i) => `<tr><td>${i + 1}</td><td>${esc(s.awbNo)}</td>${hideRef ? '' : `<td>${esc(refOf(s))}</td>`}<td>${s.bookingDate.toISOString().slice(0, 10)}</td><td>${esc(s.service.code)}</td><td>${esc(s.destCity ?? '')} ${esc(s.destCountry)}</td><td class=r>${s.pieces}</td><td class=r>${esc(s.chargeableWeight)}</td>${hideFreight ? '' : `<td class=r>${inr(s.freight)}</td>`}<td class=r>${inr(s.fuelSurcharge)}</td><td class=r>${inr(s.otherCharges)}</td><td class=r>${Number(s.discount) ? inr(s.discount) : ''}</td><td class=r>${inr(s.taxableAmount)}</td></tr>`,
    )
    .join('');
  const c = inv.company;
  const cu = inv.customer;
  return `<!doctype html><html><head><meta charset=utf-8><title>${esc(inv.invoiceNo)}</title><style>
body{font:12px/1.4 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0}table{border-collapse:collapse;width:100%;margin-top:12px}
th,td{border:1px solid #bbb;padding:4px 6px;text-align:left}th{background:#f2f2f2}.r{text-align:right}.grid{display:flex;justify-content:space-between;gap:24px;margin-top:12px}
.cancel{color:#b00;font-weight:700;font-size:16px}.irn{display:flex;gap:10px;align-items:flex-start;font-size:11px;max-width:420px;word-break:break-all}.irn .cancel{font-size:11px}.qr svg{width:110px;height:110px}@media print{body{margin:8mm}}</style></head><body>
<h1>${esc(c.name)}</h1><div>${esc(c.address ?? '')}<br>GSTIN: ${esc(c.gstin ?? '-')} · State: ${esc(c.state)}</div>
${inv.status === 'CANCELLED' ? '<p class=cancel>CANCELLED</p>' : ''}
<div class=grid><div><b>Bill to</b><br>${esc(cu.name)} (${esc(cu.code)})<br>${esc(cu.address ?? '')} ${esc(cu.city ?? '')}<br>GSTIN: ${esc(cu.gstin ?? '-')} · State: ${esc(cu.state ?? '-')}${custom}</div>
${irn ? `<div class=irn><div class=qr>${irn.qrSvg}</div><div>IRN: <b>${esc(irn.irn)}</b><br>Ack no.: ${esc(irn.ackNo)} · Ack date: ${irn.ackDate.toISOString().slice(0, 10)}${irn.sandbox ? '<br><b class=cancel>SANDBOX IRN: test only, not reported to GST</b>' : ''}</div></div>` : ''}
<div><b>Tax Invoice</b><br>No: ${esc(inv.invoiceNo)}<br>Date: ${inv.invoiceDate.toISOString().slice(0, 10)}<br>Period: ${inv.periodFrom.toISOString().slice(0, 10)} to ${inv.periodTo.toISOString().slice(0, 10)}<br>SAC: 996812 (courier services)</div></div>
<table><thead><tr><th>#</th><th>AWB</th>${hideRef ? '' : `<th>${fwdForRef ? 'Forwarding no.' : 'Ref no.'}</th>`}<th>Date</th><th>Service</th><th>Destination</th><th class=r>Pcs</th><th class=r>Chg Wt</th>${hideFreight ? '' : '<th class=r>Freight</th>'}<th class=r>FSC</th><th class=r>Other</th><th class=r>Disc.</th><th class=r>Taxable</th></tr></thead><tbody>${rows}</tbody></table>
<table style="width:40%;margin-left:auto"><tr><td>Taxable value</td><td class=r>${inr(inv.taxableAmount)}</td></tr>
${Number(inv.igst) > 0 ? `<tr><td>IGST @ ${esc(inv.gstRate)}%</td><td class=r>${inr(inv.igst)}</td></tr>` : `<tr><td>CGST @ ${Number(inv.gstRate) / 2}%</td><td class=r>${inr(inv.cgst)}</td></tr><tr><td>SGST @ ${Number(inv.gstRate) / 2}%</td><td class=r>${inr(inv.sgst)}</td></tr>`}
${Number(inv.nonTaxableAmount) > 0 ? `<tr><td>Non-taxable charges (duty / reimbursements)</td><td class=r>${inr(inv.nonTaxableAmount)}</td></tr>` : ''}
${Number(inv.roundOff) ? `<tr><td>Round off</td><td class=r>${inr(inv.roundOff)}</td></tr>` : ''}
<tr><th>Total</th><th class=r>₹ ${inr(inv.total)}</th></tr></table>${taxNote ? `<p><b>${taxNote}</b></p>` : ''}
${c.bankName ? `<p>Bank: ${esc(c.bankName)} · A/c ${esc(c.bankAccNo)} · IFSC ${esc(c.bankIfsc)}</p>` : ''}
<p style="margin-top:40px;text-align:right">For ${esc(c.name)}<br><br>Authorised signatory</p></body></html>`;
}

@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly svc: InvoicesService,
    private readonly prisma: PrismaService,
    private readonly einvoice: EInvoiceService,
  ) {}

  @Get()
  @RequirePermission('invoice:view')
  list(@ZodQuery(z.object({ customerId: z.string().optional(), status: z.enum(['DRAFT', 'FINAL', 'CANCELLED']).optional() })) q: any) {
    return this.prisma.invoice.findMany({ where: q, orderBy: { invoiceDate: 'desc' }, take: 500, include: { customer: { select: { code: true, name: true } }, _count: { select: { shipments: true } } } });
  }

  @Post('preview')
  @RequirePermission('invoice:create')
  preview(@ZodBody(PeriodSchema) b: z.infer<typeof PeriodSchema>) {
    return this.svc.preview(b);
  }

  @Post()
  @RequirePermission('invoice:create')
  create(@ZodBody(CreateSchema) b: z.infer<typeof CreateSchema>, @CurrentUser() u: AuthUser) {
    return this.svc.create(b, u);
  }

  @Get(':id')
  @RequirePermission('invoice:view')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Get(':id/print')
  @RequirePermission('invoice:view')
  async print(@Param('id') id: string, @ZodQuery(z.object({ layout: z.string().trim().max(20).optional() })) q: { layout?: string }, @Res() res: Response) {
    const inv = await this.svc.get(id);
    const irn = await this.einvoice.printBlock('invoice', inv.id);
    // ITD custom invoice: the customer's layout, else the system default, else the built-in one
    const layout = q.layout === 'BUILTIN' ? null : await layoutFor(this.prisma, inv.customer.settings, q.layout);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (!layout) return res.send(invoiceHtml(inv, irn));
    const irnHtml = irn ? `<div class=qr>${irn.qrSvg}</div><div>IRN: <b>${irn.irn}</b><br>Ack no.: ${irn.ackNo} · Ack date: ${irn.ackDate.toISOString().slice(0, 10)}${irn.sandbox ? '<br><b class=cancel>SANDBOX IRN: test only</b>' : ''}</div>` : '';
    res.send(customInvoiceHtml(inv, layout, irnHtml));
  }

  @Post('lock-all')
  @RequirePermission('invoice:update')
  lockAll(@ZodBody(z.object({ customerId: z.string().optional(), to: z.coerce.date().optional() })) b: { customerId?: string; to?: Date }, @CurrentUser() u: AuthUser) {
    return this.svc.lockAll(b, u);
  }

  @Post(':id/lock')
  @RequirePermission('invoice:update')
  lock(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.svc.setLock(id, true, undefined, u);
  }

  @Post(':id/unlock')
  @RequirePermission('invoice:unlock')
  unlock(@Param('id') id: string, @ZodBody(z.object({ reason: z.string().trim().min(3) })) b: { reason: string }, @CurrentUser() u: AuthUser) {
    return this.svc.setLock(id, false, b.reason, u);
  }

  @Post(':id/cancel')
  @RequirePermission('invoice:unlock')
  cancel(@Param('id') id: string, @ZodBody(z.object({ reason: z.string().trim().min(3) })) b: { reason: string }, @CurrentUser() u: AuthUser) {
    return this.svc.cancel(id, b.reason, u);
  }
}

@Module({ imports: [EInvoiceModule], providers: [InvoicesService], controllers: [CustomInvoicesController, InvoicesController], exports: [InvoicesService] })
export class InvoicesModule {}
