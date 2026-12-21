import { istEndOpt, istStartOpt } from '../common/dates';
import { BadRequestException, Controller, Get, Injectable, Module, NotFoundException, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { csvCell } from '../common/csv';
import { D, money } from '../common/money';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EInvoiceModule, EInvoiceService } from '../einvoice/einvoice.module';
import { lockRows } from '../common/db';
import { computeGst } from '../rates/rate-engine';
import { moveWallet } from '../wallet/ledger';
import { ageing, LedgerEntry, statement } from './ledger';
import { checkBankAccount } from './bank';
import { switchOn } from '../masters/party-settings';

const amount = z.coerce.number().positive().max(1e10);
const PaymentModeEnum = z.enum(['CASH', 'CHEQUE', 'NEFT', 'UPI', 'CARD', 'OTHER']);
const ReceiptSchema = z.object({
  customerId: z.string(),
  companyId: z.string().optional(), // defaults to the customer's billing company
  receiptDate: z.coerce.date(),
  amount,
  tdsAmount: z.coerce.number().min(0).default(0),
  deductionAmount: z.coerce.number().min(0).default(0),
  roundOff: z.coerce.number().min(-100).max(100).default(0),
  gatewayType: z.string().trim().max(30).optional(),
  chequeDate: z.coerce.date().optional(),
  against: z.enum(['INVOICE', 'OPENING_BALANCE', 'DEBIT_NOTE', 'UNBILLED', 'FUTURE_INVOICES', 'FUTURE_DEBIT_NOTE']).optional(),
  mode: PaymentModeEnum,
  reference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
  bankAccountId: z.string().optional(),
  allocations: z.array(z.object({ invoiceId: z.string(), amount })).default([]),
});
const NoteSchema = z.object({
  kind: z.enum(['CREDIT', 'DEBIT']),
  customerId: z.string(),
  invoiceId: z.string().optional(),
  noteDate: z.coerce.date(),
  taxableAmount: amount,
  reason: z.string().trim().min(3).max(500),
  category: z.string().trim().max(80).optional(),
  awbNo: z.string().trim().max(40).optional(),
});
const Reason = z.object({ reason: z.string().trim().min(3) });
const LedgerQuery = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

const norm = (s?: string | null) => (s ?? '').trim().toLowerCase();
const gstRate = () => Number(process.env.GST_RATE ?? 18);
type Tx = Prisma.TransactionClient;

/** Open amount on each FINAL invoice: total + debit notes - credit notes - receipts allocated. */
export async function invoiceOutstanding(db: Tx | PrismaService, where: Prisma.InvoiceWhereInput) {
  const invoices = await db.invoice.findMany({
    where: { ...where, status: 'FINAL' },
    orderBy: { invoiceDate: 'asc' },
    select: {
      id: true, invoiceNo: true, invoiceDate: true, total: true, customerId: true,
      allocations: { where: { receipt: { status: 'ACTIVE' } }, select: { amount: true } },
      notes: { where: { status: 'ACTIVE' }, select: { kind: true, total: true } },
    },
  });
  return invoices.map((i) => {
    const received = i.allocations.reduce((s, a) => s.add(a.amount), D(0));
    const adj = i.notes.reduce((s, n) => (n.kind === 'DEBIT' ? s.add(n.total) : s.sub(n.total)), D(0));
    const outstanding = money(D(i.total).add(adj).sub(received));
    return { id: i.id, invoiceNo: i.invoiceNo, invoiceDate: i.invoiceDate, customerId: i.customerId, total: i.total, received: money(received), adjustments: money(adj), outstanding };
  });
}

/** Everything a customer owes or has paid, as ledger entries. */
export async function customerEntries(db: Tx | PrismaService, customerId: string): Promise<LedgerEntry[]> {
  const [invoices, notes, receipts, openings, refunds] = await Promise.all([
    db.invoice.findMany({ where: { customerId, status: 'FINAL' }, select: { id: true, invoiceNo: true, invoiceDate: true, total: true } }),
    db.customerNote.findMany({ where: { customerId, status: 'ACTIVE' }, select: { id: true, noteNo: true, kind: true, noteDate: true, total: true, reason: true } }),
    db.receipt.findMany({ where: { customerId, status: 'ACTIVE' }, select: { id: true, receiptNo: true, receiptDate: true, amount: true, tdsAmount: true, deductionAmount: true, roundOff: true, mode: true, reference: true } }),
    db.openingBalance.findMany({ where: { customerId, party: 'CUSTOMER', status: 'ACTIVE' } }),
    db.customerRefund.findMany({ where: { customerId, status: 'ACTIVE' } }),
  ]);
  return [
    ...invoices.map((i) => ({ date: i.invoiceDate, type: 'INVOICE', ref: i.invoiceNo, id: i.id, narration: 'Tax invoice', debit: i.total, credit: 0 })),
    ...notes.map((n) => ({
      date: n.noteDate, type: n.kind === 'CREDIT' ? 'CREDIT_NOTE' : 'DEBIT_NOTE', ref: n.noteNo, id: n.id, narration: n.reason,
      debit: n.kind === 'DEBIT' ? n.total : 0, credit: n.kind === 'CREDIT' ? n.total : 0,
    })),
    ...receipts.map((r) => ({
      date: r.receiptDate, type: 'RECEIPT', ref: r.receiptNo, id: r.id,
      narration: `${r.mode}${r.reference ? ' ' + r.reference : ''}${D(r.tdsAmount).gt(0) ? ` (incl. TDS ${money(r.tdsAmount)})` : ''}${D(r.deductionAmount).gt(0) ? ` (deduction ${money(r.deductionAmount)})` : ''}${!D(r.roundOff).eq(0) ? ` (round off ${money(r.roundOff)})` : ''}`,
      debit: 0, credit: D(r.amount).add(r.tdsAmount).add(r.deductionAmount).add(r.roundOff),
    })),
    ...openings.map((o) => ({
      date: o.asOf, type: 'OPENING', ref: 'Opening balance', id: o.id, narration: o.notes ?? 'Opening balance',
      debit: D(o.amount).gt(0) ? o.amount : 0, credit: D(o.amount).lt(0) ? D(o.amount).neg() : 0,
    })),
    ...refunds.map((r) => ({ date: r.refundDate, type: 'REFUND', ref: r.refundNo, id: r.id, narration: `Refund ${r.mode}${r.reference ? ' ' + r.reference : ''}`, debit: r.amount, credit: 0 })),
  ];
}

/**
 * Credit exposure = ledger balance + value of booked but not yet invoiced AWBs
 * (taxable + GST). Used for the credit limit check at booking.
 */
export async function customerExposure(db: Tx | PrismaService, customerId: string) {
  const [entries, unbilled] = await Promise.all([
    customerEntries(db, customerId),
    db.shipment.aggregate({ where: { customerId, invoiceId: null, status: { not: 'CANCELLED' }, paymentMode: 'CREDIT' }, _sum: { taxableAmount: true, nonTaxableAmount: true } }),
  ]);
  const balance = statement(entries).closing;
  const unbilledValue = money(D(unbilled._sum.taxableAmount ?? 0).mul(1 + gstRate() / 100).add(D(unbilled._sum.nonTaxableAmount ?? 0)));
  return { balance, unbilled: unbilledValue, exposure: money(balance.add(unbilledValue)) };
}

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly einvoice: EInvoiceService,
  ) {}

  private async customerCompany(customerId: string, companyId?: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, include: { billingCompany: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    const company = companyId ? await this.prisma.company.findUnique({ where: { id: companyId } }) : customer.billingCompany;
    if (!company) throw new BadRequestException('Set a billing company on the customer first');
    return { customer, company };
  }

  // ---------- receipts ----------

  async createReceipt(b: z.infer<typeof ReceiptSchema>, user: AuthUser) {
    const { customer, company } = await this.customerCompany(b.customerId, b.companyId);
    const gross = money(D(b.amount).add(b.tdsAmount).add(b.deductionAmount).add(b.roundOff));
    const allocated = b.allocations.reduce((s, a) => s.add(a.amount), D(0));
    if (allocated.gt(gross)) throw new BadRequestException(`Allocated ${money(allocated)} is more than amount + TDS + deductions ${gross}`);
    const ids = b.allocations.map((a) => a.invoiceId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Same invoice twice in allocations');

    const receipt = await this.prisma.$transaction(async (tx) => {
      if (ids.length) {
        // Lock the invoices so two receipts can't over-pay the same one.
        await lockRows(tx, 'Invoice', ids);
        const open = new Map((await invoiceOutstanding(tx, { id: { in: ids }, customerId: customer.id, companyId: company.id })).map((o) => [o.id, o]));
        for (const a of b.allocations) {
          const o = open.get(a.invoiceId);
          if (!o) throw new BadRequestException('Invoice not found for this customer and company, or it is cancelled');
          if (D(a.amount).gt(o.outstanding)) throw new BadRequestException(`${o.invoiceNo}: only ${o.outstanding} is outstanding`);
        }
      }
      if (b.bankAccountId) await checkBankAccount(tx, b.bankAccountId, company.id);
      const receiptNo = await nextNumber(tx, `RC/${company.code}/`, 5);
      return tx.receipt.create({
        data: {
          receiptNo, receiptDate: b.receiptDate, companyId: company.id, customerId: customer.id,
          amount: money(b.amount), tdsAmount: money(b.tdsAmount), deductionAmount: money(b.deductionAmount), roundOff: money(b.roundOff),
          gatewayType: b.gatewayType, chequeDate: b.chequeDate, against: b.against ?? (b.allocations.length ? 'INVOICE' : undefined),
          mode: b.mode, reference: b.reference, notes: b.notes, bankAccountId: b.bankAccountId ?? null,
          createdById: user.id,
          allocations: { create: b.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: money(a.amount) })) },
        },
      });
    });
    await audit(this.prisma, user.id, 'receipt', receipt.id, 'create');
    return this.getReceipt(receipt.id);
  }

  async getReceipt(id: string) {
    const r = await this.prisma.receipt.findFirst({
      where: { OR: [{ id }, { receiptNo: id }] },
      include: { customer: { select: { id: true, code: true, name: true } }, company: { select: { id: true, code: true, name: true } }, allocations: { include: { invoice: { select: { invoiceNo: true, invoiceDate: true, total: true } } } } },
    });
    if (!r) throw new NotFoundException('Receipt not found');
    return r;
  }

  async cancelReceipt(id: string, reason: string, user: AuthUser) {
    const r = await this.getReceipt(id);
    if (r.status === 'CANCELLED') throw new BadRequestException('Already cancelled');
    await this.prisma.$transaction(async (tx) => {
      await tx.receipt.update({ where: { id: r.id }, data: { status: 'CANCELLED' } });
      // A wallet recharge receipt takes its money back out of the wallet.
      const recharge = await tx.walletTxn.findFirst({ where: { receiptId: r.id, type: 'RECHARGE' } });
      if (recharge) {
        await moveWallet(tx, { customerId: r.customerId, type: 'ADJUST', amount: D(recharge.amount).neg(), receiptId: r.id, remarks: `Recharge receipt ${r.receiptNo} cancelled: ${reason}`, userId: user.id, allowNegative: true });
      }
    });
    await audit(this.prisma, user.id, 'receipt', r.id, 'cancel', { reason });
    return this.getReceipt(r.id);
  }

  // ---------- credit / debit notes ----------

  async createNote(b: z.infer<typeof NoteSchema>, user: AuthUser) {
    const { customer, company: defaultCompany } = await this.customerCompany(b.customerId);
    let company = defaultCompany;
    let rate = gstRate();
    let sameState = !!customer.state && norm(customer.state) === norm(defaultCompany.state);
    // A note against one AWB: the AWB must be this customer's.
    let awb: string | undefined;
    if (b.awbNo) {
      const s = await this.prisma.shipment.findFirst({ where: { OR: [{ awbNo: b.awbNo.toUpperCase() }, { forwardingNo: b.awbNo }] }, select: { awbNo: true, customerId: true } });
      if (!s || s.customerId !== customer.id) throw new BadRequestException(`AWB ${b.awbNo} not found for this customer`);
      awb = s.awbNo;
    }
    const note = await this.prisma.$transaction(async (tx) => {
      if (b.invoiceId) {
        await lockRows(tx, 'Invoice', [b.invoiceId]);
        const inv = await tx.invoice.findUnique({ where: { id: b.invoiceId }, include: { company: true } });
        if (!inv || inv.customerId !== customer.id || inv.status !== 'FINAL') throw new BadRequestException('Invoice not found for this customer, or it is cancelled');
        // A note follows the tax treatment of the invoice it corrects.
        company = inv.company;
        rate = Number(inv.gstRate);
        sameState = D(inv.igst).eq(0) && D(inv.cgst).gt(0);
      }
      const gst = computeGst(money(b.taxableAmount), rate, sameState);
      if (b.invoiceId && b.kind === 'CREDIT') {
        const [o] = await invoiceOutstanding(tx, { id: b.invoiceId });
        if (gst.total.gt(o.outstanding)) throw new BadRequestException(`Credit note ${gst.total} is more than the ${o.outstanding} outstanding on ${o.invoiceNo}`);
      }
      const noteNo = await nextNumber(tx, `${b.kind === 'CREDIT' ? 'CN' : 'DN'}/${company.code}/`, 5);
      return tx.customerNote.create({
        data: {
          noteNo, kind: b.kind, noteDate: b.noteDate, companyId: company.id, customerId: customer.id, invoiceId: b.invoiceId,
          reason: b.reason, category: b.category, awbNo: awb, taxableAmount: money(b.taxableAmount), gstRate: D(rate), ...gst, createdById: user.id,
        },
      });
    });
    await audit(this.prisma, user.id, 'note', note.id, 'create');
    await this.einvoice.autoGenerate('note', note.id, user);
    return this.getNote(note.id);
  }

  async getNote(id: string) {
    const n = await this.prisma.customerNote.findFirst({
      where: { OR: [{ id }, { noteNo: id }] },
      include: { customer: true, company: true, invoice: { select: { id: true, invoiceNo: true, invoiceDate: true } }, einvoice: { select: { status: true, irn: true, ackNo: true, ackDate: true, mode: true, error: true } } },
    });
    if (!n) throw new NotFoundException('Note not found');
    return n;
  }

  async cancelNote(id: string, reason: string, user: AuthUser) {
    const n = await this.getNote(id);
    if (n.status === 'CANCELLED') throw new BadRequestException('Already cancelled');
    if (await this.einvoice.hasActiveIrn('note', n.id)) throw new BadRequestException('This note has an IRN. Cancel the IRN first (within 24 hours of generation).');
    if (n.kind === 'DEBIT' && n.invoiceId) {
      // Taking a debit note away must not leave the invoice over-paid.
      const [o] = await invoiceOutstanding(this.prisma, { id: n.invoiceId });
      if (o && D(o.outstanding).lt(n.total)) throw new BadRequestException('Receipts are already allocated against this debit note. Cancel those first.');
    }
    await this.prisma.customerNote.update({ where: { id: n.id }, data: { status: 'CANCELLED' } });
    await audit(this.prisma, user.id, 'note', n.id, 'cancel', { reason });
    return this.getNote(n.id);
  }

  // ---------- ledger / outstanding ----------

  async ledger(customerId: string, q: z.infer<typeof LedgerQuery>) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, code: true, name: true, creditLimit: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    const s = statement(await customerEntries(this.prisma, customerId), istStartOpt(q.from), istEndOpt(q.to));
    return { customer, from: q.from ?? null, to: q.to ?? null, ...s };
  }

  private async partiesWithOpening() {
    const [o, r] = await Promise.all([
      this.prisma.openingBalance.findMany({ where: { party: 'CUSTOMER', status: 'ACTIVE' }, select: { customerId: true } }),
      this.prisma.customerRefund.findMany({ where: { status: 'ACTIVE' }, select: { customerId: true } }),
    ]);
    return [...new Set([...o, ...r].map((x) => x.customerId!).filter(Boolean))];
  }

  /**
   * Customer outstanding (ITD Outstanding): balance from the ledger up to `to`, unbilled AWBs
   * (count and value with GST), balance with and without unbilled, open-invoice ageing.
   * Filters: company, salesman, customer type, hub; exclude zero / negative balances.
   */
  async outstanding(customerId?: string, q: OutstandingQueryInput = { excludeZero: true, excludeNegative: false }) {
    const asOf = new Date();
    const until = q.to ? istEndOpt(q.to)! : undefined; // "Until" date; without it everything counts
    const open = (await invoiceOutstanding(this.prisma, customerId ? { customerId } : {})).filter((o) => !o.outstanding.eq(0) && (!until || o.invoiceDate <= until));
    const scope: Prisma.CustomerWhereInput = {
      ...(q.companyId ? { billingCompanyId: q.companyId } : {}),
      ...(q.salesmanId ? { salesmanId: q.salesmanId } : {}),
      ...(q.customerType ? { customerType: q.customerType } : {}),
      ...(q.hubId ? { originHubId: q.hubId } : {}),
      ...(q.active !== undefined ? { active: q.active } : {}),
    };
    const customers = await this.prisma.customer.findMany({
      where: customerId ? { id: customerId } : { AND: [scope, { OR: [{ invoices: { some: {} } }, { receipts: { some: {} } }, { notes: { some: {} } }, { id: { in: await this.partiesWithOpening() } }, { shipments: { some: { invoiceId: null, status: { not: 'CANCELLED' } } } }] }] },
      select: { id: true, code: true, name: true, creditLimit: true, customerType: true, salesmanId: true, settings: true },
      orderBy: { code: 'asc' },
    });
    const salesmen = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(customers.map((c) => c.salesmanId).filter(Boolean) as string[])] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const all = await Promise.all(
      customers.map(async (c) => {
        const mine = open.filter((o) => o.customerId === c.id);
        const [entries, unb] = await Promise.all([
          customerEntries(this.prisma, c.id),
          this.prisma.shipment.aggregate({ where: { customerId: c.id, invoiceId: null, status: { not: 'CANCELLED' }, paymentMode: 'CREDIT', ...(until ? { bookingDate: { lte: until } } : {}) }, _sum: { taxableAmount: true, nonTaxableAmount: true }, _count: true }),
        ]);
        const st = statement(entries, undefined, until);
        const unbilled = money(D(unb._sum.taxableAmount ?? 0).mul(1 + gstRate() / 100).add(D(unb._sum.nonTaxableAmount ?? 0)));
        const invoicesOpen = money(mine.reduce((s, o) => s.add(o.outstanding), D(0)));
        const exposure = money(st.closing.add(unbilled));
        return {
          customer: { id: c.id, code: c.code, name: c.name, creditLimit: c.creditLimit, customerType: c.customerType },
          salesman: c.salesmanId ? salesmen.get(c.salesmanId) ?? null : null,
          debit: st.totalDebit,
          credit: st.totalCredit,
          balance: st.closing,
          invoicesOpen,
          // Receipts or credit notes not tied to an invoice ("on account").
          onAccount: money(invoicesOpen.sub(st.closing)),
          unbilledCount: unb._count,
          unbilled,
          exposure,
          balanceInclUnbilled: exposure,
          balanceExclUnbilled: st.closing,
          overLimit: D(c.creditLimit).gt(0) && exposure.gt(c.creditLimit),
          ageing: ageing(mine.map((o) => ({ date: o.invoiceDate, outstanding: o.outstanding })), until ?? asOf),
          invoices: customerId ? mine : undefined,
        };
      }),
    );
    // ITD customer switches "Don't show in outstanding report" / "... in unbilled or outstanding"
    const hidden = new Set(customers.filter((c) => switchOn(c.settings, 'dont_show_this_customer_in_outstanding_report') || switchOn(c.settings, 'dont_show_it_in_unbilled_or_outstanding')).map((c) => c.id));
    const rows = customerId
      ? all
      : all.filter((r) => !hidden.has(r.customer.id) && !(q.excludeZero && r.balance.eq(0) && r.unbilled.eq(0)) && !(q.excludeNegative && r.exposure.lt(0)));
    const total = (k: 'balance' | 'unbilled' | 'exposure' | 'debit' | 'credit') => money(rows.reduce((s, r) => s.add(r[k]), D(0)));
    return {
      asOf: until ?? asOf, rows,
      totals: { balance: total('balance'), unbilled: total('unbilled'), exposure: total('exposure'), debit: total('debit'), credit: total('credit'), unbilledCount: rows.reduce((n, r) => n + r.unbilledCount, 0) },
    };
  }
}

const yesNo = z.preprocess((v) => (v === 'true' || v === true ? true : v === 'false' || v === false ? false : undefined), z.boolean().optional());
export const OutstandingQuery = z.object({
  to: z.coerce.date().optional(),
  companyId: z.string().optional(),
  salesmanId: z.string().optional(),
  customerType: z.string().optional(),
  hubId: z.string().optional(),
  active: yesNo,
  excludeZero: yesNo.transform((v) => v ?? true),
  excludeNegative: yesNo.transform((v) => v ?? false),
});
type OutstandingQueryInput = z.infer<typeof OutstandingQuery>;

const ListQuery = z.object({ customerId: z.string().optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(), status: z.enum(['ACTIVE', 'CANCELLED']).optional() });
const dateRange = (field: string, q: { from?: Date; to?: Date }) =>
  q.from || q.to ? { [field]: { gte: istStartOpt(q.from), lte: istEndOpt(q.to) } } : {};

@Controller('receipts')
export class ReceiptsController {
  constructor(private readonly svc: AccountsService, private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('accounts:view')
  list(@ZodQuery(ListQuery) q: z.infer<typeof ListQuery>) {
    return this.prisma.receipt.findMany({
      where: { customerId: q.customerId, status: q.status, ...dateRange('receiptDate', q) },
      orderBy: [{ receiptDate: 'desc' }, { receiptNo: 'desc' }], take: 500,
      include: { customer: { select: { code: true, name: true } }, _count: { select: { allocations: true } } },
    });
  }
  @Post() @RequirePermission('accounts:create')
  create(@ZodBody(ReceiptSchema) b: z.infer<typeof ReceiptSchema>, @CurrentUser() u: AuthUser) { return this.svc.createReceipt(b, u); }
  @Get(':id') @RequirePermission('accounts:view')
  get(@Param('id') id: string) { return this.svc.getReceipt(id); }
  @Post(':id/cancel') @RequirePermission('accounts:delete')
  cancel(@Param('id') id: string, @ZodBody(Reason) b: z.infer<typeof Reason>, @CurrentUser() u: AuthUser) { return this.svc.cancelReceipt(id, b.reason, u); }
}

@Controller('notes')
export class NotesController {
  constructor(private readonly svc: AccountsService, private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('accounts:view')
  list(@ZodQuery(ListQuery.extend({ kind: z.enum(['CREDIT', 'DEBIT']).optional() })) q: z.infer<typeof ListQuery> & { kind?: 'CREDIT' | 'DEBIT' }) {
    return this.prisma.customerNote.findMany({
      where: { customerId: q.customerId, status: q.status, kind: q.kind, ...dateRange('noteDate', q) },
      orderBy: [{ noteDate: 'desc' }, { noteNo: 'desc' }], take: 500,
      include: { customer: { select: { code: true, name: true } }, invoice: { select: { invoiceNo: true } } },
    });
  }
  @Post() @RequirePermission('accounts:create')
  create(@ZodBody(NoteSchema) b: z.infer<typeof NoteSchema>, @CurrentUser() u: AuthUser) { return this.svc.createNote(b, u); }
  @Get(':id') @RequirePermission('accounts:view')
  get(@Param('id') id: string) { return this.svc.getNote(id); }
  @Post(':id/cancel') @RequirePermission('accounts:delete')
  cancel(@Param('id') id: string, @ZodBody(Reason) b: z.infer<typeof Reason>, @CurrentUser() u: AuthUser) { return this.svc.cancelNote(id, b.reason, u); }
}

@Controller('accounts')
export class AccountsController {
  constructor(private readonly svc: AccountsService) {}

  @Get('outstanding') @RequirePermission('accounts:view')
  outstanding(@ZodQuery(OutstandingQuery) q: z.infer<typeof OutstandingQuery>) { return this.svc.outstanding(undefined, q); }

  @Get('customers/:id/outstanding') @RequirePermission('accounts:view')
  customerOutstanding(@Param('id') id: string) { return this.svc.outstanding(id); }

  @Get('customers/:id/ledger') @RequirePermission('accounts:view')
  ledger(@Param('id') id: string, @ZodQuery(LedgerQuery) q: z.infer<typeof LedgerQuery>) { return this.svc.ledger(id, q); }

  @Get('customers/:id/ledger.csv') @RequirePermission('accounts:export')
  async ledgerCsv(@Param('id') id: string, @ZodQuery(LedgerQuery) q: z.infer<typeof LedgerQuery>, @Res() res: Response) {
    const l = await this.svc.ledger(id, q);
    const line = (cells: unknown[]) => cells.map(csvCell).join(',');
    const rows = [
      line(['Date', 'Type', 'Ref', 'Narration', 'Debit', 'Credit', 'Balance']),
      line(['', 'OPENING', '', '', '', '', l.opening]),
      ...l.rows.map((r) => line([r.date.toISOString().slice(0, 10), r.type, r.ref, r.narration ?? '', r.debit, r.credit, r.balance])),
      line(['', 'CLOSING', '', '', l.totalDebit, l.totalCredit, l.closing]),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ledger-${l.customer.code.replace(/[^A-Za-z0-9_-]/g, '')}.csv"`);
    res.send('\uFEFF' + rows.join('\r\n'));
  }
}

@Module({ imports: [EInvoiceModule], providers: [AccountsService], controllers: [ReceiptsController, NotesController, AccountsController], exports: [AccountsService] })
export class AccountsModule {}

