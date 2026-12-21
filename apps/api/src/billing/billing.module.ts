import { istEndOpt, istStartOpt } from '../common/dates';
import { BadRequestException, Controller, Get, Injectable, Logger, Module, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { csvCell } from '../common/csv';
import { ZodBody, ZodQuery } from '../common/zod';
import { InvoicesModule, InvoicesService } from '../invoices/invoices.module';
import { PrismaService } from '../prisma/prisma.service';
import { BillingSettings, BillingSettingsSchema, billingSettings, lastClosedPeriod, todayIst } from './billing';
import { settingOn } from '../common/db';
import { swOn } from '../notifications/switch-map';
import { customerSection } from '../masters/party-settings';

/**
 * Billing cycle for auto invoice: the billing setting, else (for the customer
 * switch "Create auto invoice") the billing schedule or invoice cycle of the customer form.
 */
export function autoCycle(settings: unknown): BillingSettings['invoiceCycle'] {
  const cfg = billingSettings(settings);
  if (cfg.invoiceCycle !== 'NONE') return cfg.invoiceCycle;
  const map: Record<string, BillingSettings['invoiceCycle']> = { WEEKLY: 'WEEKLY', FORTNIGHT: 'FORTNIGHTLY', FORTNIGHTLY: 'FORTNIGHTLY', MONTHLY: 'MONTHLY' };
  const c = customerSection(settings, 'schedules').billing?.cycle ?? customerSection(settings, 'options').invoiceCycle;
  return (c && map[c]) || 'NONE';
}

type AutoResult = { customer: string; period?: string; invoiceNo?: string; skipped?: string; error?: string };

/** Raises invoices on their own for customers set to auto invoice, once per closed period. */
@Injectable()
export class AutoInvoiceService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AutoInvoice');
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
  ) {}

  onModuleInit() {
    if (process.env.AUTO_INVOICE_WORKER === 'false') return;
    const every = Number(process.env.AUTO_INVOICE_INTERVAL_MS ?? 3_600_000);
    this.timer = setInterval(() => void this.run().catch((e) => this.log.error((e as Error).message)), every);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async run(today = todayIst(), by?: AuthUser): Promise<AutoResult[]> {
    if (this.busy) return [];
    this.busy = true;
    try {
      const customers = (
        await this.prisma.customer.findMany({
          where: { active: true },
          select: { id: true, code: true, settings: true, billingCompanyId: true },
          orderBy: { code: 'asc' },
        })
      ).filter((c) => settingOn(c.settings, ['billing', 'autoInvoice']) || swOn(c.settings, 'create_auto_invoice'));
      const out: AutoResult[] = [];
      for (const c of customers) {
        const cfg = billingSettings(c.settings);
        const period = lastClosedPeriod(autoCycle(c.settings), today);
        if (!period) continue;
        const label = `${period.from} to ${period.to}`;
        const done = (c.settings as { billing?: { lastAutoPeriod?: string } } | null)?.billing?.lastAutoPeriod;
        if (done === period.to) continue;
        try {
          const seriesId = cfg.seriesId ?? (await this.prisma.invoiceSeries.findFirst({ where: { companyId: c.billingCompanyId ?? '-', active: true }, orderBy: { prefix: 'asc' } }))?.id;
          if (!seriesId) throw new Error('No active invoice series for the billing company');
          const user = by ?? ({ id: undefined, name: 'Auto invoice', permissions: ['*'], hubIds: [], customerId: null } as unknown as AuthUser);
          const inv = await this.invoices.create({ customerId: c.id, from: new Date(period.from), to: new Date(period.to), seriesId, invoiceDate: new Date(`${today}T00:00:00Z`) }, user);
          out.push({ customer: c.code, period: label, invoiceNo: inv.invoiceNo });
        } catch (e) {
          const msg = String((e as any)?.response?.message ?? (e as Error).message);
          if (/No unbilled shipments/.test(msg)) out.push({ customer: c.code, period: label, skipped: 'Nothing to bill' });
          else {
            out.push({ customer: c.code, period: label, error: msg });
            this.log.warn(`${c.code} ${label}: ${msg}`);
            continue; // try again next run
          }
        }
        const fresh = await this.prisma.customer.findUniqueOrThrow({ where: { id: c.id }, select: { settings: true } });
        const s = (fresh.settings as Record<string, any> | null) ?? {};
        await this.prisma.customer.update({ where: { id: c.id }, data: { settings: { ...s, billing: { ...(s.billing ?? {}), lastAutoPeriod: period.to } } } });
      }
      return out;
    } finally {
      this.busy = false;
    }
  }
}

const RECORD_ACTIONS = ['cancel', 'delete', 'remove_awb', 'remove_bag'];
const ENTITY_LABEL: Record<string, string> = {
  shipment: 'AWB', invoice: 'Invoice', receipt: 'Receipt', note: 'Credit/Debit note', pickup: 'Pickup', purchase_bill: 'Purchase bill',
  vendor_payment: 'Vendor payment', bag: 'Bag', manifest: 'Manifest',
};
const DeletedQuery = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), entity: z.string().optional() });

@Controller()
export class BillingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auto: AutoInvoiceService,
  ) {}

  @Get('customers/:id/billing-settings')
  @RequirePermission('customers:view')
  async settings(@Param('id') id: string) {
    const c = await this.prisma.customer.findUnique({ where: { id }, select: { settings: true, creditLimit: true, billingCompanyId: true } });
    if (!c) throw new NotFoundException('Customer not found');
    const series = await this.prisma.invoiceSeries.findMany({ where: { companyId: c.billingCompanyId ?? '-', active: true }, select: { id: true, prefix: true }, orderBy: { prefix: 'asc' } });
    const last = (c.settings as { billing?: { lastAutoPeriod?: string } } | null)?.billing?.lastAutoPeriod ?? null;
    return { ...billingSettings(c.settings), creditLimit: c.creditLimit, series, lastAutoPeriod: last };
  }

  @Put('customers/:id/billing-settings')
  @RequirePermission('customers:update')
  async save(@Param('id') id: string, @ZodBody(BillingSettingsSchema) b: z.infer<typeof BillingSettingsSchema>, @CurrentUser() u: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { id }, select: { settings: true, billingCompanyId: true } });
    if (!c) throw new NotFoundException('Customer not found');
    if (b.autoInvoice && b.invoiceCycle === 'NONE') throw new BadRequestException('Pick an invoice cycle for auto invoice');
    if (b.seriesId) {
      const s = await this.prisma.invoiceSeries.findUnique({ where: { id: b.seriesId } });
      if (!s || s.companyId !== c.billingCompanyId) throw new BadRequestException("Invoice series doesn't belong to the customer's billing company");
    }
    const old = (c.settings as Record<string, any> | null) ?? {};
    await this.prisma.customer.update({ where: { id }, data: { settings: { ...old, billing: { ...(old.billing ?? {}), ...b } } } });
    await audit(this.prisma, u.id, 'customer', id, 'billing_settings', b);
    return this.settings(id);
  }

  /** Runs auto invoicing now (normally hourly). */
  @Post('invoices/auto-run')
  @RequirePermission('invoice:create')
  async autoRun(@ZodBody(z.object({ today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })) b: { today?: string }, @CurrentUser() u: AuthUser) {
    return { results: await this.auto.run(b.today, u) };
  }

  private async deleted(q: z.infer<typeof DeletedQuery>) {
    const logs = await this.prisma.auditLog.findMany({
      where: {
        action: { in: RECORD_ACTIONS },
        entity: q.entity || undefined,
        createdAt: { gte: istStartOpt(q.from), lte: istEndOpt(q.to) },
      },
      orderBy: { createdAt: 'desc' },
      take: 2000,
    });
    const ids = (entity: string) => logs.filter((l) => l.entity === entity).map((l) => l.entityId);
    const [users, ships, invs, recs, notes, picks, bills, pays, bags, mans] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: logs.map((l) => l.userId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
      this.prisma.shipment.findMany({ where: { id: { in: ids('shipment') } }, select: { id: true, awbNo: true, customer: { select: { code: true } } } }),
      this.prisma.invoice.findMany({ where: { id: { in: ids('invoice') } }, select: { id: true, invoiceNo: true, customer: { select: { code: true } } } }),
      this.prisma.receipt.findMany({ where: { id: { in: ids('receipt') } }, select: { id: true, receiptNo: true, customer: { select: { code: true } } } }),
      this.prisma.customerNote.findMany({ where: { id: { in: ids('note') } }, select: { id: true, noteNo: true, customer: { select: { code: true } } } }),
      this.prisma.pickupRequest.findMany({ where: { id: { in: ids('pickup') } }, select: { id: true, pickupNo: true, customer: { select: { code: true } } } }),
      this.prisma.purchaseBill.findMany({ where: { id: { in: ids('purchase_bill') } }, select: { id: true, billNo: true } }),
      this.prisma.vendorPayment.findMany({ where: { id: { in: ids('vendor_payment') } }, select: { id: true, paymentNo: true } }),
      this.prisma.bag.findMany({ where: { id: { in: ids('bag') } }, select: { id: true, bagNo: true } }),
      this.prisma.manifest.findMany({ where: { id: { in: ids('manifest') } }, select: { id: true, manifestNo: true } }),
    ]);
    const names = new Map(users.map((x) => [x.id, x.name]));
    const ref = new Map<string, { no: string; customer?: string }>();
    ships.forEach((x) => ref.set(x.id, { no: x.awbNo, customer: x.customer.code }));
    invs.forEach((x) => ref.set(x.id, { no: x.invoiceNo, customer: x.customer.code }));
    recs.forEach((x) => ref.set(x.id, { no: x.receiptNo, customer: x.customer.code }));
    notes.forEach((x) => ref.set(x.id, { no: x.noteNo, customer: x.customer.code }));
    picks.forEach((x) => ref.set(x.id, { no: x.pickupNo, customer: x.customer.code }));
    bills.forEach((x) => ref.set(x.id, { no: x.billNo }));
    pays.forEach((x) => ref.set(x.id, { no: x.paymentNo }));
    bags.forEach((x) => ref.set(x.id, { no: x.bagNo }));
    mans.forEach((x) => ref.set(x.id, { no: x.manifestNo }));
    return logs.map((l) => {
      const d = (l.data as Record<string, unknown> | null) ?? {};
      const what = l.action === 'remove_awb' ? `AWB ${d.awbNo ?? ''} taken out` : l.action === 'remove_bag' ? `Bag ${d.bagNo ?? ''} taken out` : l.action === 'delete' ? 'Deleted' : 'Cancelled';
      return {
        at: l.createdAt,
        type: ENTITY_LABEL[l.entity] ?? l.entity,
        entity: l.entity,
        entityId: l.entityId,
        number: ref.get(l.entityId)?.no ?? '',
        customer: ref.get(l.entityId)?.customer ?? '',
        action: what,
        reason: typeof d.reason === 'string' ? d.reason : '',
        by: l.userId ? names.get(l.userId) ?? '' : 'System',
      };
    });
  }

  /** Cancelled / deleted / taken-out records with who did it and why. */
  @Get('reports/deleted-records')
  @RequirePermission('reports:view')
  async deletedRecords(@ZodQuery(DeletedQuery) q: z.infer<typeof DeletedQuery>) {
    return { rows: await this.deleted(q) };
  }

  @Get('reports/deleted-records.csv')
  @RequirePermission('reports:export')
  async deletedCsv(@ZodQuery(DeletedQuery) q: z.infer<typeof DeletedQuery>, @Res() res: Response) {
    const rows = await this.deleted(q);
    const head = ['Date & time (IST)', 'Type', 'Number', 'Customer', 'What', 'Reason', 'By'];
    const lines = rows.map((r) => [r.at.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), r.type, r.number, r.customer, r.action, r.reason, r.by].map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="deleted-records.csv"');
    res.send('\uFEFF' + [head.map(csvCell).join(','), ...lines].join('\r\n'));
  }
}

@Module({ imports: [InvoicesModule], providers: [AutoInvoiceService], controllers: [BillingController], exports: [AutoInvoiceService] })
export class BillingModule {}
