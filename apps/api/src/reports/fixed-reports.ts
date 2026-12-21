/**
 * Fixed reports from the ITD "Report" menu that are not plain AWB lists:
 * billing, accounts, performance, history, manifest / DRS / pickup detail.
 * Each report declares the filters it takes; the web builds the filter bar from that,
 * so one page and one CSV export serve every report here.
 */
import { EMPTY_CTX } from './itd-columns';
import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { customerExposure, invoiceOutstanding } from '../accounts/accounts.module';
import { AGE_BUCKETS, ageing, statement } from '../accounts/ledger';
import { vendorEntries } from '../accounts/purchase.module';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { csvCell } from '../common/csv';
import { D, money } from '../common/money';
import { ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { istDay, istRange } from './aggregate';
import { REPORT_COLUMNS } from './report-builder';
import { UNMANIFESTED } from '../manifests/split-awb';

export type FilterKey = 'dates' | 'asOf' | 'year' | 'customer' | 'service' | 'vendor' | 'hub' | 'company' | 'salesman' | 'awb' | 'manifest' | 'dest';
export interface Col { label: string; num?: boolean; noTotal?: boolean }
export interface Out { columns: Col[]; rows: unknown[][]; note?: string }

const Query = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  customerId: z.string().optional(),
  serviceId: z.string().optional(),
  vendorId: z.string().optional(),
  hubId: z.string().optional(),
  companyId: z.string().optional(),
  salesmanId: z.string().optional(),
  awb: z.string().trim().max(5000).optional(),
  manifest: z.string().trim().max(40).optional(), // manifest no. or run no.
  dest: z.string().trim().max(60).optional(), // destination country code or city
  /** comma-separated option keys that are ticked */
  options: z.string().optional(),
});
export type Q = z.infer<typeof Query> & { opts: Set<string> };

interface Ctx { prisma: PrismaService; u: AuthUser; scope: Prisma.ShipmentWhereInput; cost: boolean; limit: number }
interface Def {
  key: string;
  group: string;
  title: string;
  /** ITD name, shown under the title so people find it */
  itd?: string;
  perm: string;
  filters: FilterKey[];
  options?: { key: string; label: string }[];
  run: (q: Q, c: Ctx) => Promise<Out>;
}

const IST = 330 * 60_000;
const day = (d?: Date | null) => (d ? istDay(d) : '');
const time = (d?: Date | null) => (d ? new Date(d.getTime() + IST).toISOString().slice(11, 16) : '');
const dt = (d?: Date | null) => (d ? `${day(d)} ${time(d)}` : '');
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const addr = (j: unknown) => (j ?? {}) as Record<string, string | undefined>;
const need = (q: Q, ...k: (keyof Q)[]) => {
  for (const x of k) if (!q[x]) throw new BadRequestException(`Pick ${x === 'from' ? 'a from date' : x === 'to' ? 'a to date' : x}`);
};
const awbList = (q: Q) => q.awb?.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
const C = (label: string, extra: Partial<Col> = {}): Col => ({ label, ...extra });
const N = (label: string, extra: Partial<Col> = {}): Col => ({ label, num: true, ...extra });

/** Shipment filters every AWB report shares. */
function shipWhere(q: Q, c: Ctx, dateField: 'bookingDate' | 'inScannedAt' | 'createdAt' | null = 'bookingDate'): Prisma.ShipmentWhereInput {
  const awbs = awbList(q);
  return {
    AND: [
      c.scope,
      dateField && q.from && q.to ? { [dateField]: istRange(q.from, q.to) } : {},
      { customerId: q.customerId, serviceId: q.serviceId, hubId: q.hubId, salesmanId: q.salesmanId, companyId: q.companyId },
      q.vendorId ? { service: { vendorId: q.vendorId } } : {},
      awbs?.length ? { OR: [{ awbNo: { in: awbs } }, { forwardingNo: { in: awbs } }] } : {},
    ],
  };
}

async function userNames(prisma: PrismaService, ids: (string | null | undefined)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, string>();
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } });
  return new Map(users.map((x) => [x.id, x.name]));
}

const SHIP_INCLUDE = {
  customer: { select: { code: true, name: true } },
  service: { select: { code: true, vendor: { select: { code: true } } } },
  hub: { select: { code: true } },
  invoice: { select: { invoiceNo: true } },
} satisfies Prisma.ShipmentInclude;

/** Monday 00:00 IST of the week holding d. */
const weekStart = (d: Date) => {
  const ist = new Date(d.getTime() + IST);
  const dow = (ist.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - dow) - IST);
};
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const todayIst = () => istDay(new Date());

// ---------------------------------------------------------------- reports

const DEFS: Def[] = [
  // ---------- Billing
  {
    key: 'unbilled', group: 'Billing', title: 'Unbilled AWBs', itd: 'Unbilled Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'service', 'vendor', 'hub', 'company', 'awb'],
    options: [{ key: 'removeCash', label: 'Remove cash / online paid AWBs' }, { key: 'inscanDate', label: 'Dates are in-scan dates' }],
    async run(q, c) {
      const rows = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere(q, c, q.opts.has('inscanDate') ? 'inScannedAt' : 'bookingDate'), { invoiceId: null, status: { not: 'CANCELLED' } }, q.opts.has('removeCash') ? { paymentMode: { notIn: ['CASH', 'WALLET'] } } : {}] },
        include: SHIP_INCLUDE, orderBy: [{ bookingDate: 'asc' }, { awbNo: 'asc' }], take: c.limit,
      });
      return {
        columns: [C('Booking date'), C('In-scan date'), C('AWB'), C('Forwarding no.'), C('Customer code'), C('Customer'), C('Shipper'), C('Consignee'), C('Destination'), C('Service'), C('Product'), C('Status'), C('Payment'), N('Actual wt'), N('Vol. wt'), N('Chg. wt'), N('Freight'), N('FSC'), N('Other charges'), N('Sub total')],
        rows: rows.map((s) => [day(s.bookingDate), day(s.inScannedAt), s.awbNo, s.forwardingNo ?? '', s.customer.code, s.customer.name, addr(s.shipper).name ?? '', addr(s.consignee).name ?? '', s.destCountry, s.service.code, s.productCode ?? '', s.status, s.paymentMode, num(s.actualWeight), num(s.volumetricWeight), num(s.chargeableWeight), num(s.freight), num(s.fuelSurcharge), num(s.otherCharges), num(s.taxableAmount)]),
      };
    },
  },
  {
    key: 'zero', group: 'Billing', title: 'Zero amount AWBs', itd: 'Zero Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'service', 'vendor', 'hub', 'awb'],
    options: [{ key: 'skipFsc', label: "Don't check FSC" }],
    async run(q, c) {
      const zero: Prisma.ShipmentWhereInput[] = [{ freight: 0 }, { taxableAmount: 0 }, ...(q.opts.has('skipFsc') ? [] : [{ fuelSurcharge: 0 }])];
      const rows = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere(q, c), { status: { not: 'CANCELLED' }, OR: zero }] }, include: SHIP_INCLUDE, orderBy: [{ bookingDate: 'asc' }], take: c.limit,
      });
      return {
        columns: [C('AWB'), C('Reference'), C('Service'), ...(c.cost ? [C('Vendor')] : []), C('Product'), C('Customer'), C('Booking date'), C('In-scan date'), C('Origin'), C('Destination'), N('Chg. wt'), N('Freight'), N('FSC'), N('Sub total'), C('Invoice no.')],
        rows: rows.map((s) => [s.awbNo, s.referenceNo ?? '', s.service.code, ...(c.cost ? [s.service.vendor.code] : []), s.productCode ?? '', s.customer.name, day(s.bookingDate), day(s.inScannedAt), s.originCountry, s.destCountry, num(s.chargeableWeight), num(s.freight), num(s.fuelSurcharge), num(s.taxableAmount), s.invoice?.invoiceNo ?? '']),
      };
    },
  },
  {
    key: 'bill-submission', group: 'Billing', title: 'Bill submission', itd: 'Sales Bill Submission Report', perm: 'invoice:view',
    filters: ['dates', 'customer', 'company'],
    async run(q, c) {
      need(q, 'from', 'to');
      const inv = await c.prisma.invoice.findMany({
        where: { invoiceDate: istRange(q.from!, q.to!), customerId: q.customerId, companyId: q.companyId, status: 'FINAL' },
        include: { customer: { select: { name: true, email: true, phone: true, settings: true } }, shipments: { select: { awbNo: true, bookingDate: true, taxableAmount: true }, orderBy: { awbNo: 'asc' } } },
        orderBy: { invoiceNo: 'asc' }, take: c.limit,
      });
      const rows: unknown[][] = [];
      for (const i of inv) {
        const billingEmail = (i.customer.settings as Record<string, unknown>)?.billingEmail as string | undefined;
        const base = (s?: { awbNo: string; bookingDate: Date; taxableAmount: unknown }) => [i.invoiceNo, day(i.invoiceDate), s?.awbNo ?? '', day(s?.bookingDate), s ? num(s.taxableAmount) : null];
        const tail = [i.customer.name, billingEmail ?? i.customer.email ?? '', i.customer.phone ?? ''];
        if (!i.shipments.length) rows.push([...base(), num(i.total), ...tail]);
        i.shipments.forEach((s, k) => rows.push([...base(s), k === 0 ? num(i.total) : null, ...tail]));
      }
      return { columns: [C('Invoice no.'), C('Invoice date'), C('AWB'), C('AWB booking date'), N('AWB amount'), N('Invoice amount'), C('Customer'), C('Mail address'), C('Contact')], rows };
    },
  },
  {
    key: 'sales-billing', group: 'Billing', title: 'Sales billing (invoices + notes)', itd: 'New Sales Billing Report', perm: 'invoice:view',
    filters: ['dates', 'customer', 'company'],
    async run(q, c) {
      need(q, 'from', 'to');
      const r = istRange(q.from!, q.to!);
      const [inv, notes] = await Promise.all([
        c.prisma.invoice.findMany({ where: { invoiceDate: r, customerId: q.customerId, companyId: q.companyId, status: 'FINAL' }, include: { company: { select: { code: true } }, customer: { select: { code: true, name: true, gstin: true } } } }),
        c.prisma.customerNote.findMany({ where: { noteDate: r, customerId: q.customerId, companyId: q.companyId, status: 'ACTIVE' }, include: { company: { select: { code: true } }, customer: { select: { code: true, name: true, gstin: true } } } }),
      ]);
      const all = [
        ...inv.map((i) => ({ d: i.invoiceDate, no: i.invoiceNo, type: 'Invoice', sign: 1, x: i, amount: i.taxableAmount })),
        ...notes.map((n) => ({ d: n.noteDate, no: n.noteNo, type: n.kind === 'DEBIT' ? 'Debit note' : 'Credit note', sign: n.kind === 'DEBIT' ? 1 : -1, x: n, amount: n.taxableAmount })),
      ].sort((a, b) => a.d.getTime() - b.d.getTime() || a.no.localeCompare(b.no));
      return {
        columns: [C('Date'), C('Number'), C('Type'), C('Company'), C('Customer code'), C('Customer'), C('GSTIN'), N('Taxable'), N('IGST'), N('SGST'), N('CGST'), N('Grand total')],
        rows: all.map((e) => [day(e.d), e.no, e.type, e.x.company.code, e.x.customer.code, e.x.customer.name, e.x.customer.gstin ?? '', e.sign * Number(e.amount), e.sign * Number(e.x.igst), e.sign * Number(e.x.sgst), e.sign * Number(e.x.cgst), e.sign * Number(e.x.total)]),
        note: 'Credit notes are shown as minus amounts.',
      };
    },
  },
  {
    key: 'invoice-tds', group: 'Billing', title: 'Invoice TDS', itd: 'Invoice TDS Report', perm: 'accounts:view',
    filters: ['dates', 'customer', 'company'],
    async run(q, c) {
      need(q, 'from', 'to');
      const inv = await c.prisma.invoice.findMany({
        where: { invoiceDate: istRange(q.from!, q.to!), customerId: q.customerId, companyId: q.companyId, status: 'FINAL' },
        include: { customer: { select: { code: true, name: true, gstin: true } }, allocations: { where: { receipt: { status: 'ACTIVE' } }, include: { receipt: { select: { amount: true, tdsAmount: true } } } } },
        orderBy: { invoiceNo: 'asc' }, take: c.limit,
      });
      return {
        columns: [C('Invoice no.'), C('Invoice date'), C('Customer code'), C('Customer'), C('GSTIN'), C('From'), C('Till'), N('IGST'), N('CGST'), N('SGST'), N('Grand total'), N('Received (incl. TDS)'), N('TDS amount')],
        rows: inv.map((i) => {
          // An allocation includes the TDS share of its receipt, pro rata.
          const tds = i.allocations.reduce((s, a) => {
            const gross = D(a.receipt.amount).add(a.receipt.tdsAmount);
            return gross.gt(0) ? s.add(D(a.amount).mul(a.receipt.tdsAmount).div(gross)) : s;
          }, D(0));
          const got = i.allocations.reduce((s, a) => s.add(a.amount), D(0));
          return [i.invoiceNo, day(i.invoiceDate), i.customer.code, i.customer.name, i.customer.gstin ?? '', day(i.periodFrom), day(i.periodTo), num(i.igst), num(i.cgst), num(i.sgst), num(i.total), Number(money(got)), Number(money(tds))];
        }),
      };
    },
  },
  {
    key: 'billing-position', group: 'Billing', title: 'Account billing position', itd: 'Account Billing Position Report', perm: 'invoice:view',
    filters: ['dates', 'customer', 'company'],
    async run(q, c) {
      need(q, 'from', 'to');
      const inv = await c.prisma.invoice.findMany({ where: { invoiceDate: istRange(q.from!, q.to!), customerId: q.customerId, companyId: q.companyId, status: 'FINAL' }, include: { customer: { select: { code: true, name: true } } }, orderBy: [{ invoiceDate: 'asc' }, { invoiceNo: 'asc' }], take: c.limit });
      return {
        columns: [C('Customer code'), C('Customer'), C('Bill no.'), C('Bill date'), N('Bill amount (freight)'), N('Other charges'), N('Fuel charge'), N('Discount'), N('Non-taxable'), N('Sub total'), N('CGST'), N('SGST'), N('IGST'), N('Net')],
        rows: inv.map((i) => [i.customer.code, i.customer.name, i.invoiceNo, day(i.invoiceDate), num(i.freight), num(i.otherCharges), num(i.fuelSurcharge), num(i.discount), num(i.nonTaxableAmount), num(i.taxableAmount), num(i.cgst), num(i.sgst), num(i.igst), num(i.total)]),
      };
    },
  },
  {
    key: 'purchase-gst', group: 'Billing', title: 'Purchase GST', itd: 'Purchase GST Report', perm: 'purchase:view',
    filters: ['dates', 'vendor', 'company'],
    async run(q, c) {
      need(q, 'from', 'to');
      const bills = await c.prisma.purchaseBill.findMany({
        where: { billDate: istRange(q.from!, q.to!), vendorId: q.vendorId, companyId: q.companyId, status: 'ACTIVE' },
        include: { vendor: { select: { code: true, name: true } }, company: { select: { code: true } }, _count: { select: { lines: true } } },
        orderBy: [{ billDate: 'asc' }], take: c.limit,
      });
      return {
        columns: [C('Bill no.'), C('Bill date'), C('Company'), C('Vendor code'), C('Vendor'), C('From'), C('Till'), N('AWBs'), N('Taxable'), N('GST %', { noTotal: true }), N('GST'), N('Grand total'), C('Entered on')],
        rows: bills.map((b) => [b.billNo, day(b.billDate), b.company.code, b.vendor.code, b.vendor.name, day(b.periodFrom), day(b.periodTo), b._count.lines, num(b.taxableAmount), D(b.taxableAmount).gt(0) ? Number(D(b.gstAmount).mul(100).div(b.taxableAmount).toDecimalPlaces(2)) : 0, num(b.gstAmount), num(b.total), day(b.createdAt)]),
      };
    },
  },

  // ---------- Accounts
  {
    key: 'customer-aging', group: 'Accounts', title: 'Customer aging', itd: 'Customer Aging Report', perm: 'accounts:view',
    filters: ['asOf', 'customer', 'company'],
    async run(q, c) {
      const asOf = q.to ? new Date(`${q.to}T23:59:59.999+05:30`) : new Date();
      const open = (await invoiceOutstanding(c.prisma, { customerId: q.customerId, companyId: q.companyId, invoiceDate: { lte: asOf } })).filter((o) => o.outstanding.gt(0));
      const ids = [...new Set(open.map((o) => o.customerId))];
      const custs = await c.prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, creditLimit: true }, orderBy: { code: 'asc' } });
      return {
        columns: [C('Customer code'), C('Customer'), N('Credit limit', { noTotal: true }), N('Open invoices'), N('Outstanding'), ...AGE_BUCKETS.map((b) => N(`${b} days`)), N('Oldest (days)', { noTotal: true })],
        rows: custs.map((cu) => {
          const mine = open.filter((o) => o.customerId === cu.id);
          const b = ageing(mine.map((o) => ({ date: o.invoiceDate, outstanding: o.outstanding })), asOf);
          const oldest = Math.max(...mine.map((o) => Math.floor((asOf.getTime() - o.invoiceDate.getTime()) / 86_400_000)));
          return [cu.code, cu.name, num(cu.creditLimit), mine.length, Number(money(mine.reduce((s, o) => s.add(o.outstanding), D(0)))), ...AGE_BUCKETS.map((k) => Number(b[k])), oldest];
        }),
        note: 'Invoices dated up to the as-of date, less money received till today. Receipts not tied to an invoice are not deducted here (see Outstanding).',
      };
    },
  },
  {
    key: 'vendor-liability', group: 'Accounts', title: 'Vendor liability', itd: 'Vendor Liability Report', perm: 'purchase:view',
    filters: ['asOf', 'vendor'],
    async run(q, c) {
      const asOf = q.to ? new Date(`${q.to}T23:59:59.999+05:30`) : new Date();
      const vendors = await c.prisma.vendor.findMany({ where: { id: q.vendorId }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
      const rows: unknown[][] = [];
      for (const v of vendors) {
        const entries = (await vendorEntries(c.prisma, v.id)).filter((e) => e.date <= asOf);
        if (!entries.length) continue;
        const s = statement(entries);
        const owe = s.closing.neg(); // vendor ledger: negative balance = we owe
        // Age what we owe against the newest bills first (oldest are taken as paid first).
        let left = owe;
        const open: { date: Date; outstanding: ReturnType<typeof D> }[] = [];
        for (const e of [...entries].filter((x) => D(x.credit).gt(0)).sort((a, b) => b.date.getTime() - a.date.getTime())) {
          if (left.lte(0)) break;
          const amt = D(e.credit).gt(left) ? left : D(e.credit);
          open.push({ date: e.date, outstanding: amt });
          left = left.sub(amt);
        }
        const b = ageing(open, asOf);
        rows.push([v.code, v.name, Number(s.totalCredit), Number(s.totalDebit), Number(owe), ...AGE_BUCKETS.map((k) => Number(b[k]))]);
      }
      return { columns: [C('Vendor code'), C('Vendor'), N('Billed (incl. opening)'), N('Paid / debit notes'), N('We owe'), ...AGE_BUCKETS.map((k) => N(`${k} days`))], rows: rows.filter((r) => r[4] !== 0) };
    },
  },
  {
    key: 'chargeable-sales-summary', group: 'Accounts', title: 'Chargeable weight & sales summary', itd: 'Chargeable Weight and Total of Sales', perm: 'reports:view',
    filters: ['customer', 'hub'],
    async run(q, c) {
      const today = new Date(`${todayIst()}T00:00:00+05:30`);
      const ws = weekStart(new Date());
      const ist = new Date(Date.now() + IST);
      const ms = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST);
      const lms = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 1, 1) - IST);
      const periods: [string, Date, Date][] = [
        ['Today', today, addDays(today, 1)], ['Yesterday', addDays(today, -1), today], ['This week', ws, addDays(today, 1)],
        ['Last week', addDays(ws, -7), ws], ['This month', ms, addDays(today, 1)], ['Last month', lms, ms],
      ];
      const ships = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere(q, c, null), { status: { not: 'CANCELLED' }, bookingDate: { gte: lms } }] },
        select: { bookingDate: true, chargeableWeight: true, taxableAmount: true, customer: { select: { code: true, name: true } } },
      });
      const by = new Map<string, { name: string; v: number[] }>();
      for (const s of ships) {
        const r = by.get(s.customer.code) ?? { name: s.customer.name, v: Array(periods.length * 2).fill(0) };
        periods.forEach(([, a, b], i) => {
          if (s.bookingDate >= a && s.bookingDate < b) { r.v[i * 2] += Number(s.chargeableWeight); r.v[i * 2 + 1] += Number(s.taxableAmount); }
        });
        by.set(s.customer.code, r);
      }
      return {
        columns: [C('Customer code'), C('Customer'), ...periods.flatMap(([p]) => [N(`${p} kg`), N(`${p} sale`)])],
        rows: [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([code, r]) => [code, r.name, ...r.v.map((x) => Math.round(x * 100) / 100)]),
      };
    },
  },
  {
    key: 'salesman-performance', group: 'Performance', title: 'Salesman performance', itd: 'Salesman Performance Analysis', perm: 'reports:view',
    filters: ['year', 'salesman', 'service', 'vendor', 'customer'],
    options: [{ key: 'excludeZero', label: 'Exclude salesmen with no sale' }],
    async run(q, c) {
      const y = q.year ?? Number(todayIst().slice(0, 4));
      const ships = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere({ ...q, from: `${y}-01-01`, to: `${y}-12-31` }, c), { status: { not: 'CANCELLED' } }] },
        select: { bookingDate: true, taxableAmount: true, salesmanId: true },
      });
      const names = await userNames(c.prisma, ships.map((s) => s.salesmanId));
      const by = new Map<string, number[]>();
      for (const s of ships) {
        const k = s.salesmanId ?? '';
        const r = by.get(k) ?? Array(26).fill(0);
        const m = Number(istDay(s.bookingDate).slice(5, 7)) - 1;
        r[m * 2] += 1; r[m * 2 + 1] += Number(s.taxableAmount); r[24] += 1; r[25] += Number(s.taxableAmount);
        by.set(k, r);
      }
      if (q.salesmanId && !by.has(q.salesmanId)) by.set(q.salesmanId, Array(26).fill(0));
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return {
        columns: [C('Salesman'), ...months.flatMap((m) => [N(`${m} AWBs`), N(`${m} sale`)]), N('Total AWBs'), N('Total sale')],
        rows: [...by.entries()].filter(([, r]) => !q.opts.has('excludeZero') || r[25] > 0).map(([k, r]) => [k ? names.get(k) ?? k : '(no salesman)', ...r.map((x) => Math.round(x * 100) / 100)]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        note: `Calendar year ${y}. Sale = AWB sub total (before GST).`,
      };
    },
  },
  {
    key: 'customer-performance', group: 'Performance', title: 'Customer performance (15 weeks)', itd: 'Customer Performance Report', perm: 'reports:view',
    filters: ['asOf', 'customer', 'hub'],
    async run(q, c) {
      const end = q.to ? new Date(`${q.to}T12:00:00+05:30`) : new Date();
      const w0 = weekStart(end);
      const starts = Array.from({ length: 15 }, (_, i) => addDays(w0, -7 * (14 - i)));
      const ships = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere(q, c, null), { status: { not: 'CANCELLED' }, bookingDate: { gte: starts[0], lt: addDays(w0, 7) } }] },
        select: { bookingDate: true, taxableAmount: true, customerId: true },
      });
      const by = new Map<string, number[]>();
      for (const s of ships) {
        const r = by.get(s.customerId) ?? Array(15).fill(0);
        const i = Math.floor((s.bookingDate.getTime() - starts[0].getTime()) / (7 * 86_400_000));
        if (i >= 0 && i < 15) r[i] += Number(s.taxableAmount);
        by.set(s.customerId, r);
      }
      const custs = await c.prisma.customer.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, code: true, name: true, creditLimit: true }, orderBy: { code: 'asc' } });
      const rows: unknown[][] = [];
      for (const cu of custs) {
        const v = by.get(cu.id)!;
        const exp = await customerExposure(c.prisma, cu.id);
        rows.push([cu.code, cu.name, Number(exp.balance), num(cu.creditLimit), Math.round((v.reduce((a, b) => a + b, 0) / 15) * 100) / 100, ...[...v].reverse().map((x) => Math.round(x * 100) / 100)]);
      }
      return {
        columns: [C('Customer code'), C('Customer'), N('Outstanding'), N('Credit limit', { noTotal: true }), N('15-week average'), ...starts.map((_, i) => N(i === 0 ? `Wk of ${istDay(starts[14])}` : `${i} wk back`))],
        rows,
        note: 'Weeks run Monday to Sunday; the first week column is the week of the as-of date.',
      };
    },
  },
  {
    key: 'customer-performance-quarterly', group: 'Performance', title: 'Customer performance (quarterly)', itd: 'Customer Performance Report (Quarterly)', perm: 'reports:view',
    filters: ['year', 'customer', 'hub'],
    async run(q, c) {
      const now = todayIst();
      const fy = q.year ?? (Number(now.slice(5, 7)) < 4 ? Number(now.slice(0, 4)) - 1 : Number(now.slice(0, 4)));
      const ships = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere({ ...q, from: `${fy}-04-01`, to: `${fy + 1}-03-31` }, c), { status: { not: 'CANCELLED' } }] },
        select: { bookingDate: true, taxableAmount: true, customerId: true },
      });
      const by = new Map<string, number[]>();
      for (const s of ships) {
        const r = by.get(s.customerId) ?? Array(5).fill(0);
        const m = Number(istDay(s.bookingDate).slice(5, 7));
        const qi = m >= 4 ? Math.floor((m - 4) / 3) : 3;
        r[qi] += Number(s.taxableAmount); r[4] += Number(s.taxableAmount);
        by.set(s.customerId, r);
      }
      const custs = await c.prisma.customer.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, code: true, name: true, creditLimit: true }, orderBy: { code: 'asc' } });
      const rows: unknown[][] = [];
      for (const cu of custs) {
        const exp = await customerExposure(c.prisma, cu.id);
        rows.push([cu.code, cu.name, Number(exp.balance), num(cu.creditLimit), ...by.get(cu.id)!.map((x) => Math.round(x * 100) / 100)]);
      }
      return {
        columns: [C('Customer code'), C('Customer'), N('Outstanding'), N('Credit limit', { noTotal: true }), N('Q1 Apr-Jun'), N('Q2 Jul-Sep'), N('Q3 Oct-Dec'), N('Q4 Jan-Mar'), N('Year total')],
        rows, note: `Financial year ${fy}-${String(fy + 1).slice(2)}. Year box = year the FY starts.`,
      };
    },
  },

  // ---------- AWB
  {
    key: 'on-hold', group: 'AWB', title: 'AWBs on hold', itd: 'AWB On Hold Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'hub', 'awb'],
    async run(q, c) {
      const rows = await c.prisma.shipment.findMany({ where: { AND: [shipWhere(q, c), { onHold: true }] }, include: SHIP_INCLUDE, orderBy: [{ heldAt: 'asc' }], take: c.limit });
      const names = await userNames(c.prisma, rows.map((r) => r.heldById));
      return {
        columns: [C('AWB'), C('Customer'), C('Booking date'), C('In-scan date'), C('Hold date/time'), C('Reason'), C('Hold by'), N('Client weight'), N('Chg. wt')],
        rows: rows.map((s) => [s.awbNo, s.customer.name, day(s.bookingDate), day(s.inScannedAt), dt(s.heldAt), s.holdReason ?? '', s.heldById ? names.get(s.heldById) ?? '' : '', num(s.actualWeight), num(s.chargeableWeight)]),
      };
    },
  },
  {
    key: 'awb-comments', group: 'AWB', title: 'AWB comments', itd: 'AWB Comment Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'awb'],
    async run(q, c) {
      need(q, 'from', 'to');
      const rows = await c.prisma.shipmentComment.findMany({
        where: { createdAt: istRange(q.from!, q.to!), shipment: shipWhere(q, c, null) },
        include: { shipment: { select: { awbNo: true, customer: { select: { name: true } }, attachments: { select: { id: true } } } } },
        orderBy: { createdAt: 'asc' }, take: c.limit,
      });
      const names = await userNames(c.prisma, rows.map((r) => r.userId));
      return {
        columns: [C('AWB'), C('Customer'), C('Comment date'), C('Time'), C('Comment'), C('Internal'), N('Attachments on AWB', { noTotal: true }), C('By')],
        rows: rows.map((r) => [r.shipment.awbNo, r.shipment.customer.name, day(r.createdAt), time(r.createdAt), r.text, r.internal ? 'Yes' : 'No', r.shipment.attachments.length, r.userId ? names.get(r.userId) ?? '' : '']),
      };
    },
  },
  {
    key: 'awb-history', group: 'AWB', title: 'AWB entry history', itd: 'AWB History Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'hub', 'awb'],
    async run(q, c) {
      const rows = await c.prisma.shipment.findMany({ where: shipWhere(q, c), include: SHIP_INCLUDE, orderBy: [{ createdAt: 'asc' }], take: c.limit });
      const names = await userNames(c.prisma, rows.map((r) => r.createdById));
      return {
        columns: [C('AWB'), C('Customer'), C('Booking date'), C('Booking time'), C('Created date'), C('Created time'), C('Created by'), C('Back-dated?'), C('Cloned / reason')],
        rows: rows.map((s) => [s.awbNo, s.customer.name, day(s.bookingDate), time(s.bookingDate), day(s.createdAt), time(s.createdAt), s.createdById ? names.get(s.createdById) ?? '' : 'Portal / API', day(s.bookingDate) < day(s.createdAt) ? 'Yes' : '', s.cloneReason ?? '']),
      };
    },
  },
  {
    key: 'grand-total-history', group: 'AWB', title: 'Grand total change history', itd: 'AWB Grand Total History Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'service', 'vendor', 'awb'],
    async run(q, c) {
      need(q, 'from', 'to');
      const logs = await c.prisma.auditLog.findMany({ where: { entity: 'shipment', action: { in: ['update', 'sales_billing'] }, createdAt: istRange(q.from!, q.to!) }, orderBy: { createdAt: 'asc' } });
      const changed = logs.map((l) => {
        const d = (l.data ?? {}) as Record<string, any>;
        const before = l.action === 'update' ? d._before : d.before;
        const after = l.action === 'update' ? d._after : d.after;
        return { l, before: num(before?.taxableAmount), after: num(after?.taxableAmount) };
      }).filter((x) => x.before !== null && x.after !== null && x.before !== x.after);
      const ships = await c.prisma.shipment.findMany({ where: { AND: [shipWhere(q, c, null), { id: { in: [...new Set(changed.map((x) => x.l.entityId))] } }] }, include: SHIP_INCLUDE });
      const byId = new Map(ships.map((s) => [s.id, s]));
      const names = await userNames(c.prisma, changed.map((x) => x.l.userId));
      return {
        columns: [C('AWB'), C('Customer'), C('Booking date'), C('Service'), ...(c.cost ? [C('Vendor')] : []), N('Old sub total'), N('New sub total'), N('Difference'), C('Change date'), C('Change time'), C('Changed by'), C('How')],
        rows: changed.filter((x) => byId.has(x.l.entityId)).slice(0, c.limit).map(({ l, before, after }) => {
          const s = byId.get(l.entityId)!;
          return [s.awbNo, s.customer.name, day(s.bookingDate), s.service.code, ...(c.cost ? [s.service.vendor.code] : []), before, after, Math.round((after! - before!) * 100) / 100, day(l.createdAt), time(l.createdAt), l.userId ? names.get(l.userId) ?? '' : '', l.action === 'update' ? 'AWB edit' : 'Sales billing'];
        }),
        note: 'Changes are recorded from the date this report was added; older edits have no before / after amounts.',
      };
    },
  },
  {
    key: 'weight-history', group: 'AWB', title: 'Weight change history', itd: 'Parcel Weight Difference Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'awb'],
    async run(q, c) {
      need(q, 'from', 'to');
      const logs = await c.prisma.auditLog.findMany({ where: { entity: 'shipment', action: 'update', createdAt: istRange(q.from!, q.to!) }, orderBy: { createdAt: 'asc' } });
      const changed = logs.map((l) => ({ l, b: ((l.data ?? {}) as any)._before, a: ((l.data ?? {}) as any)._after }))
        .filter((x) => x.b && x.a && (Number(x.b.chargeableWeight) !== Number(x.a.chargeableWeight) || Number(x.b.actualWeight) !== Number(x.a.actualWeight) || Number(x.b.volumetricWeight) !== Number(x.a.volumetricWeight)));
      const ships = await c.prisma.shipment.findMany({ where: { AND: [shipWhere(q, c, null), { id: { in: [...new Set(changed.map((x) => x.l.entityId))] } }] }, include: SHIP_INCLUDE });
      const byId = new Map(ships.map((s) => [s.id, s]));
      const names = await userNames(c.prisma, changed.map((x) => x.l.userId));
      return {
        columns: [C('AWB'), C('Customer'), C('Booking date'), N('Old actual'), N('New actual'), N('Old vol.'), N('New vol.'), N('Old chg.'), N('New chg.'), N('Chg. difference'), C('Changed by'), C('Change date/time')],
        rows: changed.filter((x) => byId.has(x.l.entityId)).slice(0, c.limit).map(({ l, b, a }) => {
          const s = byId.get(l.entityId)!;
          return [s.awbNo, s.customer.name, day(s.bookingDate), num(b.actualWeight), num(a.actualWeight), num(b.volumetricWeight), num(a.volumetricWeight), num(b.chargeableWeight), num(a.chargeableWeight), Math.round((Number(a.chargeableWeight) - Number(b.chargeableWeight)) * 1000) / 1000, l.userId ? names.get(l.userId) ?? '' : '', dt(l.createdAt)];
        }),
      };
    },
  },
  {
    key: 'audit', group: 'AWB', title: 'AWB audit (every field)', itd: 'Audit', perm: 'reports:view',
    filters: ['dates', 'customer', 'company', 'awb'],
    options: [{ key: 'billed', label: 'Only billed' }, { key: 'unbilled', label: 'Only unbilled' }],
    async run(q, c) {
      need(q, 'from', 'to');
      const cols = REPORT_COLUMNS.filter((x) => c.cost || !x.cost);
      const rows = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere(q, c), q.opts.has('billed') ? { invoiceId: { not: null } } : {}, q.opts.has('unbilled') ? { invoiceId: null } : {}] },
        include: {
          customer: { select: { code: true, name: true, gstin: true, city: true } },
          service: { select: { code: true, name: true, mode: true, vendor: { select: { code: true, name: true } } } },
          hub: { select: { code: true, name: true } },
          invoice: { select: { invoiceNo: true, invoiceDate: true } },
          bag: { select: { bagNo: true, manifest: { select: { manifestNo: true, createdAt: true, mawbNo: true, flightNo: true } } } },
          boxes: { select: { length: true, breadth: true, height: true, weight: true, count: true } },
        },
        orderBy: [{ bookingDate: 'asc' }], take: Math.min(c.limit, 20_000),
      });
      return { columns: cols.map((x) => ({ label: x.label, num: x.num })), rows: rows.map((s) => cols.map((x) => x.get(s as any, EMPTY_CTX))) };
    },
  },

  // ---------- added for the remaining ITD report menu items
  {
    key: 'sales-report', group: 'Billing', title: 'Sales report (invoice-wise)', itd: 'Sales Report', perm: 'invoice:view',
    filters: ['dates', 'customer', 'company', 'salesman'],
    async run(q, c) {
      need(q, 'from', 'to');
      const inv = await c.prisma.invoice.findMany({
        where: { invoiceDate: istRange(q.from!, q.to!), customerId: q.customerId, companyId: q.companyId, status: 'FINAL', customer: q.salesmanId ? { salesmanId: q.salesmanId } : undefined },
        include: {
          company: { select: { code: true, name: true } },
          customer: { select: { code: true, name: true, gstin: true, salesmanId: true } },
          einvoice: { select: { irn: true, ackNo: true, ackDate: true, status: true } },
          _count: { select: { shipments: true } },
        },
        orderBy: [{ invoiceDate: 'asc' }, { invoiceNo: 'asc' }], take: c.limit,
      });
      const who = await userNames(c.prisma, inv.map((i) => i.customer.salesmanId));
      return {
        columns: [C('Invoice no.'), C('Invoice date'), C('From'), C('Till'), C('Salesman'), C('Company'), C('Customer code'), C('Customer'), C('GSTIN'), N('AWBs'), C('IRN'), C('Ack no.'), C('Ack date'), N('Freight'), N('Other charges'), N('FSC'), N('Discount'), N('Non-taxable'), N('Taxable'), N('GST %', { noTotal: true }), N('IGST'), N('SGST'), N('CGST'), N('Grand total')],
        rows: inv.map((i) => {
          const e = i.einvoice?.status === 'GENERATED' ? i.einvoice : null;
          return [i.invoiceNo, day(i.invoiceDate), day(i.periodFrom), day(i.periodTo), i.customer.salesmanId ? who.get(i.customer.salesmanId) ?? '' : '', i.company.code, i.customer.code, i.customer.name, i.customer.gstin ?? '', i._count.shipments, e?.irn ?? '', e?.ackNo ?? '', day(e?.ackDate), num(i.freight), num(i.otherCharges), num(i.fuelSurcharge), num(i.discount), num(i.nonTaxableAmount), num(i.taxableAmount), num(i.gstRate), num(i.igst), num(i.sgst), num(i.cgst), num(i.total)];
        }),
      };
    },
  },
  {
    key: 'awb-outstanding', group: 'Accounts', title: 'AWB-wise outstanding', itd: 'AWB-wise Outstanding', perm: 'accounts:view',
    filters: ['asOf', 'customer', 'company', 'awb'],
    async run(q, c) {
      const asOf = q.to ? new Date(`${q.to}T23:59:59.999+05:30`) : new Date();
      const open = (await invoiceOutstanding(c.prisma, { customerId: q.customerId, companyId: q.companyId, invoiceDate: { lte: asOf } })).filter((o) => o.outstanding.gt(0));
      if (!open.length) return { columns: [C('AWB')], rows: [] };
      const awbs = awbList(q);
      const ships = await c.prisma.shipment.findMany({
        where: { AND: [c.scope, { invoiceId: { in: open.map((o) => o.id) } }, awbs?.length ? { awbNo: { in: awbs } } : {}] },
        include: { customer: { select: { code: true, name: true } }, invoice: { select: { id: true, invoiceNo: true, invoiceDate: true, taxableAmount: true } } },
        orderBy: [{ invoice: { invoiceDate: 'asc' } }, { awbNo: 'asc' }], take: c.limit,
      });
      const byId = new Map(open.map((o) => [o.id, o]));
      return {
        columns: [C('AWB'), C('Booking date'), C('Customer code'), C('Customer'), C('Destination'), C('Invoice no.'), C('Invoice date'), N('Age (days)', { noTotal: true }), N('AWB taxable'), N('Invoice total', { noTotal: true }), N('Invoice outstanding', { noTotal: true }), N('AWB share of outstanding')],
        rows: ships.map((s) => {
          const o = byId.get(s.invoiceId!)!;
          const base = D(s.invoice!.taxableAmount);
          const share = base.gt(0) ? money(o.outstanding.mul(s.taxableAmount).div(base)) : D(0);
          return [s.awbNo, day(s.bookingDate), s.customer.code, s.customer.name, s.destCountry, s.invoice!.invoiceNo, day(s.invoice!.invoiceDate), Math.floor((asOf.getTime() - s.invoice!.invoiceDate.getTime()) / 86_400_000), num(s.taxableAmount), num(o.total), Number(o.outstanding), Number(share)];
        }),
        note: "An invoice's unpaid amount is spread over its AWBs in proportion to each AWB's taxable value.",
      };
    },
  },
  {
    key: 'daily-receipt-sales', group: 'Accounts', title: 'Daily AWB, receipt & sales', itd: 'Daily AWB Receipt & Sales', perm: 'accounts:view',
    filters: ['dates', 'customer', 'hub', 'company'],
    async run(q, c) {
      need(q, 'from', 'to');
      const r = istRange(q.from!, q.to!);
      const [ships, receipts, invoices] = await Promise.all([
        c.prisma.shipment.findMany({ where: { AND: [shipWhere(q, c), { status: { not: 'CANCELLED' } }] }, select: { bookingDate: true, pieces: true, chargeableWeight: true, taxableAmount: true, paymentMode: true } }),
        c.prisma.receipt.findMany({ where: { receiptDate: r, customerId: q.customerId, companyId: q.companyId, status: 'ACTIVE' }, select: { receiptDate: true, amount: true, tdsAmount: true, mode: true } }),
        c.prisma.invoice.findMany({ where: { invoiceDate: r, customerId: q.customerId, companyId: q.companyId, status: 'FINAL' }, select: { invoiceDate: true, total: true } }),
      ]);
      const days = new Map<string, { awbs: number; pcs: number; wt: number; sale: number; cash: number; billed: number; rcCash: number; rcBank: number; tds: number }>();
      for (let t = new Date(`${q.from}T00:00:00Z`).getTime(); t <= new Date(`${q.to}T00:00:00Z`).getTime(); t += 86_400_000)
        days.set(new Date(t).toISOString().slice(0, 10), { awbs: 0, pcs: 0, wt: 0, sale: 0, cash: 0, billed: 0, rcCash: 0, rcBank: 0, tds: 0 });
      for (const s of ships) {
        const d = days.get(day(s.bookingDate));
        if (!d) continue;
        d.awbs += 1; d.pcs += s.pieces; d.wt += Number(s.chargeableWeight); d.sale += Number(s.taxableAmount);
        if (s.paymentMode === 'CASH') d.cash += Number(s.taxableAmount);
      }
      for (const i of invoices) { const d = days.get(day(i.invoiceDate)); if (d) d.billed += Number(i.total); }
      for (const x of receipts) {
        const d = days.get(day(x.receiptDate));
        if (!d) continue;
        if (x.mode === 'CASH') d.rcCash += Number(x.amount); else d.rcBank += Number(x.amount);
        d.tds += Number(x.tdsAmount);
      }
      const r2 = (n: number) => Math.round(n * 100) / 100;
      return {
        columns: [C('Date'), N('AWBs'), N('PCS'), N('Chg. wt'), N('Sales (taxable)'), N('Cash AWB sales'), N('Invoiced (incl. GST)'), N('Receipts cash'), N('Receipts bank / UPI'), N('TDS'), N('Total received')],
        rows: [...days.entries()].map(([d, x]) => [d, x.awbs, x.pcs, r2(x.wt), r2(x.sale), r2(x.cash), r2(x.billed), r2(x.rcCash), r2(x.rcBank), r2(x.tds), r2(x.rcCash + x.rcBank)]),
      };
    },
  },
  {
    key: 'not-inscan', group: 'Operations', title: 'Not in-scanned AWBs', itd: 'Not Inscan Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'service', 'vendor', 'hub', 'awb'],
    async run(q, c) {
      const rows = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere(q, c), { inScannedAt: null, status: { notIn: ['CANCELLED', 'DELIVERED', 'RTO'] } }] },
        include: SHIP_INCLUDE, orderBy: [{ bookingDate: 'asc' }], take: c.limit,
      });
      const now = Date.now();
      return {
        columns: [C('AWB'), C('Booking date'), N('Days since booking', { noTotal: true }), C('Customer code'), C('Customer'), C('Hub'), C('Service'), C('Shipper'), C('Shipper phone'), C('Consignee'), C('Destination'), C('Status'), N('PCS'), N('Actual wt')],
        rows: rows.map((s) => [s.awbNo, day(s.bookingDate), Math.floor((now - s.bookingDate.getTime()) / 86_400_000), s.customer.code, s.customer.name, s.hub?.code ?? '', s.service.code, addr(s.shipper).name ?? '', addr(s.shipper).phone ?? '', addr(s.consignee).name ?? '', s.destCountry, s.status, s.pieces, num(s.actualWeight)]),
      };
    },
  },
  {
    key: 'split-awb', group: 'Operations', title: 'Split AWBs', itd: 'Split AWB Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'hub', 'awb', 'manifest', 'dest'],
    options: [{ key: 'byManifestDate', label: 'Dates are manifest dates' }, { key: 'unbagged', label: 'Only parts not bagged yet' }],
    async run(q, c) {
      const byManifest = q.opts.has('byManifestDate');
      const awbs = awbList(q);
      const mf = q.manifest?.toUpperCase();
      const dest = q.dest?.trim();
      const rows = await c.prisma.shipmentPart.findMany({
        where: {
          AND: [
            { shipment: shipWhere({ ...q, awb: undefined }, c, byManifest ? null : 'bookingDate') },
            awbs?.length ? { OR: [{ pcNo: { in: awbs } }, { forwardingNo: { in: awbs } }, { shipment: { OR: [{ awbNo: { in: awbs } }, { forwardingNo: { in: awbs } }] } }] } : {},
            byManifest && q.from && q.to ? { bag: { manifest: { manifestDate: istRange(q.from, q.to) } } } : {},
            mf ? { bag: { manifest: { OR: [{ manifestNo: mf }, { runNo: q.manifest }, { runNo: mf }] } } } : {},
            dest ? { shipment: { OR: [{ destCountry: dest.toUpperCase() }, { destCity: { in: [dest, dest.toUpperCase(), dest.toLowerCase(), dest[0].toUpperCase() + dest.slice(1).toLowerCase()] } }] } } : {},
            q.opts.has('unbagged') ? { bagId: null } : {},
          ],
        },
        include: {
          shipment: { include: { hub: { select: { code: true } } } },
          bag: { select: { bagNo: true, manifest: { select: { manifestNo: true, runNo: true, manifestDate: true } } } },
        },
        orderBy: [{ shipment: { bookingDate: 'asc' } }, { pcNo: 'asc' }],
        take: c.limit,
      });
      return {
        columns: [C('Part no.'), C('Master AWB no.'), C('Run no.'), C('Manifest no.'), C('Manifest date'), C('Booking date'), C('Origin'), C('Consignor'), C('Consignee'), C('Consignee city'), C('Consignee zip'), C('Destination'), N('PCS'), N('Weight'), C('Bag no.'), ...(c.cost ? [C('Forwarding no.')] : []), C('Status')],
        rows: rows.map((p) => {
          const s = p.shipment;
          const m = p.bag?.manifest;
          return [p.pcNo, s.awbNo, m?.runNo ?? '', m?.manifestNo ?? '', day(m?.manifestDate), day(s.bookingDate), s.hub?.code ?? '', addr(s.shipper).name ?? '', addr(s.consignee).name ?? '', s.destCity ?? addr(s.consignee).city ?? '', s.destPincode ?? addr(s.consignee).pincode ?? '', s.destCountry, p.pieces, num(p.weight), p.bag?.bagNo ?? '', ...(c.cost ? [p.forwardingNo ?? s.forwardingNo ?? ''] : []), s.status];
        }),
      };
    },
  },
  {
    key: 'undelivered', group: 'Operations', title: 'Undelivered AWBs', itd: 'Undelivered Report', perm: 'reports:view',
    filters: ['dates', 'customer', 'service', 'vendor', 'hub', 'awb'],
    async run(q, c) {
      const rows = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere(q, c), { status: { notIn: ['CANCELLED', 'DELIVERED', 'RTO'] } }] },
        include: { ...SHIP_INCLUDE, events: { orderBy: { eventAt: 'desc' }, take: 1, select: { eventAt: true, description: true, location: true } } },
        orderBy: [{ bookingDate: 'asc' }], take: c.limit,
      });
      const now = Date.now();
      return {
        columns: [C('AWB'), C('Booking date'), N('Days since booking', { noTotal: true }), C('Customer'), C('Service'), ...(c.cost ? [C('Vendor'), C('Forwarding no.')] : []), C('Consignee'), C('Destination'), C('Status'), C('Last update'), C('Last update at'), C('Location'), C('Expected delivery'), C('EDD crossed')],
        rows: rows.map((s) => {
          const e = s.events[0];
          const late = s.expectedDeliveryAt && s.expectedDeliveryAt.getTime() < now;
          return [s.awbNo, day(s.bookingDate), Math.floor((now - s.bookingDate.getTime()) / 86_400_000), s.customer.name, s.service.code, ...(c.cost ? [s.service.vendor?.code ?? '', s.forwardingNo ?? ''] : []), addr(s.consignee).name ?? '', `${s.destCity ?? ''} ${s.destCountry}`.trim(), s.status, e?.description ?? '', dt(e?.eventAt), e?.location ?? '', day(s.expectedDeliveryAt), late ? 'Yes' : ''];
        }),
      };
    },
  },

  // ---------- Operations
  {
    key: 'unmanifested', group: 'Operations', title: 'Unmanifested AWBs', itd: 'Unmanifested AWB', perm: 'reports:view',
    filters: ['dates', 'customer', 'service', 'vendor', 'hub', 'awb'],
    options: [{ key: 'onlyInscanned', label: 'Only in-scanned AWBs' }],
    async run(q, c) {
      const rows = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere(q, c), { status: { notIn: ['CANCELLED', 'DELIVERED', 'RTO'] } }, UNMANIFESTED, q.opts.has('onlyInscanned') ? { inScannedAt: { not: null } } : {}] },
        include: { ...SHIP_INCLUDE, bag: { select: { bagNo: true } } }, orderBy: [{ bookingDate: 'asc' }], take: c.limit,
      });
      return {
        columns: [C('AWB'), C('Booking date'), C('Customer'), C('Service'), C('Shipper'), C('Consignee'), C('Destination'), C('In-scan date'), C('Status'), C('Bag'), C('Forwarding no.'), N('PCS'), N('Actual wt'), N('Chg. wt')],
        rows: rows.map((s) => [s.awbNo, day(s.bookingDate), s.customer.name, s.service.code, addr(s.shipper).name ?? '', addr(s.consignee).name ?? '', s.destCountry, day(s.inScannedAt), s.status, s.bag?.bagNo ?? '', s.forwardingNo ?? '', s.pieces, num(s.actualWeight), num(s.chargeableWeight)]),
      };
    },
  },
  {
    key: 'detail-manifest', group: 'Operations', title: 'Detail manifest', itd: 'Detail Manifest', perm: 'manifest:view',
    filters: ['dates', 'hub', 'vendor', 'customer', 'awb'],
    async run(q, c) {
      need(q, 'from', 'to');
      const rows = await c.prisma.shipment.findMany({
        where: { AND: [shipWhere({ ...q, vendorId: undefined, hubId: undefined }, c, null), { bag: { manifest: { createdAt: istRange(q.from!, q.to!), hubId: q.hubId, vendorId: q.vendorId } } }] },
        include: { ...SHIP_INCLUDE, bag: { select: { bagNo: true, manifest: { include: { hub: { select: { code: true } }, vendor: { select: { code: true } } } } } } },
        orderBy: [{ bagId: 'asc' }, { awbNo: 'asc' }], take: c.limit,
      });
      return {
        columns: [C('Manifest no.'), C('Manifest date'), C('Hub'), C('Vendor'), C('Mode'), C('Flight'), C('MAWB'), C('Run no.'), C('Status'), C('Bag no.'), C('AWB'), C('Booking date'), C('Customer'), C('Consignee'), C('Destination'), C('Forwarding no.'), N('PCS'), N('Actual wt'), N('Chg. wt')],
        rows: rows.map((s) => {
          const m = s.bag!.manifest!;
          return [m.manifestNo, day(m.createdAt), m.hub.code, m.vendor.code, m.mode, m.flightNo ?? '', m.mawbNo ?? '', m.runNo ?? '', m.status, s.bag!.bagNo, s.awbNo, day(s.bookingDate), s.customer.name, addr(s.consignee).name ?? '', s.destCountry, s.forwardingNo ?? '', s.pieces, num(s.actualWeight), num(s.chargeableWeight)];
        }),
      };
    },
  },
  {
    key: 'detail-drs', group: 'Operations', title: 'Detail DRS (delivery run sheet)', itd: 'Detail DRS', perm: 'drs:view',
    filters: ['dates', 'hub', 'customer', 'awb'],
    async run(q, c) {
      need(q, 'from', 'to');
      const items = await c.prisma.drsItem.findMany({
        where: { drs: { date: istRange(q.from!, q.to!), hubId: q.hubId }, shipment: shipWhere({ ...q, hubId: undefined }, c, null) },
        include: { drs: { include: { hub: { select: { code: true } }, deliveryBoy: { select: { name: true } } } }, shipment: { select: { awbNo: true, bookingDate: true, inScannedAt: true, pieces: true, chargeableWeight: true, status: true, deliveredAt: true, customer: { select: { name: true } } } } },
        orderBy: [{ drs: { drsNo: 'asc' } }], take: c.limit,
      });
      return {
        columns: [C('DRS no.'), C('Hub'), C('DRS date'), C('Vehicle no.'), C('Delivery boy'), C('DRS status'), C('AWB'), C('Customer'), C('Booking date'), C('In-scan date'), C('Result'), C('Undelivered reason'), C('Delivery date/time'), N('Boxes'), N('Weight'), C('Receiver'), C('Relation')],
        rows: items.map((i) => [i.drs.drsNo, i.drs.hub.code, day(i.drs.date), i.drs.vehicleNo ?? '', i.drs.deliveryBoy.name, i.drs.status, i.shipment.awbNo, i.shipment.customer.name, day(i.shipment.bookingDate), day(i.shipment.inScannedAt), i.result, i.reason ?? '', dt(i.resultAt ?? i.shipment.deliveredAt), i.shipment.pieces, num(i.shipment.chargeableWeight), i.receiverName ?? '', i.relation ?? '']),
      };
    },
  },
  {
    key: 'pickup-report', group: 'Operations', title: 'Pickup report', itd: 'Pickup Report', perm: 'pickup:view',
    filters: ['dates', 'hub', 'customer'],
    async run(q, c) {
      need(q, 'from', 'to');
      const hubIds = c.u.permissions.includes('*') || !c.u.hubIds.length ? undefined : c.u.hubIds;
      const rows = await c.prisma.pickupRequest.findMany({
        where: { pickupDate: istRange(q.from!, q.to!), customerId: q.customerId, hubId: q.hubId ?? (hubIds ? { in: hubIds } : undefined) },
        include: { customer: { select: { code: true, name: true } }, hub: { select: { code: true } }, pickupSheet: { include: { assignedTo: { select: { name: true } } } }, shipments: { where: { status: { not: 'CANCELLED' } }, select: { awbNo: true, pieces: true, actualWeight: true, volumetricWeight: true, taxableAmount: true } } },
        orderBy: [{ pickupDate: 'asc' }, { pickupNo: 'asc' }], take: c.limit,
      });
      const names = await userNames(c.prisma, rows.map((r) => r.createdById));
      return {
        columns: [C('Pickup no.'), C('Call date/time'), C('Customer'), C('Contact'), C('Phone'), C('City'), C('Hub'), C('Pickup date'), C('Slot'), C('Status'), C('Reason'), C('Sheet no.'), C('Pickup boy'), C('Controller'), C('Picked at'), N('PCS asked'), N('Weight asked'), N('AWBs received'), N('PCS received'), N('Diff in PCS'), N('Actual wt'), N('Vol. wt'), N('Amount'), C('AWB numbers')],
        rows: rows.map((p) => {
          const pcs = p.shipments.reduce((s, x) => s + x.pieces, 0);
          return [p.pickupNo, dt(p.createdAt), p.customer.name, p.contactName, p.phone, addr(p.address).city ?? '', p.hub.code, day(p.pickupDate), p.timeSlot ?? '', p.status, p.statusReason ?? '', p.pickupSheet?.sheetNo ?? '', p.pickupSheet?.assignedTo.name ?? '', p.createdById ? names.get(p.createdById) ?? '' : 'Portal', dt(p.pickedAt), p.pieces, num(p.weight), p.shipments.length, pcs, pcs - p.pieces,
            Math.round(p.shipments.reduce((s, x) => s + Number(x.actualWeight), 0) * 1000) / 1000, Math.round(p.shipments.reduce((s, x) => s + Number(x.volumetricWeight), 0) * 1000) / 1000, Math.round(p.shipments.reduce((s, x) => s + Number(x.taxableAmount), 0) * 100) / 100, p.shipments.map((x) => x.awbNo).join(' ')];
        }),
      };
    },
  },
  {
    key: 'portal-dashboard', group: 'Operations', title: 'Customer portal usage', itd: 'Customer Dashboard', perm: 'customers:view',
    filters: ['dates', 'customer'],
    async run(q, c) {
      const users = await c.prisma.user.findMany({ where: { customerId: q.customerId ?? { not: null } }, include: { customer: { select: { code: true, name: true } } }, orderBy: { email: 'asc' } });
      const range = q.from && q.to ? istRange(q.from, q.to) : undefined;
      const ids = users.map((x) => x.id);
      const [awbs, tms] = await Promise.all([
        c.prisma.shipment.groupBy({ by: ['createdById'], where: { createdById: { in: ids }, createdAt: range }, _count: { _all: true } }),
        c.prisma.transferManifest.groupBy({ by: ['createdById'], where: { createdById: { in: ids }, createdAt: range }, _count: { _all: true } }),
      ]);
      const count = (g: { createdById: string | null; _count: { _all: number } }[], id: string) => g.find((x) => x.createdById === id)?._count._all ?? 0;
      return {
        columns: [C('Customer code'), C('Customer'), C('Login name'), C('Email'), C('Active'), N('AWBs added'), N('Transfer manifests added'), C('Last active')],
        rows: users.map((x) => [x.customer!.code, x.customer!.name, x.name, x.email, x.active ? 'Yes' : 'No', count(awbs, x.id), count(tms, x.id), dt(x.lastLoginAt)]),
      };
    },
  },
];

export const FIXED_REPORTS = DEFS;
const MAX_SCREEN = 5000;
const MAX_EXPORT = 50_000;

@Injectable()
export class FixedReportsService {
  constructor(private readonly prisma: PrismaService) {}

  list(u: AuthUser) {
    return DEFS.filter((d) => hasPermission(u.permissions, d.perm)).map(({ key, group, title, itd, filters, options }) => ({ key, group, title, itd, filters, options: options ?? [] }));
  }

  async run(key: string, raw: z.infer<typeof Query>, u: AuthUser, exportAll = false) {
    const d = DEFS.find((x) => x.key === key);
    if (!d) throw new NotFoundException('Report not found');
    if (!hasPermission(u.permissions, d.perm)) throw new ForbiddenException(`This report needs ${d.perm}`);
    if (raw.from && raw.to && raw.from > raw.to) throw new BadRequestException('From date is after the to date');
    const scope: Prisma.ShipmentWhereInput = u.permissions.includes('*') || u.hubIds.length === 0 ? {} : { OR: [{ hubId: { in: u.hubIds } }, { hubId: null }] };
    const limit = exportAll ? MAX_EXPORT : MAX_SCREEN;
    const q: Q = { ...raw, opts: new Set((raw.options ?? '').split(',').filter(Boolean)) };
    const out = await d.run(q, { prisma: this.prisma, u, scope, cost: hasPermission(u.permissions, 'awb.vendor:view'), limit });
    const totals = out.columns.map((col, j) => (col.num && !col.noTotal ? Math.round(out.rows.reduce((s, r) => s + (Number(r[j]) || 0), 0) * 1000) / 1000 : null));
    return { key, title: d.title, ...out, totals, truncated: out.rows.length >= limit };
  }
}

@Controller('fixed-reports')
export class FixedReportsController {
  constructor(private readonly svc: FixedReportsService) {}

  @Get() @RequirePermission('reports:view')
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Get(':key') @RequirePermission('reports:view')
  run(@Param('key') key: string, @ZodQuery(Query) q: z.infer<typeof Query>, @CurrentUser() u: AuthUser) { return this.svc.run(key, q, u); }

  @Get(':key/export.csv') @RequirePermission('reports:export')
  async csv(@Param('key') key: string, @ZodQuery(Query) q: z.infer<typeof Query>, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const out = await this.svc.run(key, q, u, true);
    const line = (cells: unknown[]) => cells.map(csvCell).join(',');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${key}.csv"`);
    const body = [line(out.columns.map((c) => c.label)), ...out.rows.map(line)];
    if (out.totals.some((t) => t !== null)) body.push(line(out.totals.map((t, i) => (i === 0 && t === null ? 'Total' : t ?? ''))));
    res.send('\uFEFF' + body.join('\r\n'));
  }
}

@Module({ providers: [FixedReportsService], controllers: [FixedReportsController] })
export class FixedReportsModule {}
