import { costOf } from '../accounts/vendor-cost.module';
import { BadRequestException, Controller, Get, Injectable, Module, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AccountsModule, AccountsService } from '../accounts/accounts.module';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { csvCell } from '../common/csv';
import { D, money } from '../common/money';
import { ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ShipmentsModule } from '../shipments/shipments.module';
import { ShipmentsService } from '../shipments/shipments.service';
import { ageDays, istDay, istMonth, istRange, misRows } from './aggregate';
import { DashboardController, DashboardService } from './dashboard';

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const todayIst = () => istDay(new Date());
const monthStartIst = () => todayIst().slice(0, 8) + '01';

const Range = z
  .object({ from: ymd.default(monthStartIst), to: ymd.default(todayIst) })
  .refine((r) => r.from <= r.to, { message: '"From" must be on or before "To"', path: ['from'] })
  .refine((r) => Date.parse(r.to) - Date.parse(r.from) <= 400 * 86_400_000, { message: 'Pick at most about 13 months at a time', path: ['to'] });

const GROUPS = ['day', 'month', 'customer', 'service', 'vendor', 'destination', 'hub', 'status'] as const;
const MisQuery = z.intersection(
  Range,
  z.object({
    groupBy: z.enum(GROUPS).default('day'),
    customerId: z.string().optional(),
    serviceId: z.string().optional(),
    hubId: z.string().optional(),
    invoiced: z.enum(['true', 'false']).optional(),
  }),
);
const RegisterQuery = z.intersection(
  Range,
  z.object({ customerId: z.string().optional(), serviceId: z.string().optional(), hubId: z.string().optional(), status: z.string().optional() }),
);
const SalesQuery = z.intersection(Range, z.object({ customerId: z.string().optional() }));
const PendingQuery = z.object({ hubId: z.string().optional(), minDays: z.coerce.number().int().min(0).max(365).default(0) });

/** Statuses still with us: not delivered, returned or cancelled. */
const OPEN_STATUSES = ['BOOKED', 'PICKED_UP', 'IN_SCANNED', 'BAGGED', 'MANIFESTED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD'] as const;
const REGISTER_PREVIEW = 500;
const REGISTER_CSV_MAX = 50_000;

const canSeeCost = (u: AuthUser) => hasPermission(u.permissions, 'reports:profitability');

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shipments: ShipmentsService,
    private readonly accounts: AccountsService,
  ) {}

  private shipmentWhere(u: AuthUser, q: { from: string; to: string; customerId?: string; serviceId?: string; hubId?: string }): Prisma.ShipmentWhereInput {
    return {
      AND: [
        this.shipments.hubScope(u),
        { bookingDate: istRange(q.from, q.to), customerId: q.customerId, serviceId: q.serviceId, hubId: q.hubId },
      ],
    };
  }

  /** Bookings, weight, sale and (with permission) cost and profit, grouped one way. */
  async mis(q: z.infer<typeof MisQuery>, u: AuthUser) {
    const where: Prisma.ShipmentWhereInput = {
      AND: [
        this.shipmentWhere(u, q),
        q.groupBy === 'status' ? {} : { status: { not: 'CANCELLED' } },
        q.invoiced ? { invoiceId: q.invoiced === 'true' ? { not: null } : null } : {},
      ],
    };
    const list = await this.prisma.shipment.findMany({
      where,
      select: {
        bookingDate: true, status: true, destCountry: true, pieces: true, actualWeight: true, chargeableWeight: true, taxableAmount: true, purchaseAmount: true, vendorCost: true,
        customer: { select: { id: true, code: true, name: true } },
        service: { select: { id: true, code: true, name: true, vendor: { select: { id: true, code: true, name: true } } } },
        hub: { select: { id: true, code: true, name: true } },
      },
    });
    const keyOf = (s: (typeof list)[number]): [string, string] => {
      switch (q.groupBy) {
        case 'day': { const d = istDay(s.bookingDate); return [d, d]; }
        case 'month': { const m = istMonth(s.bookingDate); return [m, m]; }
        case 'customer': return [s.customer.id, `${s.customer.code} · ${s.customer.name}`];
        case 'service': return [s.service.id, `${s.service.code} · ${s.service.name}`];
        case 'vendor': return [s.service.vendor.id, `${s.service.vendor.code} · ${s.service.vendor.name}`];
        case 'destination': return [s.destCountry, s.destCountry];
        case 'hub': return s.hub ? [s.hub.id, `${s.hub.code} · ${s.hub.name}`] : ['-', 'No hub'];
        case 'status': return [s.status, s.status];
      }
    };
    const { rows, total } = misRows(
      list.map((s) => {
        const [key, label] = keyOf(s);
        return { key, label, pieces: s.pieces, actualWeight: s.actualWeight, chargeableWeight: s.chargeableWeight, sale: s.taxableAmount, purchase: costOf(s) };
      }),
      q.groupBy === 'day' || q.groupBy === 'month',
    );
    const cost = canSeeCost(u);
    const strip = <T extends { purchase: unknown; profit: unknown; marginPct: unknown; noCost: unknown }>(r: T) => {
      if (cost) return r;
      const { purchase, profit, marginPct, noCost, ...rest } = r;
      return rest;
    };
    return { from: q.from, to: q.to, groupBy: q.groupBy, showCost: cost, rows: rows.map(strip), total: strip(total) };
  }

  /** One line per AWB for the period: the booking register. */
  async awbRegister(q: z.infer<typeof RegisterQuery>, u: AuthUser, take: number) {
    const where: Prisma.ShipmentWhereInput = { AND: [this.shipmentWhere(u, q), q.status ? { status: { in: q.status.split(',') as any } } : {}] };
    const cost = canSeeCost(u);
    const [total, list] = await Promise.all([
      this.prisma.shipment.count({ where }),
      this.prisma.shipment.findMany({
        where,
        orderBy: [{ bookingDate: 'asc' }, { awbNo: 'asc' }],
        take,
        select: {
          id: true, awbNo: true, bookingDate: true, status: true, referenceNo: true, consignee: true, destCountry: true, destCity: true, pieces: true,
          actualWeight: true, chargeableWeight: true, freight: true, fuelSurcharge: true, otherCharges: true, discount: true, nonTaxableAmount: true, taxableAmount: true, purchaseAmount: cost, vendorCost: cost,
          forwardingNo: true, paymentMode: true, deliveredAt: true,
          customer: { select: { code: true, name: true } },
          service: { select: { code: true, name: true, vendor: cost ? { select: { code: true } } : false } },
          hub: { select: { code: true } },
          invoice: { select: { invoiceNo: true } },
        },
      }),
    ]);
    const rows = list.map(({ consignee, ...s }) => ({ ...s, consigneeName: (consignee as { name?: string } | null)?.name ?? '' }));
    return { from: q.from, to: q.to, total, truncated: total > rows.length, showCost: cost, rows };
  }

  /** Invoices and credit/debit notes for GST and sales review. */
  async sales(q: z.infer<typeof SalesQuery>) {
    const range = istRange(q.from, q.to);
    const [invoices, notes] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { status: 'FINAL', invoiceDate: range, customerId: q.customerId },
        orderBy: [{ invoiceDate: 'asc' }, { invoiceNo: 'asc' }],
        select: {
          id: true, invoiceNo: true, invoiceDate: true, taxableAmount: true, gstRate: true, cgst: true, sgst: true, igst: true, total: true,
          customer: { select: { code: true, name: true, gstin: true, state: true } }, company: { select: { code: true } }, _count: { select: { shipments: true } },
        },
      }),
      this.prisma.customerNote.findMany({
        where: { status: 'ACTIVE', noteDate: range, customerId: q.customerId },
        orderBy: [{ noteDate: 'asc' }, { noteNo: 'asc' }],
        select: {
          id: true, noteNo: true, kind: true, noteDate: true, reason: true, taxableAmount: true, cgst: true, sgst: true, igst: true, total: true,
          customer: { select: { code: true, name: true, gstin: true, state: true } }, invoice: { select: { invoiceNo: true } },
        },
      }),
    ]);
    const sum = (list: { taxableAmount: Prisma.Decimal; cgst: Prisma.Decimal; sgst: Prisma.Decimal; igst: Prisma.Decimal; total: Prisma.Decimal }[]) => {
      const t = { taxableAmount: D(0), cgst: D(0), sgst: D(0), igst: D(0), total: D(0) };
      for (const r of list) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] = t[k].add(r[k]);
      return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, money(v)])) as typeof t;
    };
    const inv = sum(invoices);
    const cn = sum(notes.filter((n) => n.kind === 'CREDIT'));
    const dn = sum(notes.filter((n) => n.kind === 'DEBIT'));
    const net = Object.fromEntries((Object.keys(inv) as (keyof typeof inv)[]).map((k) => [k, money(inv[k].add(dn[k]).sub(cn[k]))]));
    return { from: q.from, to: q.to, invoices, notes, totals: { invoices: inv, creditNotes: cn, debitNotes: dn, net } };
  }

  /** AWBs still open, with how many days since booking. */
  async pending(q: z.infer<typeof PendingQuery>, u: AuthUser) {
    const now = new Date();
    const cutoff = new Date(`${istDay(new Date(now.getTime() - q.minDays * 86_400_000))}T23:59:59.999+05:30`);
    const list = await this.prisma.shipment.findMany({
      where: { AND: [this.shipments.hubScope(u), { status: { in: [...OPEN_STATUSES] }, hubId: q.hubId, bookingDate: { lte: cutoff } }] },
      orderBy: { bookingDate: 'asc' },
      take: 2000,
      select: {
        id: true, awbNo: true, bookingDate: true, status: true, destCountry: true, destCity: true, forwardingNo: true, pieces: true, chargeableWeight: true,
        customer: { select: { code: true, name: true } }, service: { select: { code: true } }, hub: { select: { code: true } },
        events: { orderBy: { eventAt: 'desc' }, take: 1, select: { description: true, eventAt: true } },
      },
    });
    const rows = list.map(({ events, ...s }) => ({ ...s, ageDays: ageDays(s.bookingDate, now), lastEvent: events[0] ?? null }));
    const byStatus: Record<string, number> = {};
    const byAge = { '0-2': 0, '3-5': 0, '6-10': 0, '10+': 0 };
    for (const r of rows) {
      byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
      byAge[r.ageDays <= 2 ? '0-2' : r.ageDays <= 5 ? '3-5' : r.ageDays <= 10 ? '6-10' : '10+'] += 1;
    }
    return { asOf: now, total: rows.length, byStatus, byAge, rows };
  }

  outstanding() {
    return this.accounts.outstanding();
  }
}

const sendCsv = (res: Response, name: string, header: unknown[], rows: unknown[][]) => {
  const line = (cells: unknown[]) => cells.map(csvCell).join(',');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
  res.send('\uFEFF' + [line(header), ...rows.map(line)].join('\r\n'));
};
const day = (d: Date | null | undefined) => (d ? istDay(d) : '');

@Controller('reports')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  @Get('mis') @RequirePermission('reports:view')
  mis(@ZodQuery(MisQuery) q: z.infer<typeof MisQuery>, @CurrentUser() u: AuthUser) {
    return this.svc.mis(q, u);
  }

  @Get('mis.csv') @RequirePermission('reports:export')
  async misCsv(@ZodQuery(MisQuery) q: z.infer<typeof MisQuery>, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const r = await this.svc.mis(q, u);
    const cols = (x: any) => [x.label, x.awbs, x.pieces, x.actualWeight, x.chargeableWeight, x.sale, ...(r.showCost ? [x.purchase, x.profit, x.marginPct, x.noCost] : [])];
    sendCsv(res, `mis-${q.groupBy}-${q.from}-to-${q.to}`, [q.groupBy, 'AWBs', 'Pieces', 'Actual kg', 'Chargeable kg', 'Sale (excl. GST)', ...(r.showCost ? ['Purchase', 'Profit', 'Margin %', 'AWBs without cost'] : [])], [...r.rows.map(cols), cols(r.total)]);
  }

  @Get('awb-register') @RequirePermission('reports:view')
  register(@ZodQuery(RegisterQuery) q: z.infer<typeof RegisterQuery>, @CurrentUser() u: AuthUser) {
    return this.svc.awbRegister(q, u, REGISTER_PREVIEW);
  }

  @Get('awb-register.csv') @RequirePermission('reports:export')
  async registerCsv(@ZodQuery(RegisterQuery) q: z.infer<typeof RegisterQuery>, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const r = await this.svc.awbRegister(q, u, REGISTER_CSV_MAX);
    if (r.truncated) throw new BadRequestException(`More than ${REGISTER_CSV_MAX} AWBs: pick a shorter period.`);
    const cost = r.showCost;
    sendCsv(
      res,
      `awb-register-${q.from}-to-${q.to}`,
      ['Date', 'AWB', 'Customer code', 'Customer', 'Service', ...(cost ? ['Vendor'] : []), 'Hub', 'Reference', 'Consignee', 'City', 'Country', 'Pieces', 'Actual kg', 'Chargeable kg',
        'Freight', 'Fuel', 'Other', 'Sale (excl. GST)', ...(cost ? ['Purchase', 'Profit'] : []), 'Payment', 'Status', 'Forwarding no.', 'Delivered', 'Invoice'],
      r.rows.map((s: any) => [
        day(s.bookingDate), s.awbNo, s.customer.code, s.customer.name, s.service.code, ...(cost ? [s.service.vendor?.code ?? ''] : []), s.hub?.code ?? '', s.referenceNo ?? '', s.consigneeName,
        s.destCity ?? '', s.destCountry, s.pieces, s.actualWeight, s.chargeableWeight, s.freight, s.fuelSurcharge, s.otherCharges, s.taxableAmount,
        ...(cost ? ((c) => [c ?? '', c === null ? '' : money(D(s.taxableAmount).sub(c))])(costOf(s)) : []),
        s.paymentMode, s.status, s.forwardingNo ?? '', day(s.deliveredAt), s.invoice?.invoiceNo ?? '',
      ]),
    );
  }

  @Get('sales') @RequirePermission('reports:view')
  sales(@ZodQuery(SalesQuery) q: z.infer<typeof SalesQuery>) {
    return this.svc.sales(q);
  }

  @Get('sales.csv') @RequirePermission('reports:export')
  async salesCsv(@ZodQuery(SalesQuery) q: z.infer<typeof SalesQuery>, @Res() res: Response) {
    const r = await this.svc.sales(q);
    const sign = (kind: string) => (kind === 'CREDIT' ? -1 : 1);
    sendCsv(
      res,
      `sales-register-${q.from}-to-${q.to}`,
      ['Date', 'Type', 'Number', 'Against invoice', 'Customer code', 'Customer', 'GSTIN', 'State', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
      [
        ...r.invoices.map((i) => [day(i.invoiceDate), 'INVOICE', i.invoiceNo, '', i.customer.code, i.customer.name, i.customer.gstin ?? '', i.customer.state ?? '', i.taxableAmount, i.cgst, i.sgst, i.igst, i.total]),
        ...r.notes.map((n) => {
          const s = sign(n.kind);
          return [day(n.noteDate), n.kind === 'CREDIT' ? 'CREDIT NOTE' : 'DEBIT NOTE', n.noteNo, n.invoice?.invoiceNo ?? '', n.customer.code, n.customer.name, n.customer.gstin ?? '', n.customer.state ?? '',
            D(n.taxableAmount).mul(s), D(n.cgst).mul(s), D(n.sgst).mul(s), D(n.igst).mul(s), D(n.total).mul(s)];
        }),
        ['', 'NET', '', '', '', '', '', '', r.totals.net.taxableAmount, r.totals.net.cgst, r.totals.net.sgst, r.totals.net.igst, r.totals.net.total],
      ],
    );
  }

  @Get('pending') @RequirePermission('reports:view')
  pending(@ZodQuery(PendingQuery) q: z.infer<typeof PendingQuery>, @CurrentUser() u: AuthUser) {
    return this.svc.pending(q, u);
  }

  @Get('pending.csv') @RequirePermission('reports:export')
  async pendingCsv(@ZodQuery(PendingQuery) q: z.infer<typeof PendingQuery>, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const r = await this.svc.pending(q, u);
    sendCsv(
      res,
      `pending-awbs-${istDay(r.asOf)}`,
      ['Booked', 'Age (days)', 'AWB', 'Customer', 'Service', 'Hub', 'Destination', 'Pieces', 'Chargeable kg', 'Status', 'Last update', 'Last update at', 'Forwarding no.'],
      r.rows.map((s) => [day(s.bookingDate), s.ageDays, s.awbNo, `${s.customer.code} ${s.customer.name}`, s.service.code, s.hub?.code ?? '', [s.destCity, s.destCountry].filter(Boolean).join(', '),
        s.pieces, s.chargeableWeight, s.status, s.lastEvent?.description ?? '', s.lastEvent ? s.lastEvent.eventAt.toISOString() : '', s.forwardingNo ?? '']),
    );
  }

  // Outstanding is an accounts figure: it needs accounts rights as well.
  @Get('outstanding') @RequirePermission('accounts:view')
  outstanding() {
    return this.svc.outstanding();
  }

  @Get('outstanding.csv') @RequirePermission('accounts:export')
  async outstandingCsv(@Res() res: Response) {
    const r = await this.svc.outstanding();
    sendCsv(
      res,
      `outstanding-${istDay(r.asOf)}`,
      ['Customer code', 'Customer', 'Credit limit', 'Balance', 'Open invoices', 'On account', '0-30', '31-60', '61-90', '90+', 'Unbilled', 'Exposure', 'Over limit'],
      [
        ...r.rows.map((x) => [x.customer.code, x.customer.name, x.customer.creditLimit, x.balance, x.invoicesOpen, x.onAccount, x.ageing['0-30'], x.ageing['31-60'], x.ageing['61-90'], x.ageing['90+'], x.unbilled, x.exposure, x.overLimit ? 'YES' : '']),
        ['', 'TOTAL', '', r.totals.balance, '', '', '', '', '', '', r.totals.unbilled, r.totals.exposure, ''],
      ],
    );
  }
}

@Module({ imports: [ShipmentsModule, AccountsModule], providers: [ReportsService, DashboardService], controllers: [ReportsController, DashboardController] })
export class ReportsModule {}
