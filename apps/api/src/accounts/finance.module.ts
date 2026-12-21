/**
 * ITD Accounts screens that were missing: bank accounts + bank ledger, bank transfer,
 * customer refund, opening balances (customer and vendor), vendor credit / debit notes,
 * vendor outstanding.
 */
import { istEndOpt, istStartOpt } from '../common/dates';
import { BadRequestException, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { csvObjects } from '../common/csv';
import { D, money } from '../common/money';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery, patchOf } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { computeGst } from '../rates/rate-engine';
import { checkBankAccount } from './bank';
import { LedgerEntry, statement } from './ledger';
import { vendorEntries } from './purchase.module';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').transform((v) => new Date(`${v}T00:00:00Z`));
const text = (max: number) => z.string().trim().max(max).optional();
const Mode = z.enum(['CASH', 'CHEQUE', 'NEFT', 'UPI', 'CARD', 'OTHER']);
const Range = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });
const ListQ = Range.extend({ status: z.enum(['ACTIVE', 'CANCELLED']).optional(), customerId: z.string().optional(), vendorId: z.string().optional(), party: z.enum(['CUSTOMER', 'VENDOR']).optional() });
const Cancel = z.object({ reason: z.string().trim().min(3).max(300) });

const BankSchema = z.object({
  companyId: z.string(), name: z.string().trim().min(1).max(100), accountNo: z.string().trim().min(1).max(40), ifsc: text(20).nullable(), branch: text(100).nullable(),
  openingBalance: z.coerce.number().default(0), openingDate: day, active: z.boolean().optional(),
});
const OpeningSchema = z.object({
  party: z.enum(['CUSTOMER', 'VENDOR']), customerId: z.string().optional(), vendorId: z.string().optional(), companyId: z.string(),
  amount: z.coerce.number().refine((n) => n !== 0, 'Amount cannot be 0'), asOf: day, notes: text(300),
});
const TransferSchema = z.object({
  companyId: z.string(), fromAccountId: z.string(), toAccountId: z.string(), amount: z.coerce.number().positive(), transferDate: z.coerce.date(), notes: text(300),
});
const RefundSchema = z.object({
  customerId: z.string(), companyId: z.string(), bankAccountId: z.string().optional(), amount: z.coerce.number().positive(), refundDate: z.coerce.date(),
  mode: Mode, reference: text(100), notes: text(300),
});
const VendorNoteSchema = z.object({
  kind: z.enum(['CREDIT', 'DEBIT']), vendorId: z.string(), companyId: z.string(), billId: z.string().optional(), noteDate: z.coerce.date(),
  reason: z.string().trim().min(3).max(300), taxableAmount: z.coerce.number().positive(), gstRate: z.coerce.number().min(0).max(28).default(18),
  taxType: z.enum(['IGST', 'CGST_SGST']).default('IGST'),
  category: z.string().trim().max(80).optional(),
  awbNo: z.string().trim().max(40).optional(),
});

@Injectable()
export class FinanceService {
  constructor(private readonly prisma: PrismaService) {}

  private async company(id: string) {
    const c = await this.prisma.company.findUnique({ where: { id } });
    if (!c) throw new BadRequestException('Company not found');
    return c;
  }

  // ---------- bank accounts ----------
  async bankEntries(accountId: string): Promise<LedgerEntry[]> {
    const a = await this.prisma.bankAccount.findUnique({ where: { id: accountId } });
    if (!a) throw new NotFoundException('Bank account not found');
    const [receipts, payments, refunds, tin, tout] = await Promise.all([
      this.prisma.receipt.findMany({ where: { bankAccountId: accountId, status: 'ACTIVE' }, include: { customer: { select: { code: true } } } }),
      this.prisma.vendorPayment.findMany({ where: { bankAccountId: accountId, status: 'ACTIVE' }, include: { vendor: { select: { code: true } } } }),
      this.prisma.customerRefund.findMany({ where: { bankAccountId: accountId, status: 'ACTIVE' } }),
      this.prisma.bankTransfer.findMany({ where: { toAccountId: accountId, status: 'ACTIVE' } }),
      this.prisma.bankTransfer.findMany({ where: { fromAccountId: accountId, status: 'ACTIVE' } }),
    ]);
    // Bank ledger: money in on the debit side, money out on the credit side.
    return [
      { date: a.openingDate, type: 'OPENING', ref: 'Opening balance', id: a.id, debit: D(a.openingBalance).gt(0) ? a.openingBalance : 0, credit: D(a.openingBalance).lt(0) ? D(a.openingBalance).neg() : 0 },
      ...receipts.map((r) => ({ date: r.receiptDate, type: 'RECEIPT', ref: r.receiptNo, id: r.id, narration: `From ${r.customer.code} ${r.mode}${r.reference ? ' ' + r.reference : ''}`, debit: r.amount, credit: 0 })),
      ...tin.map((t) => ({ date: t.transferDate, type: 'TRANSFER_IN', ref: t.transferNo, id: t.id, narration: t.notes ?? 'Bank transfer in', debit: t.amount, credit: 0 })),
      ...payments.map((p) => ({ date: p.paymentDate, type: 'PAYMENT', ref: p.paymentNo, id: p.id, narration: `To ${p.vendor.code} ${p.mode}${p.reference ? ' ' + p.reference : ''}`, debit: 0, credit: p.amount })),
      ...refunds.map((r) => ({ date: r.refundDate, type: 'REFUND', ref: r.refundNo, id: r.id, narration: `Refund ${r.mode}`, debit: 0, credit: r.amount })),
      ...tout.map((t) => ({ date: t.transferDate, type: 'TRANSFER_OUT', ref: t.transferNo, id: t.id, narration: t.notes ?? 'Bank transfer out', debit: 0, credit: t.amount })),
    ];
  }

  async bankAccounts() {
    const rows = await this.prisma.bankAccount.findMany({ orderBy: [{ companyId: 'asc' }, { name: 'asc' }] });
    const companies = await this.prisma.company.findMany({ select: { id: true, code: true } });
    return Promise.all(
      rows.map(async (a) => ({ ...a, companyCode: companies.find((c) => c.id === a.companyId)?.code, balance: statement(await this.bankEntries(a.id)).closing })),
    );
  }

  async bankLedger(id: string, q: z.infer<typeof Range>) {
    const account = await this.prisma.bankAccount.findUnique({ where: { id } });
    if (!account) throw new NotFoundException('Bank account not found');
    return { account, ...statement(await this.bankEntries(id), istStartOpt(q.from), istEndOpt(q.to)) };
  }

  async createBank(b: z.infer<typeof BankSchema>, u: AuthUser) {
    await this.company(b.companyId);
    if (await this.prisma.bankAccount.findFirst({ where: { companyId: b.companyId, accountNo: b.accountNo } })) throw new BadRequestException('This account no. already exists for the company');
    const a = await this.prisma.bankAccount.create({ data: { ...b, openingBalance: money(b.openingBalance) } });
    await audit(this.prisma, u.id, 'bank_account', a.id, 'create', b);
    return a;
  }

  async updateBank(id: string, b: Partial<z.infer<typeof BankSchema>>, u: AuthUser) {
    const a = await this.prisma.bankAccount.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Bank account not found');
    if (b.companyId && b.companyId !== a.companyId) throw new BadRequestException('Company of a bank account cannot change');
    const row = await this.prisma.bankAccount.update({ where: { id }, data: { ...b, ...(b.openingBalance !== undefined ? { openingBalance: money(b.openingBalance) } : {}) } });
    await audit(this.prisma, u.id, 'bank_account', id, 'update', { before: a, after: b });
    return row;
  }

  // ---------- transfers ----------
  async createTransfer(b: z.infer<typeof TransferSchema>, u: AuthUser) {
    if (b.fromAccountId === b.toAccountId) throw new BadRequestException('From and to accounts must be different');
    const company = await this.company(b.companyId);
    const t = await this.prisma.$transaction(async (tx) => {
      await checkBankAccount(tx, b.fromAccountId, company.id);
      await checkBankAccount(tx, b.toAccountId, company.id);
      const transferNo = await nextNumber(tx, `BT/${company.code}/`, 5);
      return tx.bankTransfer.create({ data: { ...b, transferNo, amount: money(b.amount), createdById: u.id } });
    });
    await audit(this.prisma, u.id, 'bank_transfer', t.id, 'create', b);
    return t;
  }

  // ---------- refunds ----------
  async createRefund(b: z.infer<typeof RefundSchema>, u: AuthUser) {
    const company = await this.company(b.companyId);
    const customer = await this.prisma.customer.findUnique({ where: { id: b.customerId } });
    if (!customer) throw new BadRequestException('Customer not found');
    const r = await this.prisma.$transaction(async (tx) => {
      if (b.bankAccountId) await checkBankAccount(tx, b.bankAccountId, company.id);
      const refundNo = await nextNumber(tx, `RF/${company.code}/`, 5);
      return tx.customerRefund.create({ data: { ...b, refundNo, amount: money(b.amount), createdById: u.id } });
    });
    await audit(this.prisma, u.id, 'refund', r.id, 'create', b);
    return r;
  }

  // ---------- opening balances ----------
  async createOpening(b: z.infer<typeof OpeningSchema>, u: AuthUser) {
    await this.company(b.companyId);
    if (b.party === 'CUSTOMER') {
      if (!b.customerId || !(await this.prisma.customer.findUnique({ where: { id: b.customerId } }))) throw new BadRequestException('Customer not found');
      b.vendorId = undefined;
    } else {
      if (!b.vendorId || !(await this.prisma.vendor.findUnique({ where: { id: b.vendorId } }))) throw new BadRequestException('Vendor not found');
      b.customerId = undefined;
    }
    const dup = await this.prisma.openingBalance.findFirst({ where: { party: b.party, customerId: b.customerId ?? null, vendorId: b.vendorId ?? null, companyId: b.companyId, status: 'ACTIVE' } });
    if (dup) throw new BadRequestException('An opening balance already exists for this party and company. Cancel it first.');
    const o = await this.prisma.openingBalance.create({ data: { ...b, amount: money(b.amount), createdById: u.id } });
    await audit(this.prisma, u.id, 'opening_balance', o.id, 'create', b);
    return o;
  }

  /** CSV: party (customer/vendor), code, amount, date, company (code), notes. */
  async importOpenings(csv: string, u: AuthUser) {
    const rows = csvObjects(csv);
    const errors: { row: number; error: string }[] = [];
    let saved = 0;
    for (const [i, r] of rows.entries()) {
      try {
        const party = (r.party || 'customer').toUpperCase() as 'CUSTOMER' | 'VENDOR';
        const code = (r.code ?? '').toUpperCase();
        const company = await this.prisma.company.findFirst({ where: r.company ? { code: r.company.toUpperCase() } : {} });
        if (!company) throw new BadRequestException('Company not found');
        const id = party === 'VENDOR'
          ? (await this.prisma.vendor.findUnique({ where: { code } }))?.id
          : (await this.prisma.customer.findUnique({ where: { code } }))?.id;
        if (!id) throw new BadRequestException(`${party.toLowerCase()} ${code} not found`);
        const parsed = OpeningSchema.safeParse({ party, companyId: company.id, amount: r.amount, asOf: r.date, notes: r.notes || undefined, ...(party === 'VENDOR' ? { vendorId: id } : { customerId: id }) });
        if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; '));
        await this.createOpening(parsed.data, u);
        saved++;
      } catch (e: any) {
        errors.push({ row: i + 2, error: e?.response?.message ?? e?.message ?? 'Failed' });
      }
    }
    return { rows: rows.length, saved, errors: errors.slice(0, 200) };
  }

  // ---------- vendor notes ----------
  async createVendorNote(b: z.infer<typeof VendorNoteSchema>, u: AuthUser) {
    const company = await this.company(b.companyId);
    if (!(await this.prisma.vendor.findUnique({ where: { id: b.vendorId } }))) throw new BadRequestException('Vendor not found');
    if (b.billId) {
      const bill = await this.prisma.purchaseBill.findUnique({ where: { id: b.billId } });
      if (!bill || bill.vendorId !== b.vendorId || bill.status !== 'ACTIVE') throw new BadRequestException('Bill not found for this vendor');
    }
    const gst = computeGst(money(b.taxableAmount), b.gstRate, b.taxType === 'CGST_SGST');
    const n = await this.prisma.$transaction(async (tx) => {
      const noteNo = await nextNumber(tx, `V${b.kind === 'CREDIT' ? 'CN' : 'DN'}/${company.code}/`, 5);
      return tx.vendorNote.create({
        data: {
          noteNo, kind: b.kind, noteDate: b.noteDate, vendorId: b.vendorId, companyId: company.id, billId: b.billId ?? null, reason: b.reason, category: b.category, awbNo: b.awbNo?.toUpperCase(),
          taxableAmount: money(b.taxableAmount), gstRate: b.gstRate, cgst: gst.cgst, sgst: gst.sgst, igst: gst.igst, total: gst.total, createdById: u.id,
        },
      });
    });
    await audit(this.prisma, u.id, 'vendor_note', n.id, 'create', b);
    return n;
  }

  async vendorOutstanding() {
    const vendors = await this.prisma.vendor.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } });
    const rows = await Promise.all(
      vendors.map(async (v) => {
        const s = statement(await vendorEntries(this.prisma, v.id));
        return { vendor: v, billed: s.totalCredit, paid: s.totalDebit, payable: money(s.closing.neg()) };
      }),
    );
    const open = rows.filter((r) => !r.payable.eq(0) || r.billed.gt(0));
    return { rows: open, total: money(open.reduce((t, r) => t.add(r.payable), D(0))) };
  }

  /** Cancels any of the simple entries. */
  async cancel(kind: 'bankTransfer' | 'customerRefund' | 'openingBalance' | 'vendorNote', id: string, reason: string, u: AuthUser) {
    const model = (this.prisma as any)[kind];
    const row = await model.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Entry not found');
    if (row.status === 'CANCELLED') throw new BadRequestException('Already cancelled');
    await audit(this.prisma, u.id, kind, id, 'cancel', { reason });
    return model.update({ where: { id }, data: { status: 'CANCELLED' } });
  }
}

const range = (field: string, q: { from?: Date; to?: Date }) => (q.from || q.to ? { [field]: { gte: istStartOpt(q.from), lte: istEndOpt(q.to) } } : {});

@Controller('bank-accounts')
export class BankAccountsController {
  constructor(private readonly svc: FinanceService) {}
  @Get() @RequirePermission('accounts:view') list() { return this.svc.bankAccounts(); }
  @Post() @RequirePermission('accounts:create') create(@ZodBody(BankSchema) b: z.infer<typeof BankSchema>, @CurrentUser() u: AuthUser) { return this.svc.createBank(b, u); }
  @Patch(':id') @RequirePermission('accounts:update') update(@Param('id') id: string, @ZodBody(patchOf(BankSchema)) b: Partial<z.infer<typeof BankSchema>>, @CurrentUser() u: AuthUser) { return this.svc.updateBank(id, b, u); }
  @Get(':id/ledger') @RequirePermission('accounts:view') ledger(@Param('id') id: string, @ZodQuery(Range) q: z.infer<typeof Range>) { return this.svc.bankLedger(id, q); }
}

@Controller('bank-transfers')
export class BankTransfersController {
  constructor(private readonly svc: FinanceService, private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('accounts:view')
  list(@ZodQuery(ListQ) q: z.infer<typeof ListQ>) {
    return this.prisma.bankTransfer.findMany({ where: { ...(q.status ? { status: q.status } : {}), ...range('transferDate', q) }, orderBy: { transferDate: 'desc' }, take: 500 });
  }
  @Post() @RequirePermission('accounts:create') create(@ZodBody(TransferSchema) b: z.infer<typeof TransferSchema>, @CurrentUser() u: AuthUser) { return this.svc.createTransfer(b, u); }
  @Post(':id/cancel') @RequirePermission('accounts:delete') cancel(@Param('id') id: string, @ZodBody(Cancel) b: z.infer<typeof Cancel>, @CurrentUser() u: AuthUser) { return this.svc.cancel('bankTransfer', id, b.reason, u); }
}

@Controller('refunds')
export class RefundsController {
  constructor(private readonly svc: FinanceService, private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('accounts:view')
  async list(@ZodQuery(ListQ) q: z.infer<typeof ListQ>) {
    const rows = await this.prisma.customerRefund.findMany({
      where: { ...(q.status ? { status: q.status } : {}), ...(q.customerId ? { customerId: q.customerId } : {}), ...range('refundDate', q) }, orderBy: { refundDate: 'desc' }, take: 500,
    });
    const customers = await this.prisma.customer.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.customerId))] } }, select: { id: true, code: true, name: true } });
    return rows.map((r) => ({ ...r, customer: customers.find((c) => c.id === r.customerId) }));
  }
  @Post() @RequirePermission('accounts:create') create(@ZodBody(RefundSchema) b: z.infer<typeof RefundSchema>, @CurrentUser() u: AuthUser) { return this.svc.createRefund(b, u); }
  @Post(':id/cancel') @RequirePermission('accounts:delete') cancel(@Param('id') id: string, @ZodBody(Cancel) b: z.infer<typeof Cancel>, @CurrentUser() u: AuthUser) { return this.svc.cancel('customerRefund', id, b.reason, u); }
}

@Controller('opening-balances')
export class OpeningBalancesController {
  constructor(private readonly svc: FinanceService, private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('accounts:view')
  async list(@ZodQuery(ListQ) q: z.infer<typeof ListQ>) {
    const rows = await this.prisma.openingBalance.findMany({ where: { ...(q.party ? { party: q.party } : {}), ...(q.status ? { status: q.status } : {}) }, orderBy: { createdAt: 'desc' }, take: 2000 });
    const [customers, vendors] = await Promise.all([
      this.prisma.customer.findMany({ where: { id: { in: rows.map((r) => r.customerId!).filter(Boolean) } }, select: { id: true, code: true, name: true } }),
      this.prisma.vendor.findMany({ where: { id: { in: rows.map((r) => r.vendorId!).filter(Boolean) } }, select: { id: true, code: true, name: true } }),
    ]);
    const now = Date.now();
    return rows.map((r) => ({
      ...r, party_: r.customerId ? customers.find((c) => c.id === r.customerId) : vendors.find((v) => v.id === r.vendorId),
      agingDays: Math.floor((now - r.asOf.getTime()) / 86_400_000),
    }));
  }
  @Post() @RequirePermission('accounts:create') create(@ZodBody(OpeningSchema) b: z.infer<typeof OpeningSchema>, @CurrentUser() u: AuthUser) { return this.svc.createOpening(b, u); }
  @Post('import') @RequirePermission('accounts:import')
  import(@ZodBody(z.object({ csv: z.string().min(1).max(5_000_000) })) b: { csv: string }, @CurrentUser() u: AuthUser) { return this.svc.importOpenings(b.csv, u); }
  @Post(':id/cancel') @RequirePermission('accounts:delete') cancel(@Param('id') id: string, @ZodBody(Cancel) b: z.infer<typeof Cancel>, @CurrentUser() u: AuthUser) { return this.svc.cancel('openingBalance', id, b.reason, u); }
}

@Controller('vendor-notes')
export class VendorNotesController {
  constructor(private readonly svc: FinanceService, private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('purchase:view')
  async list(@ZodQuery(ListQ) q: z.infer<typeof ListQ>) {
    const rows = await this.prisma.vendorNote.findMany({
      where: { ...(q.status ? { status: q.status } : {}), ...(q.vendorId ? { vendorId: q.vendorId } : {}), ...range('noteDate', q) }, orderBy: { noteDate: 'desc' }, take: 500,
    });
    const vendors = await this.prisma.vendor.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.vendorId))] } }, select: { id: true, code: true, name: true } });
    return rows.map((r) => ({ ...r, vendor: vendors.find((v) => v.id === r.vendorId) }));
  }
  @Post() @RequirePermission('purchase:create') create(@ZodBody(VendorNoteSchema) b: z.infer<typeof VendorNoteSchema>, @CurrentUser() u: AuthUser) { return this.svc.createVendorNote(b, u); }
  @Post(':id/cancel') @RequirePermission('purchase:delete') cancel(@Param('id') id: string, @ZodBody(Cancel) b: z.infer<typeof Cancel>, @CurrentUser() u: AuthUser) { return this.svc.cancel('vendorNote', id, b.reason, u); }
}

@Controller('vendor-outstanding')
export class VendorOutstandingController {
  constructor(private readonly svc: FinanceService) {}
  @Get() @RequirePermission('purchase:view') list() { return this.svc.vendorOutstanding(); }
}

@Module({
  providers: [FinanceService],
  controllers: [BankAccountsController, BankTransfersController, RefundsController, OpeningBalancesController, VendorNotesController, VendorOutstandingController],
})
export class FinanceModule {}
