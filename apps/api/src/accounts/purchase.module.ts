import { applies } from '../notifications/switch-map';
import { istEnd, istEndOpt, istStart, istStartOpt } from '../common/dates';
import { BadRequestException, Controller, Get, Injectable, Module, NotFoundException, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { csvObjects } from '../common/csv';
import { D, money } from '../common/money';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../generated/prisma/client';
import { ci } from '../common/db';
import { syncVendorCostFromBills } from './vendor-cost.module';
import { LedgerEntry, recoStatus, statement } from './ledger';
import { checkBankAccount } from './bank';

const LineSchema = z.object({
  ref: z.string().trim().min(1).max(60),
  billedWeight: z.coerce.number().min(0).optional(),
  billedAmount: z.coerce.number().min(0),
});
/** ITD purchase invoice item grid row. GST type IGST splits nothing; CGST_SGST halves the tax. */
const BillItemSchema = z.object({
  mawb: z.string().trim().max(30).optional(),
  description: z.string().trim().min(1).max(200),
  weight: z.coerce.number().min(0).max(10_000_000).default(0),
  unitRate: z.coerce.number().min(0).max(10_000_000).default(0),
  rate: z.coerce.number().min(0).max(100_000_000).optional(), // amount; weight x unit rate when left out
  gstType: z.enum(['IGST', 'CGST_SGST', 'NONE']).default('IGST'),
  taxPercent: z.coerce.number().min(0).max(28).default(18),
});
type BillItem = z.infer<typeof BillItemSchema>;
/** Pure: amounts of the item grid. */
export function billItems(items: BillItem[]) {
  const rows = items.map((i) => {
    const rate = money(i.rate ?? D(i.weight).mul(i.unitRate));
    const tax = i.gstType === 'NONE' ? D(0) : money(rate.mul(i.taxPercent).div(100));
    const half = money(tax.div(2));
    const igst = i.gstType === 'IGST' ? tax : D(0);
    const cgst = i.gstType === 'CGST_SGST' ? half : D(0);
    const sgst = i.gstType === 'CGST_SGST' ? money(tax.sub(half)) : D(0);
    return { ...i, rate: rate.toNumber(), igst: igst.toNumber(), cgst: cgst.toNumber(), sgst: sgst.toNumber(), total: money(rate.add(tax)).toNumber() };
  });
  const taxable = rows.reduce((t, r) => t.add(r.rate), D(0));
  const gst = rows.reduce((t, r) => t.add(r.igst).add(r.cgst).add(r.sgst), D(0));
  return { rows, taxable: money(taxable), gst: money(gst) };
}

const BillSchema = z
  .object({
    vendorId: z.string(),
    companyId: z.string(),
    billNo: z.string().trim().min(1).max(60),
    billDate: z.coerce.date(),
    periodFrom: z.coerce.date().optional(),
    periodTo: z.coerce.date().optional(),
    taxableAmount: z.coerce.number().min(0),
    gstAmount: z.coerce.number().min(0).default(0),
    notes: z.string().trim().max(500).optional(),
    dueDate: z.coerce.date().optional(),
    mawbNo: z.string().trim().max(30).optional(),
    grossWeight: z.coerce.number().min(0).max(10_000_000).optional(),
    goodsDescription: z.string().trim().max(300).optional(),
    jobNo: z.string().trim().max(40).optional(),
    subAgent: z.string().trim().max(120).optional(),
    shipperName: z.string().trim().max(120).optional(),
    flightNo: z.string().trim().max(20).optional(),
    portOfDeparture: z.string().trim().max(60).optional(),
    portOfArrival: z.string().trim().max(60).optional(),
    items: z.array(BillItemSchema).max(200).default([]),
    lines: z.array(LineSchema).max(20_000).default([]),
    /** Alternative to `lines`: CSV with columns awb (or ref), weight, amount. */
    linesCsv: z.string().max(5_000_000).optional(),
  })
  .refine((b) => !(b.lines.length && b.linesCsv), { message: 'Send either lines or linesCsv, not both' });
const PaymentSchema = z.object({
  vendorId: z.string(),
  companyId: z.string(),
  paymentDate: z.coerce.date(),
  amount: z.coerce.number().positive(),
  tdsAmount: z.coerce.number().min(0).default(0),
  mode: z.enum(['CASH', 'CHEQUE', 'NEFT', 'UPI', 'CARD', 'OTHER']),
  reference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
  bankAccountId: z.string().optional(),
});
const Reason = z.object({ reason: z.string().trim().min(3) });
const ListQuery = z.object({ vendorId: z.string().optional(), status: z.enum(['ACTIVE', 'CANCELLED']).optional() });
const BillListQuery = ListQuery.extend({
  companyId: z.string().optional(),
  q: z.string().trim().max(60).optional(), // bill no.
  // AWB, forwarding no. 1 / 2, reference or parcel no. printed on a bill line
  ref: z.string().trim().max(60).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
const LedgerQuery = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

function csvLines(text: string) {
  const out: z.infer<typeof LineSchema>[] = [];
  csvObjects(text).forEach((r, i) => {
    const parsed = LineSchema.safeParse({ ref: r.awb ?? r.ref ?? r['awb no'] ?? r['forwarding no'], billedWeight: r.weight || undefined, billedAmount: r.amount });
    if (!parsed.success) throw new BadRequestException(`CSV row ${i + 2}: needs awb and amount columns (${parsed.error.issues[0].message})`);
    out.push(parsed.data);
  });
  return out;
}

@Injectable()
export class PurchaseService {
  constructor(private readonly prisma: PrismaService) {}

  async createBill(b: z.infer<typeof BillSchema>, user: AuthUser) {
    const [vendor, company] = await Promise.all([
      this.prisma.vendor.findUnique({ where: { id: b.vendorId } }),
      this.prisma.company.findUnique({ where: { id: b.companyId } }),
    ]);
    if (!vendor) throw new BadRequestException('Vendor not found');
    if (!company) throw new BadRequestException('Company not found');
    const lines = b.linesCsv ? csvLines(b.linesCsv) : b.lines;
    // With an item grid the bill amounts come from the grid.
    const items = billItems(b.items);
    const taxable = items.rows.length ? items.taxable : D(b.taxableAmount);
    // Vendor switch "GST applicable" off: the vendor's bills carry no GST.
    const gst = !applies(vendor.settings, 'is_gst_apply') ? D(0) : items.rows.length ? items.gst : D(b.gstAmount);

    // Match each line to one of this vendor's AWBs by our AWB no. or the carrier's forwarding no.
    const refs = [...new Set(lines.map((l) => l.ref.toUpperCase()))];
    const ships = refs.length
      ? await this.prisma.shipment.findMany({
          where: { service: { vendorId: vendor.id }, OR: [{ awbNo: { in: refs } }, { forwardingNo: { in: refs } }] },
          select: { id: true, awbNo: true, forwardingNo: true, purchaseAmount: true },
        })
      : [];
    const byRef = new Map<string, (typeof ships)[number]>();
    for (const s of ships) {
      byRef.set(s.awbNo.toUpperCase(), s);
      if (s.forwardingNo) byRef.set(s.forwardingNo.toUpperCase(), s);
    }

    const bill = await this.prisma.$transaction(async (tx) => {
      const created = await tx.purchaseBill.create({
      data: {
        vendorId: vendor.id, companyId: company.id, billNo: b.billNo, billDate: b.billDate, periodFrom: b.periodFrom, periodTo: b.periodTo,
        taxableAmount: money(taxable), gstAmount: money(gst), total: money(D(taxable).add(gst)),
        notes: b.notes, createdById: user.id,
        dueDate: b.dueDate, mawbNo: b.mawbNo, grossWeight: b.grossWeight, goodsDescription: b.goodsDescription, jobNo: b.jobNo, subAgent: b.subAgent,
        shipperName: b.shipperName, flightNo: b.flightNo, portOfDeparture: b.portOfDeparture, portOfArrival: b.portOfArrival,
        items: items.rows.length ? (items.rows as unknown as Prisma.InputJsonValue) : undefined,
        lines: {
          create: lines.map((l) => {
            const s = byRef.get(l.ref.toUpperCase());
            return { ref: l.ref, shipmentId: s?.id, billedWeight: l.billedWeight, billedAmount: money(l.billedAmount), expectedAmount: s?.purchaseAmount ?? null };
          }),
        },
      },
      });
      // The bill sets the actual cost of each matched AWB (AWB-wise profit, weight difference).
      await syncVendorCostFromBills(tx, lines.map((l) => byRef.get(l.ref.toUpperCase())?.id).filter((x): x is string => !!x));
      return created;
    });
    await audit(this.prisma, user.id, 'purchase_bill', bill.id, 'create', { lines: lines.length });
    return this.getBill(bill.id);
  }

  async getBill(id: string) {
    const bill = await this.prisma.purchaseBill.findUnique({
      where: { id },
      include: { vendor: { select: { id: true, code: true, name: true } }, company: { select: { id: true, code: true, name: true } } },
    });
    if (!bill) throw new NotFoundException('Bill not found');
    const linesTotal = await this.prisma.purchaseBillLine.aggregate({ where: { billId: id }, _sum: { billedAmount: true }, _count: true });
    return { ...bill, lineCount: linesTotal._count, linesTotal: money(linesTotal._sum.billedAmount ?? 0) };
  }

  /** AWB-wise comparison of the vendor's bill with our expected purchase cost. */
  async reco(id: string, tolerance = 1) {
    const bill = await this.getBill(id);
    const lines = await this.prisma.purchaseBillLine.findMany({
      where: { billId: id },
      orderBy: { ref: 'asc' },
      include: { shipment: { select: { id: true, awbNo: true, forwardingNo: true, bookingDate: true, chargeableWeight: true, purchaseAmount: true } } },
    });
    // An AWB billed on another live bill of this vendor (or twice on this one) is a duplicate.
    const shipIds = lines.map((l) => l.shipmentId).filter((x): x is string => !!x);
    const elsewhere = await this.prisma.purchaseBillLine.findMany({
      where: { shipmentId: { in: shipIds }, billId: { not: id }, bill: { status: 'ACTIVE' } },
      select: { shipmentId: true, bill: { select: { billNo: true } } },
    });
    const otherBill = new Map(elsewhere.map((e) => [e.shipmentId!, e.bill.billNo]));
    const seen = new Set<string>();

    const rows = lines.map((l) => {
      const dupHere = !!l.shipmentId && seen.has(l.shipmentId);
      if (l.shipmentId) seen.add(l.shipmentId);
      // Use today's cost if it has been filled in since the bill was entered.
      const expected = l.shipment?.purchaseAmount ?? l.expectedAmount;
      const status = recoStatus({ found: !!l.shipmentId, duplicate: dupHere || (!!l.shipmentId && otherBill.has(l.shipmentId)), billed: l.billedAmount, expected }, tolerance);
      return {
        id: l.id, ref: l.ref, awbNo: l.shipment?.awbNo ?? null, bookingDate: l.shipment?.bookingDate ?? null,
        ourWeight: l.shipment?.chargeableWeight ?? null, billedWeight: l.billedWeight,
        expected, billed: l.billedAmount, diff: expected === null || expected === undefined ? null : money(D(l.billedAmount).sub(expected)),
        status, alsoOnBill: l.shipmentId ? otherBill.get(l.shipmentId) ?? null : null,
      };
    });

    // AWBs of this vendor in the bill period that the vendor has not billed (yet).
    const notBilled =
      bill.periodFrom && bill.periodTo
        ? await this.prisma.shipment.findMany({
            where: {
              service: { vendorId: bill.vendorId }, status: { not: 'CANCELLED' },
              bookingDate: { gte: istStart(bill.periodFrom), lte: istEnd(bill.periodTo) },
              billLines: { none: { bill: { status: 'ACTIVE' } } },
            },
            select: { id: true, awbNo: true, forwardingNo: true, bookingDate: true, purchaseAmount: true },
            orderBy: { bookingDate: 'asc' },
            take: 2000,
          })
        : [];

    const summary: Record<string, { count: number; billed: string; diff: string }> = {};
    for (const r of rows) {
      const s = (summary[r.status] ??= { count: 0, billed: '0', diff: '0' });
      s.count++;
      s.billed = money(D(s.billed).add(r.billed)).toFixed(2);
      s.diff = money(D(s.diff).add(r.diff ?? 0)).toFixed(2);
    }
    const extra = money(rows.filter((r) => r.status === 'HIGHER').reduce((s, r) => s.add(r.diff ?? 0), D(0)));
    return { bill, summary, overBilled: extra, rows, notBilled };
  }

  async cancelBill(id: string, reason: string, user: AuthUser) {
    const bill = await this.getBill(id);
    if (bill.status === 'CANCELLED') throw new BadRequestException('Already cancelled');
    await this.prisma.$transaction(async (tx) => {
      await tx.purchaseBill.update({ where: { id }, data: { status: 'CANCELLED' } });
      const lines = await tx.purchaseBillLine.findMany({ where: { billId: id, shipmentId: { not: null } }, select: { shipmentId: true } });
      await syncVendorCostFromBills(tx, lines.map((l) => l.shipmentId!));
    });
    await audit(this.prisma, user.id, 'purchase_bill', id, 'cancel', { reason });
    return this.getBill(id);
  }

  async createPayment(b: z.infer<typeof PaymentSchema>, user: AuthUser) {
    const [vendor, company] = await Promise.all([
      this.prisma.vendor.findUnique({ where: { id: b.vendorId } }),
      this.prisma.company.findUnique({ where: { id: b.companyId } }),
    ]);
    if (!vendor) throw new BadRequestException('Vendor not found');
    if (!company) throw new BadRequestException('Company not found');
    const p = await this.prisma.$transaction(async (tx) => {
      if (b.bankAccountId) await checkBankAccount(tx, b.bankAccountId, company.id);
      const paymentNo = await nextNumber(tx, `VP/${company.code}/`, 5);
      return tx.vendorPayment.create({
        data: { paymentNo, paymentDate: b.paymentDate, vendorId: vendor.id, companyId: company.id, amount: money(b.amount), tdsAmount: money(b.tdsAmount), mode: b.mode, reference: b.reference, notes: b.notes, bankAccountId: b.bankAccountId ?? null, createdById: user.id },
      });
    });
    await audit(this.prisma, user.id, 'vendor_payment', p.id, 'create');
    return p;
  }

  async cancelPayment(id: string, reason: string, user: AuthUser) {
    const p = await this.prisma.vendorPayment.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Payment not found');
    if (p.status === 'CANCELLED') throw new BadRequestException('Already cancelled');
    await audit(this.prisma, user.id, 'vendor_payment', id, 'cancel', { reason });
    return this.prisma.vendorPayment.update({ where: { id }, data: { status: 'CANCELLED' } });
  }

  /** Vendor statement: bills on the credit side, payments on the debit side; negative balance = we owe. */
  async ledger(vendorId: string, q: z.infer<typeof LedgerQuery>) {
    const vendor = await this.prisma.vendor.findUnique({ where: { id: vendorId }, select: { id: true, code: true, name: true } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    const entries = await vendorEntries(this.prisma, vendorId);
    const s = statement(entries, istStartOpt(q.from), istEndOpt(q.to));
    return { vendor, ...s, payable: money(s.closing.neg()) };
  }
}

/** Vendor statement entries: bills, credit notes and opening on the credit side; payments and debit notes on the debit side. */
export async function vendorEntries(db: Pick<PrismaService, 'purchaseBill' | 'vendorPayment' | 'vendorNote' | 'openingBalance'>, vendorId: string): Promise<LedgerEntry[]> {
    const [bills, payments, notes, openings] = await Promise.all([
      db.purchaseBill.findMany({ where: { vendorId, status: 'ACTIVE' } }),
      db.vendorPayment.findMany({ where: { vendorId, status: 'ACTIVE' } }),
      db.vendorNote.findMany({ where: { vendorId, status: 'ACTIVE' } }),
      db.openingBalance.findMany({ where: { vendorId, party: 'VENDOR', status: 'ACTIVE' } }),
    ]);
    return [
      ...openings.map((o) => ({
        date: o.asOf, type: 'OPENING', ref: 'Opening balance', id: o.id, narration: o.notes ?? 'Opening balance',
        debit: D(o.amount).lt(0) ? D(o.amount).neg() : 0, credit: D(o.amount).gt(0) ? o.amount : 0,
      })),
      ...notes.map((n) => ({
        date: n.noteDate, type: n.kind === 'DEBIT' ? 'DEBIT_NOTE' : 'CREDIT_NOTE', ref: n.noteNo, id: n.id, narration: n.reason,
        debit: n.kind === 'DEBIT' ? n.total : 0, credit: n.kind === 'CREDIT' ? n.total : 0,
      })),
      ...bills.map((b) => ({ date: b.billDate, type: 'BILL', ref: b.billNo, id: b.id, narration: 'Purchase bill', debit: 0, credit: b.total })),
      ...payments.map((p) => ({
        date: p.paymentDate, type: 'PAYMENT', ref: p.paymentNo, id: p.id,
        narration: `${p.mode}${p.reference ? ' ' + p.reference : ''}${D(p.tdsAmount).gt(0) ? ` (incl. TDS ${money(p.tdsAmount)})` : ''}`,
        debit: D(p.amount).add(p.tdsAmount), credit: 0,
      })),
    ];
}

@Controller('purchase-bills')
export class PurchaseBillsController {
  constructor(private readonly svc: PurchaseService, private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('purchase:view')
  async list(@ZodQuery(BillListQuery) q: z.infer<typeof BillListQuery>) {
    const r = q.ref;
    const where: Prisma.PurchaseBillWhereInput = {
      vendorId: q.vendorId, status: q.status, companyId: q.companyId,
      // q: bill no., MAWB no. or job no.
      OR: q.q ? [{ billNo: { contains: q.q, ...ci() } }, { mawbNo: { contains: q.q, ...ci() } }, { jobNo: { contains: q.q, ...ci() } }] : undefined,
      billDate: q.from || q.to ? { gte: q.from ? istStart(q.from) : undefined, lte: q.to ? istEnd(q.to) : undefined } : undefined,
      lines: r ? { some: { OR: [{ ref: { in: [...new Set([r, r.toUpperCase(), r.toLowerCase()])] } }, { shipment: { OR: [{ awbNo: r.toUpperCase() }, { forwardingNo: r }, { forwardingNo2: r }, { forwardingNo3: r }, { referenceNo: r }] } }] } } : undefined,
    };
    const bills = await this.prisma.purchaseBill.findMany({
      where, orderBy: { billDate: 'desc' }, take: 500,
      include: { vendor: { select: { code: true, name: true } }, _count: { select: { lines: true } } },
    });
    // ITD "Missing AWB": bill lines that matched no AWB of ours
    const missing = bills.length ? await this.prisma.purchaseBillLine.groupBy({ by: ['billId'], where: { billId: { in: bills.map((b) => b.id) }, shipmentId: null }, _count: true }) : [];
    const m = new Map(missing.map((x) => [x.billId, x._count]));
    return bills.map((b) => ({ ...b, missingAwbs: m.get(b.id) ?? 0 }));
  }
  @Post() @RequirePermission('purchase:create')
  create(@ZodBody(BillSchema) b: z.infer<typeof BillSchema>, @CurrentUser() u: AuthUser) { return this.svc.createBill(b, u); }
  @Get(':id') @RequirePermission('purchase:view')
  get(@Param('id') id: string) { return this.svc.getBill(id); }
  @Get(':id/reco') @RequirePermission('purchase:view')
  reco(@Param('id') id: string, @ZodQuery(z.object({ tolerance: z.coerce.number().min(0).max(1000).default(1) })) q: { tolerance: number }) { return this.svc.reco(id, q.tolerance); }
  @Post(':id/cancel') @RequirePermission('purchase:delete')
  cancel(@Param('id') id: string, @ZodBody(Reason) b: z.infer<typeof Reason>, @CurrentUser() u: AuthUser) { return this.svc.cancelBill(id, b.reason, u); }
}

@Controller('vendor-payments')
export class VendorPaymentsController {
  constructor(private readonly svc: PurchaseService, private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('purchase:view')
  list(@ZodQuery(ListQuery) q: z.infer<typeof ListQuery>) {
    return this.prisma.vendorPayment.findMany({ where: q, orderBy: { paymentDate: 'desc' }, take: 500, include: { vendor: { select: { code: true, name: true } } } });
  }
  @Post() @RequirePermission('purchase:create')
  create(@ZodBody(PaymentSchema) b: z.infer<typeof PaymentSchema>, @CurrentUser() u: AuthUser) { return this.svc.createPayment(b, u); }
  @Post(':id/cancel') @RequirePermission('purchase:delete')
  cancel(@Param('id') id: string, @ZodBody(Reason) b: z.infer<typeof Reason>, @CurrentUser() u: AuthUser) { return this.svc.cancelPayment(id, b.reason, u); }
}

@Controller('vendors')
export class VendorLedgerController {
  constructor(private readonly svc: PurchaseService) {}

  @Get(':id/ledger') @RequirePermission('purchase:view')
  ledger(@Param('id') id: string, @ZodQuery(LedgerQuery) q: z.infer<typeof LedgerQuery>) { return this.svc.ledger(id, q); }
}

@Module({ providers: [PurchaseService], controllers: [PurchaseBillsController, VendorPaymentsController, VendorLedgerController] })
export class PurchaseModule {}
