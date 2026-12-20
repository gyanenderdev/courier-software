/**
 * Rule masters (ITD TAT, Service mapping, Vendor mapping, Rate modifier) applied to an AWB.
 * A rule field that is empty matches anything; every field that is set must match.
 * When several rules match, the one with the most fields set wins (TAT, vendor mapping).
 */
import { BadRequestException, Injectable } from '@nestjs/common';
import { D, Decimal, money } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

export interface RuleContext {
  at: Date;
  customerId?: string;
  serviceId?: string;
  vendorId?: string;
  productCode?: string | null;
  originHubId?: string | null;
  destCountry?: string;
  destPincode?: string | null;
  destOda?: boolean;
  pieces?: number;
  actualWeight?: number;
  chargeableWeight?: number;
  declaredValue?: number;
  contents?: string | null;
  docType?: string;
  /** per-box weight and longest side, for per-box limits */
  boxes?: { weight: number; maxSide: number }[];
}

type Rule = { id: string; name: string; data: Record<string, any> };

/** IST calendar day, YYYY-MM-DD. */
export const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const inRange = (v: number | undefined, min: unknown, max: unknown) =>
  (min === undefined || (v !== undefined && v >= Number(min))) && (max === undefined || (v !== undefined && v <= Number(max)));

/** Pure: does a rule match, and how specific is it (number of conditions set)? */
export function matchRule(data: Record<string, any>, ctx: RuleContext, extra: { productId?: string | null; destZoneIds?: string[] } = {}): number | null {
  let score = 0;
  const eq = (key: string, value: string | null | undefined) => {
    if (data[key] === undefined || data[key] === null || data[key] === '') return true;
    score++;
    return data[key] === value;
  };
  const day = istDay(ctx.at);
  if (data.from && day < data.from) return null;
  if (data.till && day > data.till) return null;
  if (!eq('customer', ctx.customerId)) return null;
  if (!eq('service', ctx.serviceId)) return null;
  if (!eq('vendor', ctx.vendorId)) return null;
  if (!eq('product', extra.productId ?? null)) return null;
  if (!eq('originHub', ctx.originHubId ?? null)) return null;
  if (data.destZone) {
    score++;
    if (!extra.destZoneIds?.includes(data.destZone)) return null;
  }
  if (Array.isArray(data.destCountries) && data.destCountries.length) {
    score++;
    if (!ctx.destCountry || !data.destCountries.includes(ctx.destCountry.toUpperCase())) return null;
  }
  if (Array.isArray(data.destPincodes) && data.destPincodes.length) {
    score++;
    if (!ctx.destPincode || !data.destPincodes.includes(ctx.destPincode.toUpperCase())) return null;
  }
  if (Array.isArray(data.contents) && data.contents.length) {
    score++;
    const c = (ctx.contents ?? '').toUpperCase();
    if (!data.contents.some((w: string) => c.includes(w))) return null;
  }
  if (data.destOda) {
    score++;
    if (!ctx.destOda) return null;
  }
  if (data.commercial) {
    score++;
    if (ctx.docType === 'DOX') return null;
  }
  const ranges: [string, string, number | undefined][] = [
    ['minPieces', 'maxPieces', ctx.pieces],
    ['minWeight', 'maxWeight', ctx.chargeableWeight],
    ['minChargeable', 'maxChargeable', ctx.chargeableWeight],
    ['minActual', 'maxActual', ctx.actualWeight],
    ['minValue', 'maxValue', ctx.declaredValue],
  ];
  for (const [lo, hi, v] of ranges) {
    if (data[lo] === undefined && data[hi] === undefined) continue;
    score++;
    if (!inRange(v, data[lo], data[hi])) return null;
  }
  // Per-box limits: at least one box in the range.
  for (const [lo, hi, pick] of [['minBoxWeight', 'maxBoxWeight', 'weight'], ['minDimension', 'maxDimension', 'maxSide']] as const) {
    if (data[lo] === undefined && data[hi] === undefined) continue;
    score++;
    if (!(ctx.boxes ?? []).some((b) => inRange(b[pick], data[lo], data[hi]))) return null;
  }
  return score;
}

/** Pure: amount of one rate-modifier rule. */
export function modifierAmount(data: Record<string, any>, ctx: RuleContext, freight: Decimal, fsc: Decimal): Decimal {
  let amount = D(0);
  if (data.fixedAmount !== undefined) {
    const per = data.ratePer ?? 'AWB';
    const qty = per === 'PCS' ? (ctx.pieces ?? 1) : per === 'KG' ? (ctx.chargeableWeight ?? 0) : per === 'HALF_KG' ? Math.ceil((ctx.chargeableWeight ?? 0) * 2) : 1;
    amount = amount.add(D(data.fixedAmount).mul(qty));
  }
  if (data.pctFreight !== undefined) amount = amount.add(freight.mul(data.pctFreight).div(100));
  if (data.pctFreightFsc !== undefined) amount = amount.add(freight.add(fsc).mul(data.pctFreightFsc).div(100));
  if (data.pctValue !== undefined) amount = amount.add(D(ctx.declaredValue ?? 0).mul(data.pctValue).div(100));
  if (data.minAmount !== undefined && amount.lt(data.minAmount)) amount = D(data.minAmount);
  return money(amount);
}

/** Pure: booking day + TAT days, skipping TAT holidays. */
export function addTatDays(start: Date, days: number, holidays: Set<string>): Date {
  const d = new Date(`${istDay(start)}T12:00:00+05:30`);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (!holidays.has(istDay(d))) left--;
  }
  return d;
}

@Injectable()
export class RulesService {
  constructor(private readonly prisma: PrismaService) {}

  private async rules(type: string): Promise<Rule[]> {
    const rows = await this.prisma.masterRecord.findMany({ where: { type, active: true }, select: { id: true, name: true, data: true } });
    return rows.map((r) => ({ id: r.id, name: r.name, data: (r.data ?? {}) as Record<string, any> }));
  }

  private async extra(ctx: RuleContext) {
    const [product, zones] = await Promise.all([
      ctx.productCode ? this.prisma.masterRecord.findFirst({ where: { type: 'product', code: ctx.productCode.toUpperCase() }, select: { id: true } }) : null,
      ctx.destCountry ? this.prisma.zoneCountry.findMany({ where: { countryCode: ctx.destCountry.toUpperCase() }, select: { zoneId: true } }) : [],
    ]);
    return { productId: product?.id ?? null, destZoneIds: zones.map((z) => z.zoneId) };
  }

  private best(rules: Rule[], ctx: RuleContext, extra: Awaited<ReturnType<RulesService['extra']>>) {
    let top: { rule: Rule; score: number } | null = null;
    for (const rule of rules) {
      const score = matchRule(rule.data, ctx, extra);
      if (score !== null && (!top || score > top.score)) top = { rule, score };
    }
    return top?.rule ?? null;
  }

  /** Throws when the service has mappings and none fits this booking. */
  async checkServiceMapping(ctx: RuleContext) {
    const all = (await this.rules('service-mapping')).filter((r) => r.data.service === ctx.serviceId);
    if (!all.length) return;
    const extra = await this.extra(ctx);
    if (!all.some((r) => matchRule(r.data, ctx, extra) !== null)) {
      throw new BadRequestException('This service is not allowed for this customer / route / weight (Service mapping master)');
    }
  }

  /** Vendor for the purchase side when a vendor mapping fits, else null (service's own vendor). */
  async mappedVendor(ctx: RuleContext): Promise<string | null> {
    const all = (await this.rules('vendor-mapping')).filter((r) => r.data.service === ctx.serviceId);
    if (!all.length) return null;
    const hit = this.best(all.map((r) => ({ ...r, data: { ...r.data, vendor: undefined } })), ctx, await this.extra(ctx));
    return hit ? all.find((r) => r.id === hit.id)!.data.vendor : null;
  }

  /** Expected delivery date from the best TAT rule, or null when none fits. */
  async expectedDelivery(ctx: RuleContext): Promise<{ days: number; at: Date } | null> {
    const hit = this.best(await this.rules('tat'), ctx, await this.extra(ctx));
    if (!hit) return null;
    const holidays = new Set((await this.rules('tat-holiday')).map((h) => String(h.data.date)));
    const days = Number(hit.data.days);
    return { days, at: addTatDays(ctx.at, days, holidays) };
  }

  /** Charge lines from rate-modifier rules for one side. */
  async modifierCharges(ctx: RuleContext, side: 'SALES' | 'PURCHASE', freight: Decimal, fsc: Decimal) {
    const all = (await this.rules('rate-modifier')).filter((r) => r.data.billingType === side);
    if (!all.length) return [];
    const extra = await this.extra(ctx);
    const hits = all.filter((r) => matchRule(r.data, ctx, extra) !== null);
    if (!hits.length) return [];
    const charges = await this.prisma.chargeMaster.findMany({ where: { id: { in: hits.map((h) => h.data.charge) } } });
    return hits
      .map((h) => {
        const c = charges.find((x) => x.id === h.data.charge);
        return c ? { code: c.code, name: c.name, amount: modifierAmount(h.data, ctx, freight, fsc), applyFsc: false, ruleId: h.id } : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x && x.amount.gt(0));
  }
}
