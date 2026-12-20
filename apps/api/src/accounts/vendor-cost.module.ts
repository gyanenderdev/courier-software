import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { csvCell, csvObjects } from '../common/csv';
import { D, money } from '../common/money';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Db = Pick<PrismaService, 'shipment'> | Prisma.TransactionClient;
export type VendorCharge = { name: string; amount: number };

const ChargeSchema = z.object({ name: z.string().trim().min(1).max(40), amount: z.coerce.number().min(-1_000_000).max(10_000_000) });
const VendorCostSchema = z.object({
  vendorWeight: z.coerce.number().min(0).max(100_000).nullish(),
  /** Empty list clears the actual cost; profit then uses the rate-card purchase cost. */
  charges: z.array(ChargeSchema).max(20),
});
const ImportSchema = z.object({ csv: z.string().min(1).max(5_000_000), dryRun: z.boolean().default(false) });
const RangeQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  customerId: z.string().optional(),
  vendorId: z.string().optional(),
});
const ProfitQuery = RangeQuery.extend({ lossOnly: z.enum(['true', 'false']).optional() });
const WeightQuery = RangeQuery.extend({ minDiff: z.coerce.number().min(0).default(0.01) });

/** CSV columns read as vendor charges; anything else is ignored. */
const CHARGE_COLUMNS: [string[], string][] = [
  [['freight', 'basic', 'base'], 'Freight'],
  [['fsc', 'fuel', 'fuel surcharge'], 'Fuel surcharge'],
  [['oda', 'remote', 'remote area'], 'ODA / remote area'],
  [['duty', 'duties', 'tax'], 'Duty & tax'],
  [['other', 'others', 'other charges'], 'Other charges'],
];

/** Saves the actual vendor weight and charges of one AWB. Charges [] clears them. */
export async function setVendorCost(db: Db, shipmentId: string, v: { weight?: number | null; charges: VendorCharge[]; source: string }) {
  const total = v.charges.reduce((s, c) => s.add(c.amount), D(0));
  return db.shipment.update({
    where: { id: shipmentId },
    data: v.charges.length
      ? { vendorWeight: v.weight ?? null, vendorCharges: v.charges as unknown as Prisma.InputJsonValue, vendorCost: money(total), vendorCostSource: v.source, vendorCostAt: new Date() }
      : { vendorWeight: v.weight ?? null, vendorCharges: Prisma.DbNull, vendorCost: null, vendorCostSource: null, vendorCostAt: null },
  });
}

/**
 * Vendor bills are the final word on cost: each AWB's actual cost becomes the
 * sum of its lines on active bills (weight = the highest billed weight). When
 * its last bill is cancelled, a cost that came from bills is cleared; costs
 * entered by hand or imported are kept.
 */
export async function syncVendorCostFromBills(db: Prisma.TransactionClient | PrismaService, shipmentIds: string[]) {
  for (const id of [...new Set(shipmentIds)]) {
    const lines = await db.purchaseBillLine.findMany({ where: { shipmentId: id, bill: { status: 'ACTIVE' } }, include: { bill: { select: { billNo: true } } } });
    if (lines.length) {
      const weight = lines.reduce<number | null>((m, l) => (l.billedWeight === null ? m : Math.max(m ?? 0, Number(l.billedWeight))), null);
      await setVendorCost(db, id, { weight, charges: lines.map((l) => ({ name: `Bill ${l.bill.billNo}`, amount: Number(l.billedAmount) })), source: 'BILL' });
    } else {
      const s = await db.shipment.findUnique({ where: { id }, select: { vendorCostSource: true } });
      if (s?.vendorCostSource === 'BILL') await setVendorCost(db, id, { weight: null, charges: [], source: 'BILL' });
    }
  }
}

/** Actual cost if known, else the rate-card purchase cost, else null. */
export const costOf = (s: { vendorCost?: unknown; purchaseAmount?: unknown }) =>
  s.vendorCost !== null && s.vendorCost !== undefined ? D(s.vendorCost as any) : s.purchaseAmount !== null && s.purchaseAmount !== undefined ? D(s.purchaseAmount as any) : null;

const endOfDay = (d: Date) => new Date(d.getTime() + 86_399_999);
const day = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
const sendCsv = (res: Response, name: string, head: string[], rows: unknown[][]) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send('\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n'));
};

@Controller()
export class VendorCostController {
  constructor(private readonly prisma: PrismaService) {}

  private rangeWhere(q: z.infer<typeof RangeQuery>): Prisma.ShipmentWhereInput {
    return {
      status: { not: 'CANCELLED' },
      bookingDate: { gte: q.from, lte: q.to ? endOfDay(q.to) : undefined },
      customerId: q.customerId,
      service: q.vendorId ? { vendorId: q.vendorId } : undefined,
    };
  }

  @Put('shipments/:id/vendor-cost')
  @RequirePermission('awb.vendor:edit')
  async save(@Param('id') id: string, @ZodBody(VendorCostSchema) b: z.infer<typeof VendorCostSchema>, @CurrentUser() u: AuthUser) {
    const s = await this.prisma.shipment.findFirst({ where: { OR: [{ id }, { awbNo: id.toUpperCase() }] }, select: { id: true, vendorCost: true, vendorWeight: true } });
    if (!s) throw new NotFoundException('Shipment not found');
    const out = await setVendorCost(this.prisma, s.id, { weight: b.vendorWeight, charges: b.charges, source: 'MANUAL' });
    await audit(this.prisma, u.id, 'shipment', s.id, 'vendor_cost', { before: { cost: s.vendorCost, weight: s.vendorWeight }, after: { cost: out.vendorCost, weight: out.vendorWeight } });
    return { vendorWeight: out.vendorWeight, vendorCharges: out.vendorCharges, vendorCost: out.vendorCost, vendorCostSource: out.vendorCostSource, vendorCostAt: out.vendorCostAt };
  }

  /**
   * Bulk actual cost from the vendor's AWB-wise sheet. Columns: awb (our AWB or
   * forwarding no.), weight, and freight / fsc / oda / duty / other, or one amount column.
   */
  @Post('purchase/vendor-costs/import')
  @RequirePermission('purchase:import')
  async import(@ZodBody(ImportSchema) b: z.infer<typeof ImportSchema>, @CurrentUser() u: AuthUser) {
    const rows = csvObjects(b.csv);
    if (!rows.length) throw new BadRequestException('CSV has no data rows');
    if (rows.length > 5000) throw new BadRequestException('Max 5000 rows per import');
    const refs = rows.map((r) => (r.awb ?? r['awb no'] ?? r.ref ?? r['forwarding no'] ?? '').trim().toUpperCase()).filter(Boolean);
    const ships = await this.prisma.shipment.findMany({
      where: { OR: [{ awbNo: { in: refs } }, { forwardingNo: { in: refs } }] },
      select: { id: true, awbNo: true, forwardingNo: true, status: true },
    });
    const byRef = new Map<string, (typeof ships)[number]>();
    ships.forEach((s) => {
      byRef.set(s.awbNo.toUpperCase(), s);
      if (s.forwardingNo) byRef.set(s.forwardingNo.toUpperCase(), s);
    });
    const results: { row: number; ok: boolean; awbNo?: string; cost?: string; error?: string }[] = [];
    for (const [i, r] of rows.entries()) {
      const row = i + 2;
      const ref = (r.awb ?? r['awb no'] ?? r.ref ?? r['forwarding no'] ?? '').trim().toUpperCase();
      try {
        if (!ref) throw new Error('awb column is empty');
        const s = byRef.get(ref);
        if (!s) throw new Error(`AWB ${ref} not found`);
        if (s.status === 'CANCELLED') throw new Error(`AWB ${s.awbNo} is cancelled`);
        const num = (v: string | undefined, col: string) => {
          if (v === undefined || v.trim() === '') return undefined;
          const n = Number(v.replace(/,/g, ''));
          if (!Number.isFinite(n)) throw new Error(`${col} "${v}" is not a number`);
          return n;
        };
        const charges: VendorCharge[] = [];
        for (const [cols, name] of CHARGE_COLUMNS) {
          const col = cols.find((c) => r[c] !== undefined && r[c].trim() !== '');
          const n = col ? num(r[col], col) : undefined;
          if (n) charges.push({ name, amount: n });
        }
        if (!charges.length) {
          const n = num(r.amount ?? r.total, 'amount');
          if (n === undefined) throw new Error('No charge columns (freight, fsc, oda, duty, other or amount)');
          charges.push({ name: 'Freight', amount: n });
        }
        const weight = num(r.weight ?? r['billed weight'] ?? r['charged weight'], 'weight');
        const total = money(charges.reduce((t, c) => t.add(c.amount), D(0)));
        if (!b.dryRun) await setVendorCost(this.prisma, s.id, { weight, charges, source: 'IMPORT' });
        results.push({ row, ok: true, awbNo: s.awbNo, cost: total.toFixed(2) });
      } catch (e) {
        results.push({ row, ok: false, error: (e as Error).message });
      }
    }
    const ok = results.filter((x) => x.ok).length;
    if (!b.dryRun && ok) await audit(this.prisma, u.id, 'vendor_cost_import', 'bulk', 'import', { rows: rows.length, ok });
    return { total: rows.length, ok, failed: rows.length - ok, dryRun: b.dryRun, results };
  }

  // ---------- AWB-wise profit ----------

  private async profit(q: z.infer<typeof ProfitQuery>) {
    const ships = await this.prisma.shipment.findMany({
      where: this.rangeWhere(q),
      orderBy: { bookingDate: 'asc' },
      take: 20_000,
      select: {
        id: true, awbNo: true, bookingDate: true, destCountry: true, chargeableWeight: true, vendorWeight: true, taxableAmount: true, purchaseAmount: true, vendorCost: true, vendorCostSource: true,
        customer: { select: { code: true, name: true } }, service: { select: { code: true, vendor: { select: { code: true } } } },
      },
    });
    const rows = ships.map((s) => {
      const cost = costOf(s);
      const profit = cost ? money(D(s.taxableAmount).sub(cost)) : null;
      return {
        id: s.id, awbNo: s.awbNo, bookingDate: s.bookingDate, customer: s.customer.code, service: s.service.code, vendor: s.service.vendor?.code ?? '', dest: s.destCountry,
        weight: s.chargeableWeight, vendorWeight: s.vendorWeight, sale: s.taxableAmount, cost: cost ? money(cost) : null,
        costFrom: s.vendorCost !== null ? (s.vendorCostSource ?? 'MANUAL') : s.purchaseAmount !== null ? 'RATE' : 'NONE',
        profit, marginPct: profit && D(s.taxableAmount).gt(0) ? profit.div(s.taxableAmount).mul(100).toDecimalPlaces(1) : null,
      };
    });
    const shown = q.lossOnly === 'true' ? rows.filter((r) => r.profit && r.profit.lt(0)) : rows;
    const sum = (k: 'sale' | 'cost' | 'profit') => money(shown.reduce((t, r) => t.add((r[k] as any) ?? 0), D(0)));
    const sale = sum('sale');
    const profit = sum('profit');
    return {
      rows: shown,
      total: {
        awbs: shown.length, sale, cost: sum('cost'), profit, marginPct: sale.gt(0) ? profit.div(sale).mul(100).toDecimalPlaces(1) : D(0),
        loss: shown.filter((r) => r.profit?.lt(0)).length, noCost: shown.filter((r) => r.cost === null).length, actual: shown.filter((r) => r.costFrom !== 'RATE' && r.costFrom !== 'NONE').length,
      },
    };
  }

  @Get('reports/awb-profit') @RequirePermission('reports:profitability')
  awbProfit(@ZodQuery(ProfitQuery) q: z.infer<typeof ProfitQuery>) {
    return this.profit(q);
  }

  @Get('reports/awb-profit.csv') @RequirePermission('reports:profitability')
  async awbProfitCsv(@ZodQuery(ProfitQuery) q: z.infer<typeof ProfitQuery>, @Res() res: Response) {
    const r = await this.profit(q);
    sendCsv(res, 'awb-profit.csv', ['AWB', 'Date', 'Customer', 'Service', 'Vendor', 'Dest', 'Chg wt', 'Vendor wt', 'Sale', 'Cost', 'Cost from', 'Profit', 'Margin %'],
      r.rows.map((x) => [x.awbNo, day(x.bookingDate), x.customer, x.service, x.vendor, x.dest, x.weight, x.vendorWeight ?? '', x.sale, x.cost ?? '', x.costFrom, x.profit ?? '', x.marginPct ?? '']));
  }

  // ---------- weight difference ----------

  private async weightDiff(q: z.infer<typeof WeightQuery>) {
    const ships = await this.prisma.shipment.findMany({
      where: {
        ...this.rangeWhere(q),
        OR: [{ vendorWeight: { not: null } }, { billLines: { some: { billedWeight: { not: null }, bill: { status: 'ACTIVE' } } } }],
      },
      orderBy: { bookingDate: 'asc' },
      take: 20_000,
      select: {
        id: true, awbNo: true, bookingDate: true, destCountry: true, chargeableWeight: true, inScanWeight: true, vendorWeight: true, taxableAmount: true, invoiceId: true,
        customer: { select: { code: true } }, service: { select: { code: true, vendor: { select: { code: true } } } },
        billLines: { where: { billedWeight: { not: null }, bill: { status: 'ACTIVE' } }, select: { billedWeight: true, bill: { select: { billNo: true } } }, take: 1 },
      },
    });
    const rows = ships
      .map((s) => {
        const vw = s.vendorWeight ?? s.billLines[0]?.billedWeight ?? null;
        const diff = vw === null ? null : D(vw).sub(s.chargeableWeight).toDecimalPlaces(3);
        return {
          id: s.id, awbNo: s.awbNo, bookingDate: s.bookingDate, customer: s.customer.code, service: s.service.code, vendor: s.service.vendor?.code ?? '', dest: s.destCountry,
          ourWeight: s.chargeableWeight, scaleWeight: s.inScanWeight, vendorWeight: vw, diff, billNo: s.billLines[0]?.bill.billNo ?? null, invoiced: !!s.invoiceId, sale: s.taxableAmount,
        };
      })
      .filter((r) => r.diff !== null && r.diff.abs().gte(q.minDiff));
    return {
      rows,
      total: {
        awbs: rows.length,
        heavier: rows.filter((r) => r.diff!.gt(0)).length,
        lighter: rows.filter((r) => r.diff!.lt(0)).length,
        extraKg: rows.reduce((t, r) => (r.diff!.gt(0) ? t.add(r.diff!) : t), D(0)).toDecimalPlaces(3),
      },
    };
  }

  @Get('reports/weight-difference') @RequirePermission('purchase:view')
  weight(@ZodQuery(WeightQuery) q: z.infer<typeof WeightQuery>) {
    return this.weightDiff(q);
  }

  @Get('reports/weight-difference.csv') @RequirePermission('purchase:view')
  async weightCsv(@ZodQuery(WeightQuery) q: z.infer<typeof WeightQuery>, @Res() res: Response) {
    const r = await this.weightDiff(q);
    sendCsv(res, 'weight-difference.csv', ['AWB', 'Date', 'Customer', 'Service', 'Vendor', 'Dest', 'Our chg wt', 'Scale wt', 'Vendor wt', 'Difference kg', 'Vendor bill', 'Invoiced'],
      r.rows.map((x) => [x.awbNo, day(x.bookingDate), x.customer, x.service, x.vendor, x.dest, x.ourWeight, x.scaleWeight ?? '', x.vendorWeight, x.diff, x.billNo ?? '', x.invoiced ? 'Yes' : 'No']));
  }

  // ---------- purchase unbilled (vendor has not billed yet) ----------

  private async unbilled(q: z.infer<typeof RangeQuery>) {
    const ships = await this.prisma.shipment.findMany({
      where: { ...this.rangeWhere(q), billLines: { none: { bill: { status: 'ACTIVE' } } } },
      orderBy: { bookingDate: 'asc' },
      take: 20_000,
      select: {
        id: true, awbNo: true, forwardingNo: true, bookingDate: true, destCountry: true, chargeableWeight: true, purchaseAmount: true, vendorCost: true,
        customer: { select: { code: true } }, service: { select: { code: true, vendor: { select: { id: true, code: true, name: true } } } },
      },
    });
    const rows = ships.map((s) => ({
      id: s.id, awbNo: s.awbNo, forwardingNo: s.forwardingNo, bookingDate: s.bookingDate, customer: s.customer.code, service: s.service.code,
      vendorId: s.service.vendor?.id ?? '', vendor: s.service.vendor?.code ?? '', dest: s.destCountry, weight: s.chargeableWeight, expected: costOf(s) ? money(costOf(s)!) : null,
    }));
    const byVendor = new Map<string, { vendorId: string; vendor: string; name: string; awbs: number; weight: Prisma.Decimal; expected: Prisma.Decimal; noCost: number; oldest: Date }>();
    ships.forEach((s, i) => {
      const v = s.service.vendor;
      if (!v) return;
      const g = byVendor.get(v.id) ?? { vendorId: v.id, vendor: v.code, name: v.name, awbs: 0, weight: D(0), expected: D(0), noCost: 0, oldest: s.bookingDate };
      g.awbs++;
      g.weight = g.weight.add(s.chargeableWeight);
      if (rows[i].expected) g.expected = g.expected.add(rows[i].expected!);
      else g.noCost++;
      byVendor.set(v.id, g);
    });
    const vendors = [...byVendor.values()].map((g) => ({ ...g, weight: g.weight.toDecimalPlaces(3), expected: money(g.expected) }));
    return { vendors, rows, total: { awbs: rows.length, expected: money(vendors.reduce((t, v) => t.add(v.expected), D(0))) } };
  }

  @Get('reports/purchase-unbilled') @RequirePermission('purchase:view')
  purchaseUnbilled(@ZodQuery(RangeQuery) q: z.infer<typeof RangeQuery>) {
    return this.unbilled(q);
  }

  @Get('reports/purchase-unbilled.csv') @RequirePermission('purchase:view')
  async purchaseUnbilledCsv(@ZodQuery(RangeQuery) q: z.infer<typeof RangeQuery>, @Res() res: Response) {
    const r = await this.unbilled(q);
    sendCsv(res, 'purchase-unbilled.csv', ['AWB', 'Forwarding no', 'Date', 'Customer', 'Service', 'Vendor', 'Dest', 'Chg wt', 'Expected cost'],
      r.rows.map((x) => [x.awbNo, x.forwardingNo ?? '', day(x.bookingDate), x.customer, x.service, x.vendor, x.dest, x.weight, x.expected ?? '']));
  }
}

@Module({ controllers: [VendorCostController] })
export class VendorCostModule {}
