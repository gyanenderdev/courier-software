import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Put, Res } from '@nestjs/common';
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
import { istDay, istRange } from '../reports/aggregate';
import { moveWallet } from './ledger';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const StatementQuery = z.object({ from: Day.optional(), to: Day.optional() });
const ListQuery = z.object({ q: z.string().trim().max(60).optional(), all: z.enum(['true', 'false']).optional() });
const SettingsInput = z.object({ walletEnabled: z.boolean(), walletLowAlert: z.coerce.number().min(0).max(1e9).default(0) });
const RechargeInput = z.object({
  amount: z.coerce.number().positive().max(1e9),
  mode: z.enum(['CASH', 'CHEQUE', 'NEFT', 'UPI', 'CARD', 'OTHER']),
  reference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(300).optional(),
  receiptDate: z.coerce.date().optional(),
});
const AdjustInput = z.object({ amount: z.coerce.number().refine((v) => v !== 0, 'Amount can not be 0').refine((v) => Math.abs(v) <= 1e9), remarks: z.string().trim().min(3).max(300) });

const TYPE_LABEL: Record<string, string> = { RECHARGE: 'Recharge', DEBIT: 'Booking', REFUND: 'Refund', ADJUST: 'Adjustment' };

/**
 * Prepaid wallet. A recharge is also a receipt in accounts (so the ledger and
 * Tally see the money); bookings take from the balance and cancellations put
 * it back (see ./ledger).
 */
@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  private async customer(id: string) {
    const c = await this.prisma.customer.findFirst({
      where: { OR: [{ id }, { code: id.toUpperCase() }] },
      select: { id: true, code: true, name: true, walletEnabled: true, walletBalance: true, walletLowAlert: true, billingCompanyId: true },
    });
    if (!c) throw new NotFoundException('Customer not found');
    return c;
  }

  async list(q: z.infer<typeof ListQuery>) {
    const where: Prisma.CustomerWhereInput = {
      ...(q.all === 'true' ? {} : { OR: [{ walletEnabled: true }, { walletTxns: { some: {} } }] }),
      ...(q.q ? { AND: [{ OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { name: { contains: q.q, mode: 'insensitive' } }] }] } : {}),
    };
    const rows = await this.prisma.customer.findMany({
      where, orderBy: { code: 'asc' }, take: 300,
      select: { id: true, code: true, name: true, walletEnabled: true, walletBalance: true, walletLowAlert: true, walletTxns: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true, type: true, amount: true } } },
    });
    const list = rows.map(({ walletTxns, ...c }) => ({ ...c, low: D(c.walletLowAlert).gt(0) && D(c.walletBalance).lt(c.walletLowAlert), last: walletTxns[0] ?? null }));
    return {
      rows: list,
      totals: { balance: money(list.reduce((s, c) => s.add(c.walletBalance), D(0))), enabled: list.filter((c) => c.walletEnabled).length, low: list.filter((c) => c.low).length },
    };
  }

  /** Balance at the start of `from`, entries in the range, and the closing balance. */
  async statement(customerId: string, q: z.infer<typeof StatementQuery>) {
    const c = await this.customer(customerId);
    const to = q.to ?? istDay(new Date());
    const from = q.from ?? istDay(new Date(Date.now() - 30 * 86_400_000));
    const range = istRange(from, to);
    const [before, entries] = await Promise.all([
      this.prisma.walletTxn.findFirst({ where: { customerId: c.id, createdAt: { lt: range.gte } }, orderBy: [{ createdAt: 'desc' }, { txnNo: 'desc' }], select: { balanceAfter: true } }),
      this.prisma.walletTxn.findMany({ where: { customerId: c.id, createdAt: range }, orderBy: [{ createdAt: 'asc' }, { txnNo: 'asc' }] }),
    ]);
    const added = entries.filter((e) => D(e.amount).gt(0)).reduce((s, e) => s.add(e.amount), D(0));
    const spent = entries.filter((e) => D(e.amount).lt(0)).reduce((s, e) => s.add(e.amount), D(0)).neg();
    const opening = D(before?.balanceAfter ?? 0);
    return {
      customer: { id: c.id, code: c.code, name: c.name },
      walletEnabled: c.walletEnabled,
      balance: c.walletBalance,
      lowAlert: c.walletLowAlert,
      low: D(c.walletLowAlert).gt(0) && D(c.walletBalance).lt(c.walletLowAlert),
      from, to,
      opening: money(opening),
      added: money(added),
      spent: money(spent),
      closing: entries.length ? entries[entries.length - 1].balanceAfter : money(opening),
      entries: entries.map((e) => ({ id: e.id, txnNo: e.txnNo, type: e.type, label: TYPE_LABEL[e.type], amount: e.amount, balanceAfter: e.balanceAfter, awbNo: e.awbNo, remarks: e.remarks, receiptId: e.receiptId, createdAt: e.createdAt })),
    };
  }

  async settings(customerId: string, b: z.infer<typeof SettingsInput>, user: AuthUser) {
    const c = await this.customer(customerId);
    await this.prisma.customer.update({ where: { id: c.id }, data: { walletEnabled: b.walletEnabled, walletLowAlert: money(b.walletLowAlert) } });
    await audit(this.prisma, user.id, 'customer', c.id, 'wallet_settings', b);
    return this.statement(c.id, {});
  }

  async recharge(customerId: string, b: z.infer<typeof RechargeInput>, user: AuthUser) {
    const c = await this.customer(customerId);
    if (!c.walletEnabled) throw new BadRequestException(`Switch on the wallet for ${c.code} first`);
    const company = c.billingCompanyId ? await this.prisma.company.findUnique({ where: { id: c.billingCompanyId } }) : null;
    if (!company) throw new BadRequestException('Set a billing company on the customer first');
    const txn = await this.prisma.$transaction(async (tx) => {
      const receiptNo = await nextNumber(tx, `RC/${company.code}/`, 5);
      const receipt = await tx.receipt.create({
        data: {
          receiptNo, receiptDate: b.receiptDate ?? new Date(), companyId: company.id, customerId: c.id, amount: money(b.amount), tdsAmount: 0,
          mode: b.mode, reference: b.reference, notes: ['Wallet recharge', b.notes].filter(Boolean).join(': '), createdById: user.id,
        },
      });
      const t = await moveWallet(tx, { customerId: c.id, type: 'RECHARGE', amount: money(b.amount), receiptId: receipt.id, remarks: `${b.mode}${b.reference ? ` ${b.reference}` : ''} · ${receiptNo}`, userId: user.id });
      return { ...t!, receiptNo };
    });
    await audit(this.prisma, user.id, 'customer', c.id, 'wallet_recharge', { amount: b.amount, receiptNo: txn.receiptNo });
    return txn;
  }

  async adjust(customerId: string, b: z.infer<typeof AdjustInput>, user: AuthUser) {
    const c = await this.customer(customerId);
    const t = await this.prisma.$transaction((tx) => moveWallet(tx, { customerId: c.id, type: 'ADJUST', amount: money(b.amount), remarks: b.remarks, userId: user.id, allowNegative: true }));
    await audit(this.prisma, user.id, 'customer', c.id, 'wallet_adjust', b);
    return t;
  }

  csv(res: Response, st: Awaited<ReturnType<WalletService['statement']>>) {
    const line = (cells: unknown[]) => cells.map(csvCell).join(',');
    const rows = [
      line(['Date', 'Time', 'Txn no', 'Type', 'AWB', 'Remarks', 'Credit', 'Debit', 'Balance']),
      line([st.from, '', '', 'Opening balance', '', '', '', '', st.opening.toFixed(2)]),
      ...st.entries.map((e) => {
        const a = D(e.amount);
        return line([istDay(e.createdAt), new Date(e.createdAt.getTime() + 330 * 60_000).toISOString().slice(11, 16), e.txnNo, e.label, e.awbNo ?? '', e.remarks ?? '', a.gt(0) ? a.toFixed(2) : '', a.lt(0) ? a.neg().toFixed(2) : '', D(e.balanceAfter).toFixed(2)]);
      }),
      line([st.to, '', '', 'Closing balance', '', '', st.added.toFixed(2), st.spent.toFixed(2), D(st.closing).toFixed(2)]),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="wallet-${st.customer.code}-${st.from}-to-${st.to}.csv"`);
    res.send('\uFEFF' + rows.join('\r\n'));
  }
}

@Controller('wallets')
export class WalletController {
  constructor(private readonly svc: WalletService) {}

  @Get() @RequirePermission('accounts:view')
  list(@ZodQuery(ListQuery) q: z.infer<typeof ListQuery>) {
    return this.svc.list(q);
  }

  @Get(':customerId') @RequirePermission('accounts:view')
  statement(@Param('customerId') id: string, @ZodQuery(StatementQuery) q: z.infer<typeof StatementQuery>) {
    return this.svc.statement(id, q);
  }

  @Get(':customerId/statement.csv') @RequirePermission('accounts:export')
  async csv(@Param('customerId') id: string, @ZodQuery(StatementQuery) q: z.infer<typeof StatementQuery>, @Res() res: Response) {
    this.svc.csv(res, await this.svc.statement(id, q));
  }

  @Put(':customerId/settings') @RequirePermission('accounts:update')
  settings(@Param('customerId') id: string, @ZodBody(SettingsInput) b: z.infer<typeof SettingsInput>, @CurrentUser() u: AuthUser) {
    return this.svc.settings(id, b, u);
  }

  @Post(':customerId/recharge') @RequirePermission('accounts:create')
  recharge(@Param('customerId') id: string, @ZodBody(RechargeInput) b: z.infer<typeof RechargeInput>, @CurrentUser() u: AuthUser) {
    return this.svc.recharge(id, b, u);
  }

  @Post(':customerId/adjust') @RequirePermission('accounts:update')
  adjust(@Param('customerId') id: string, @ZodBody(AdjustInput) b: z.infer<typeof AdjustInput>, @CurrentUser() u: AuthUser) {
    return this.svc.adjust(id, b, u);
  }
}

/** The customer's own wallet on the portal. */
@Controller('portal/wallet')
export class PortalWalletController {
  constructor(private readonly svc: WalletService) {}

  private own(u: AuthUser) {
    if (!u.customerId) throw new ForbiddenException('Customer portal login required');
    return u.customerId;
  }

  @Get() @RequirePermission('portal:use')
  statement(@ZodQuery(StatementQuery) q: z.infer<typeof StatementQuery>, @CurrentUser() u: AuthUser) {
    return this.svc.statement(this.own(u), q);
  }

  @Get('statement.csv') @RequirePermission('portal:use')
  async csv(@ZodQuery(StatementQuery) q: z.infer<typeof StatementQuery>, @CurrentUser() u: AuthUser, @Res() res: Response) {
    this.svc.csv(res, await this.svc.statement(this.own(u), q));
  }
}

@Module({ providers: [WalletService], controllers: [WalletController, PortalWalletController], exports: [WalletService] })
export class WalletModule {}
