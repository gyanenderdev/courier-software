import { BadRequestException, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { D } from '../common/money';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { istRange } from '../reports/aggregate';
import {
  creditNoteLines, mastersXml, PartyMaster, paymentLines, purchaseLines, receiptLines, salesLines, TallySettings, Voucher, voucherBalance, vouchersXml, withDefaults,
} from './xml';

const KINDS = ['invoices', 'notes', 'receipts', 'bills', 'payments'] as const;
type Kind = (typeof KINDS)[number];
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const ExportQuery = z.object({
  companyId: z.string(),
  from: ymd,
  to: ymd,
  onlyNew: z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).default(true),
  kinds: z.union([z.array(z.enum(KINDS)), z.string().transform((s) => s.split(',').filter(Boolean) as Kind[])]).default([...KINDS]),
}).refine((q) => q.from <= q.to, { message: '"From" must be on or before "To"', path: ['from'] });

const ledgerName = z.string().trim().min(1).max(200);
const SettingsSchema = z.object({
  tallyCompany: z.string().trim().max(200).default(''),
  salesLedger: ledgerName, cgstLedger: ledgerName, sgstLedger: ledgerName, igstLedger: ledgerName, roundOffLedger: ledgerName, nonTaxableLedger: ledgerName.default('Reimbursement Charges'),
  tdsReceivableLedger: ledgerName, purchaseLedger: ledgerName, inputGstLedger: ledgerName, tdsPayableLedger: ledgerName,
  bankLedgers: z.object({ CASH: ledgerName, CHEQUE: ledgerName, NEFT: ledgerName, UPI: ledgerName, CARD: ledgerName, OTHER: ledgerName }),
  voucherTypes: z.object({ sales: ledgerName, creditNote: ledgerName, debitNote: ledgerName, receipt: ledgerName, purchase: ledgerName, payment: ledgerName }),
});
const PartiesSchema = z.object({
  customers: z.array(z.object({ id: z.string(), tallyLedger: z.string().trim().max(200).nullable() })).default([]),
  vendors: z.array(z.object({ id: z.string(), tallyLedger: z.string().trim().max(200).nullable() })).default([]),
});

const party = (p: { name: string; tallyLedger: string | null }) => p.tallyLedger?.trim() || p.name;

@Injectable()
export class TallyService {
  constructor(private readonly prisma: PrismaService) {}

  async settings(companyId: string) {
    const c = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, code: true, name: true, tallySettings: true } });
    if (!c) throw new NotFoundException('Company not found');
    return { company: { id: c.id, code: c.code, name: c.name }, settings: withDefaults(c.tallySettings), saved: Object.keys((c.tallySettings as object) ?? {}).length > 0 };
  }

  /** Everything in the period turned into vouchers, plus counts and problems to fix first. */
  async build(q: z.infer<typeof ExportQuery>) {
    const { settings: s } = await this.settings(q.companyId);
    const range = istRange(q.from, q.to);
    const fresh = q.onlyNew ? { tallyExportedAt: null } : {};
    const want = (k: Kind) => q.kinds.includes(k);
    const custSel = { select: { name: true, tallyLedger: true } } as const;
    const [invoices, notes, receipts, bills, payments] = await Promise.all([
      want('invoices') ? this.prisma.invoice.findMany({ where: { companyId: q.companyId, status: 'FINAL', invoiceDate: range, ...fresh }, orderBy: [{ invoiceDate: 'asc' }, { invoiceNo: 'asc' }], include: { customer: custSel, _count: { select: { shipments: true } } } }) : [],
      want('notes') ? this.prisma.customerNote.findMany({ where: { companyId: q.companyId, status: 'ACTIVE', noteDate: range, ...fresh }, orderBy: [{ noteDate: 'asc' }, { noteNo: 'asc' }], include: { customer: custSel, invoice: { select: { invoiceNo: true } } } }) : [],
      want('receipts') ? this.prisma.receipt.findMany({ where: { companyId: q.companyId, status: 'ACTIVE', receiptDate: range, ...fresh }, orderBy: [{ receiptDate: 'asc' }, { receiptNo: 'asc' }], include: { customer: custSel, allocations: { include: { invoice: { select: { invoiceNo: true } } } } } }) : [],
      want('bills') ? this.prisma.purchaseBill.findMany({ where: { companyId: q.companyId, status: 'ACTIVE', billDate: range, ...fresh }, orderBy: [{ billDate: 'asc' }, { billNo: 'asc' }], include: { vendor: custSel } }) : [],
      want('payments') ? this.prisma.vendorPayment.findMany({ where: { companyId: q.companyId, status: 'ACTIVE', paymentDate: range, ...fresh }, orderBy: [{ paymentDate: 'asc' }, { paymentNo: 'asc' }], include: { vendor: custSel } }) : [],
    ]);
    const t = s.voucherTypes;
    const vouchers: Voucher[] = [
      ...invoices.map((i) => ({
        remoteId: `courier-inv-${i.id}`, type: t.sales, date: i.invoiceDate, number: i.invoiceNo, party: party(i.customer),
        narration: `Courier charges, ${i._count.shipments} AWBs`, lines: salesLines(s, party(i.customer), i.invoiceNo, i),
      })),
      ...notes.map((n) => ({
        remoteId: `courier-note-${n.id}`, type: n.kind === 'CREDIT' ? t.creditNote : t.debitNote, date: n.noteDate, number: n.noteNo, party: party(n.customer),
        reference: n.invoice?.invoiceNo, narration: n.reason,
        lines: n.kind === 'CREDIT'
          ? creditNoteLines(s, party(n.customer), n.invoice?.invoiceNo ?? null, n.noteNo, n)
          : salesLines(s, party(n.customer), n.invoice?.invoiceNo ?? n.noteNo, n, n.invoice ? 'Agst Ref' : 'New Ref'),
      })),
      ...receipts.map((r) => ({
        remoteId: `courier-rcpt-${r.id}`, type: t.receipt, date: r.receiptDate, number: r.receiptNo, party: party(r.customer), reference: r.reference ?? undefined,
        narration: [r.mode, r.reference, D(r.tdsAmount).gt(0) ? `TDS ${D(r.tdsAmount).toFixed(2)}` : null, D(r.deductionAmount).gt(0) ? `Deduction ${D(r.deductionAmount).toFixed(2)}` : null, !D(r.roundOff).eq(0) ? `Round off ${D(r.roundOff).toFixed(2)}` : null, r.notes].filter(Boolean).join(' · '),
        // Deductions and round off settle the bill like TDS, so they go on the same non-bank leg.
        lines: receiptLines(s, party(r.customer), s.bankLedgers[r.mode], r.amount, D(r.tdsAmount).add(r.deductionAmount).add(r.roundOff), r.allocations.map((a) => ({ invoiceNo: a.invoice.invoiceNo, amount: a.amount }))),
      })),
      ...bills.map((b) => ({
        remoteId: `courier-bill-${b.id}`, type: t.purchase, date: b.billDate, number: b.billNo, party: party(b.vendor), reference: b.billNo,
        narration: b.notes ?? 'Freight purchase', lines: purchaseLines(s, party(b.vendor), b.billNo, b),
      })),
      ...payments.map((p) => ({
        remoteId: `courier-pay-${p.id}`, type: t.payment, date: p.paymentDate, number: p.paymentNo, party: party(p.vendor), reference: p.reference ?? undefined,
        narration: [p.mode, p.reference, D(p.tdsAmount).gt(0) ? `TDS ${D(p.tdsAmount).toFixed(2)}` : null, p.notes].filter(Boolean).join(' · '),
        lines: paymentLines(s, party(p.vendor), s.bankLedgers[p.mode], p.amount, p.tdsAmount),
      })),
    ];
    const issues = vouchers.filter((v) => !voucherBalance(v).eq(0)).map((v) => `${v.number} does not balance (${voucherBalance(v).toFixed(2)})`);
    if (!s.tallyCompany) issues.push('Tally company name is not set: Tally will import into the company that is open.');
    const total = (list: { total?: unknown; amount?: unknown }[], k: 'total' | 'amount') => list.reduce((x, r) => x.add(D((r as any)[k])), D(0)).toFixed(2);
    const counts = {
      invoices: { count: invoices.length, amount: total(invoices, 'total') },
      notes: { count: notes.length, amount: total(notes, 'total') },
      receipts: { count: receipts.length, amount: total(receipts, 'amount') },
      bills: { count: bills.length, amount: total(bills, 'total') },
      payments: { count: payments.length, amount: total(payments, 'amount') },
    };
    const ids = { invoices: invoices.map((x) => x.id), notes: notes.map((x) => x.id), receipts: receipts.map((x) => x.id), bills: bills.map((x) => x.id), payments: payments.map((x) => x.id) };
    return { settings: s, vouchers, counts, issues, ids };
  }

  async preview(q: z.infer<typeof ExportQuery>) {
    const b = await this.build(q);
    return {
      counts: b.counts,
      issues: b.issues,
      vouchers: b.vouchers.slice(0, 200).map((v) => ({ type: v.type, date: v.date, number: v.number, party: v.party, lines: v.lines.filter((l) => !l.amount.eq(0)).map((l) => ({ ledger: l.ledger, debit: l.amount.gt(0) ? l.amount.toFixed(2) : '', credit: l.amount.lt(0) ? l.amount.neg().toFixed(2) : '' })) })),
      more: Math.max(0, b.vouchers.length - 200),
    };
  }

  async export(q: z.infer<typeof ExportQuery>, user: AuthUser) {
    const b = await this.build(q);
    if (!b.vouchers.length) throw new BadRequestException('Nothing to export for this period.');
    const broken = b.issues.filter((i) => i.includes('does not balance'));
    if (broken.length) throw new BadRequestException(`Fix these first: ${broken.join('; ')}`);
    const xml = vouchersXml(b.settings.tallyCompany, b.vouchers);
    const now = new Date();
    const rec = await this.prisma.$transaction(async (tx) => {
      const mark = { data: { tallyExportedAt: now } };
      await tx.invoice.updateMany({ where: { id: { in: b.ids.invoices } }, ...mark });
      await tx.customerNote.updateMany({ where: { id: { in: b.ids.notes } }, ...mark });
      await tx.receipt.updateMany({ where: { id: { in: b.ids.receipts } }, ...mark });
      await tx.purchaseBill.updateMany({ where: { id: { in: b.ids.bills } }, ...mark });
      await tx.vendorPayment.updateMany({ where: { id: { in: b.ids.payments } }, ...mark });
      return tx.tallyExport.create({
        data: { companyId: q.companyId, fromDate: istRange(q.from, q.to).gte, toDate: istRange(q.from, q.to).lte, onlyNew: q.onlyNew, counts: b.counts, xml, createdById: user.id },
        select: { id: true, counts: true, createdAt: true },
      });
    });
    await audit(this.prisma, user.id, 'tally_export', rec.id, 'create', { companyId: q.companyId, from: q.from, to: q.to, onlyNew: q.onlyNew, vouchers: b.vouchers.length });
    return { ...rec, vouchers: b.vouchers.length, warnings: b.issues };
  }

  async masters(companyId: string) {
    const { settings } = await this.settings(companyId);
    const [customers, vendors] = await Promise.all([
      this.prisma.customer.findMany({ where: { OR: [{ billingCompanyId: companyId }, { invoices: { some: { companyId } } }, { receipts: { some: { companyId } } }] }, orderBy: { code: 'asc' } }),
      this.prisma.vendor.findMany({ where: { OR: [{ bills: { some: { companyId } } }, { payments: { some: { companyId } } }] }, orderBy: { code: 'asc' } }),
    ]);
    const parties: PartyMaster[] = [
      ...customers.map((c) => ({ name: party(c), group: 'Sundry Debtors' as const, gstin: c.gstin, state: c.state, address: [c.address, c.city].filter(Boolean).join(', '), pincode: c.pincode })),
      ...vendors.map((v) => ({ name: party(v), group: 'Sundry Creditors' as const })),
    ];
    return mastersXml(settings.tallyCompany, parties);
  }
}

const sendXml = (res: Response, name: string, xml: string) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^A-Za-z0-9_.-]/g, '_')}"`);
  res.send(xml);
};

@Controller('tally')
export class TallyController {
  constructor(
    private readonly svc: TallyService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('settings/:companyId') @RequirePermission('accounts:view')
  settings(@Param('companyId') companyId: string) {
    return this.svc.settings(companyId);
  }

  @Put('settings/:companyId') @RequirePermission('accounts:update')
  async saveSettings(@Param('companyId') companyId: string, @ZodBody(SettingsSchema) b: z.infer<typeof SettingsSchema>, @CurrentUser() u: AuthUser) {
    await this.svc.settings(companyId);
    await this.prisma.company.update({ where: { id: companyId }, data: { tallySettings: b as TallySettings } });
    await audit(this.prisma, u.id, 'company', companyId, 'tally_settings', b);
    return this.svc.settings(companyId);
  }

  /** Customer and vendor party ledger names (blank = their own name). */
  @Get('parties') @RequirePermission('accounts:view')
  async parties() {
    const [customers, vendors] = await Promise.all([
      this.prisma.customer.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, gstin: true, tallyLedger: true } }),
      this.prisma.vendor.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, tallyLedger: true } }),
    ]);
    return { customers, vendors };
  }

  @Patch('parties') @RequirePermission('accounts:update')
  async saveParties(@ZodBody(PartiesSchema) b: z.infer<typeof PartiesSchema>, @CurrentUser() u: AuthUser) {
    await this.prisma.$transaction([
      ...b.customers.map((c) => this.prisma.customer.update({ where: { id: c.id }, data: { tallyLedger: c.tallyLedger || null } })),
      ...b.vendors.map((v) => this.prisma.vendor.update({ where: { id: v.id }, data: { tallyLedger: v.tallyLedger || null } })),
    ]);
    await audit(this.prisma, u.id, 'tally', 'parties', 'update', { customers: b.customers.length, vendors: b.vendors.length });
    return this.parties();
  }

  @Get('preview') @RequirePermission('accounts:export')
  preview(@ZodQuery(ExportQuery) q: z.infer<typeof ExportQuery>) {
    return this.svc.preview(q);
  }

  @Post('exports') @RequirePermission('accounts:export')
  create(@ZodBody(ExportQuery) b: z.infer<typeof ExportQuery>, @CurrentUser() u: AuthUser) {
    return this.svc.export(b, u);
  }

  @Get('exports') @RequirePermission('accounts:export')
  async list() {
    const rows = await this.prisma.tallyExport.findMany({ orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, companyId: true, fromDate: true, toDate: true, onlyNew: true, counts: true, createdById: true, createdAt: true } });
    const [companies, users] = await Promise.all([
      this.prisma.company.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.companyId))] } }, select: { id: true, code: true } }),
      this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.createdById).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    ]);
    const cn = new Map(companies.map((c) => [c.id, c.code]));
    const un = new Map(users.map((x) => [x.id, x.name]));
    return rows.map((r) => ({ ...r, company: cn.get(r.companyId) ?? '', by: r.createdById ? un.get(r.createdById) ?? '' : '' }));
  }

  @Get('exports/:id/download') @RequirePermission('accounts:export')
  async download(@Param('id') id: string, @Res() res: Response) {
    const r = await this.prisma.tallyExport.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Export not found');
    const day = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    sendXml(res, `tally-vouchers-${day(r.fromDate)}-to-${day(r.toDate)}.xml`, r.xml);
  }

  @Get('masters/:companyId') @RequirePermission('accounts:export')
  async masters(@Param('companyId') companyId: string, @Res() res: Response) {
    sendXml(res, 'tally-party-ledgers.xml', await this.svc.masters(companyId));
  }
}

@Module({ providers: [TallyService], controllers: [TallyController] })
export class TallyModule {}
