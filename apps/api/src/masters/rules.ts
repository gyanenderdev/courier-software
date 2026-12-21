/**
 * Rule masters (ITD TAT, Service mapping, Vendor mapping, Rate modifier) applied to an AWB.
 * A rule field that is empty matches anything; every field that is set must match.
 * When several rules match, the one with the most fields set wins (TAT, vendor mapping).
 */
import { BadRequestException, Injectable } from '@nestjs/common';
import { D, Decimal, money } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { switchOn } from './party-settings';
import { isLocationRule, isPincodeRule, isZoneRule, laneIssue, pincodeVendorSwitch } from './route-switches';

export interface RuleContext {
  at: Date;
  customerId?: string;
  serviceId?: string;
  vendorId?: string;
  productCode?: string | null;
  originHubId?: string | null;
  /** ITD booking "Destination hub" (bookingExtra.destHubId) */
  destHubId?: string | null;
  destCountry?: string;
  destPincode?: string | null;
  destOda?: boolean;
  pieces?: number;
  actualWeight?: number;
  chargeableWeight?: number;
  declaredValue?: number;
  contents?: string | null;
  docType?: string;
  volumetricWeight?: number;
  destCity?: string | null;
  destState?: string | null;
  originCountry?: string | null;
  originCity?: string | null;
  originState?: string | null;
  originPincode?: string | null;
  originOda?: boolean;
  paymentMode?: string | null;
  insuranceBy?: string | null;
  dispatchType?: string | null;
  incoterm?: string | null;
  csbForm?: string | null;
  flightNo?: string | null;
  /** per-box weight and sides, for per-box limits */
  boxes?: { weight: number; maxSide: number; length?: number; breadth?: number; height?: number; volumetric?: number }[];
}

const up = (v: unknown) => String(v ?? '').trim().toUpperCase();
/** Girth of a box: longest side + 2 x (other two sides). */
export const girth = (b: { length?: number; breadth?: number; height?: number; maxSide: number }) => {
  const sides = [b.length ?? b.maxSide, b.breadth ?? 0, b.height ?? 0].sort((x, y) => y - x);
  return sides[0] + 2 * (sides[1] + sides[2]);
};
/** Second-longest side of a box. */
const side2 = (b: { length?: number; breadth?: number; height?: number; maxSide: number }) => [b.length ?? b.maxSide, b.breadth ?? 0, b.height ?? 0].sort((x, y) => y - x)[1];

type Rule = { id: string; name: string; data: Record<string, any> };

/** IST calendar day, YYYY-MM-DD. */
export const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const inRange = (v: number | undefined, min: unknown, max: unknown) =>
  (min === undefined || (v !== undefined && v >= Number(min))) && (max === undefined || (v !== undefined && v <= Number(max)));

/** Pure: does a rule match, and how specific is it (number of conditions set)? */
export function matchRule(data: Record<string, any>, ctx: RuleContext, extra: { productId?: string | null; destZoneIds?: string[]; originZoneIds?: string[] } = {}): number | null {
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
  if (!eq('destHub', ctx.destHubId ?? null)) return null;
  if (data.destZone) {
    score++;
    if (!extra.destZoneIds?.includes(data.destZone)) return null;
  }
  if (data.originZone) {
    score++;
    if (!extra.originZoneIds?.includes(data.originZone)) return null;
  }
  if (Array.isArray(data.destCountries) && data.destCountries.length) {
    score++;
    if (!ctx.destCountry || !data.destCountries.includes(ctx.destCountry.toUpperCase())) return null;
  }
  if (Array.isArray(data.destPincodes) && data.destPincodes.length) {
    score++;
    if (!ctx.destPincode || !data.destPincodes.includes(ctx.destPincode.toUpperCase())) return null;
  }
  // Text lists (states, cities, pincodes) on both ends of the route.
  const lists: [string, string | null | undefined][] = [
    ['destStates', ctx.destState], ['destCities', ctx.destCity], ['originStates', ctx.originState], ['originCities', ctx.originCity], ['originPincodes', ctx.originPincode],
    ['originCountries', ctx.originCountry],
  ];
  for (const [key, v] of lists) {
    if (!Array.isArray(data[key]) || !data[key].length) continue;
    score++;
    if (!v || !data[key].map(up).includes(up(v))) return null;
  }
  // Single-value choices typed on the AWB.
  const picks: [string, string | null | undefined][] = [
    ['paymentMethod', ctx.paymentMode], ['insuranceType', ctx.insuranceBy], ['dispatchType', ctx.dispatchType], ['incoterm', ctx.incoterm], ['flightNumber', ctx.flightNo],
  ];
  for (const [key, v] of picks) {
    if (data[key] === undefined || data[key] === null || data[key] === '') continue;
    score++;
    if (up(data[key]) !== up(v)) return null;
  }
  for (const [key, form] of [['csbIV', 'CSB_IV'], ['csbV', 'CSB_V']] as const) {
    if (!data[key]) continue;
    score++;
    if (ctx.csbForm !== form) return null;
  }
  if (data.dryIce) {
    score++;
    if (!/dry\s*ice/i.test(ctx.contents ?? '')) return null;
  }
  if (data.originOda) {
    score++;
    if (!ctx.originOda) return null;
  }
  if (data.highValueAmount !== undefined && data.highValueAmount !== null) {
    // High value charge: only when shipment value (or freight-free value) is above the amount.
    score++;
    if (!((ctx.declaredValue ?? 0) > Number(data.highValueAmount))) return null;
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
    ['minVolumetric', 'maxVolumetric', ctx.volumetricWeight],
  ];
  for (const [lo, hi, v] of ranges) {
    if (data[lo] === undefined && data[hi] === undefined) continue;
    score++;
    if (!inRange(v, data[lo], data[hi])) return null;
  }
  // Per-box limits: at least one box in the range.
  const boxPick: [string, string, (b: NonNullable<RuleContext['boxes']>[number]) => number | undefined][] = [
    ['minBoxWeight', 'maxBoxWeight', (b) => b.weight],
    ['minBoxVolumetric', 'maxBoxVolumetric', (b) => b.volumetric],
    ['minBoxChargeable', 'maxBoxChargeable', (b) => Math.max(b.weight, b.volumetric ?? 0)],
    ['minDimension', 'maxDimension', (b) => b.maxSide],
    ['minGirth', 'maxGirth', (b) => girth(b)],
    ['minSecondSide', 'maxSecondSide', (b) => side2(b)],
  ];
  for (const [lo, hi, pick] of boxPick) {
    if (data[lo] === undefined && data[hi] === undefined) continue;
    score++;
    if (!(ctx.boxes ?? []).some((b) => inRange(pick(b), data[lo], data[hi]))) return null;
  }
  return score;
}

/** Pure: amount of one rate-modifier rule. */
export function modifierAmount(data: Record<string, any>, ctx: RuleContext, freight: Decimal, fsc: Decimal): Decimal {
  let amount = D(0);
  // Slab-wise rate per kg, e.g. "0-10:50, 10-25:45, 25-:40" (chargeable weight slab : rate per kg).
  if (typeof data.slabRate === 'string' && data.slabRate.trim()) {
    const w = ctx.chargeableWeight ?? 0;
    for (const part of data.slabRate.split(',')) {
      const m = /^\s*([\d.]+)\s*-\s*([\d.]*)\s*:\s*([\d.]+)\s*$/.exec(part);
      if (m && w > Number(m[1]) - 1e-9 && (m[2] === '' || w <= Number(m[2]))) { amount = amount.add(D(m[3]).mul(w)); break; }
    }
  }
  // Per-box charge only on boxes whose any side is over this length (ITD "Per-PC dimension").
  if (data.perPcDimension !== undefined && data.fixedAmount !== undefined) {
    const n = (ctx.boxes ?? []).filter((b) => b.maxSide > Number(data.perPcDimension)).length;
    return money(Decimal.max(D(data.fixedAmount).mul(n), data.minAmount !== undefined && n ? D(data.minAmount) : D(0)));
  }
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
    const [product, zones, origin] = await Promise.all([
      ctx.productCode ? this.prisma.masterRecord.findFirst({ where: { type: 'product', code: ctx.productCode.toUpperCase() }, select: { id: true } }) : null,
      ctx.destCountry ? this.prisma.zoneCountry.findMany({ where: { countryCode: ctx.destCountry.toUpperCase() }, select: { zoneId: true } }) : [],
      this.prisma.zoneCountry.findMany({ where: { countryCode: (ctx.originCountry ?? 'IN').toUpperCase() }, select: { zoneId: true } }),
    ]);
    return { productId: product?.id ?? null, destZoneIds: zones.map((z) => z.zoneId), originZoneIds: origin.map((z) => z.zoneId) };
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
    return (await this.vendorRule(ctx))?.data.vendor ?? null;
  }

  /**
   * The vendor-mapping rule for a booking. Service switch "Give priority to zone for
   * vendor mapping": a rule with a zone beats a more detailed rule without one.
   */
  async vendorRule(ctx: RuleContext, only?: (d: Record<string, any>) => boolean): Promise<Rule | null> {
    const all = (await this.rules('vendor-mapping')).filter((r) => r.data.service === ctx.serviceId && (!only || only(r.data)));
    if (!all.length) return null;
    const extra = await this.extra(ctx);
    const svc = ctx.serviceId ? await this.prisma.service.findUnique({ where: { id: ctx.serviceId }, select: { settings: true } }) : null;
    const zoneFirst = switchOn(svc?.settings, 'vendor_map_zone_priority');
    let top: { rule: Rule; score: number } | null = null;
    for (const rule of all) {
      const m = matchRule({ ...rule.data, vendor: undefined }, ctx, extra);
      if (m === null) continue;
      const score = m + (zoneFirst && isZoneRule(rule.data) ? 1000 : 0);
      if (!top || score > top.score) top = { rule, score };
    }
    return top?.rule ?? null;
  }

  /**
   * Route switches of a service at booking: lanes, "postal code wise service",
   * "vendor from pincode weight wise" (CLVS / domestic / e-commerce) and "location wise vendor".
   */
  async checkRouteSwitches(ctx: RuleContext, service: { code: string; settings: unknown }, codAmount?: number | null) {
    const lane = laneIssue(service.settings, service.code, ctx.originCountry, ctx.destCountry);
    if (lane) throw new BadRequestException(lane);
    if (switchOn(service.settings, 'postal_code_wise_service')) {
      const extra = await this.extra(ctx);
      const ok = (await this.rules('service-mapping')).some((r) => r.data.service === ctx.serviceId && isPincodeRule(r.data) && matchRule(r.data, ctx, extra) !== null);
      if (!ok) throw new BadRequestException(`Service ${service.code} does not deliver to postal code ${ctx.destPincode || '(none)'} (Service mapping master, destination pincodes)`);
    }
    const kind = pincodeVendorSwitch(service.settings, ctx.originCountry, ctx.destCountry, codAmount);
    if (kind && !(await this.vendorRule(ctx, isPincodeRule))) {
      throw new BadRequestException(`No vendor for postal code ${ctx.destPincode || '(none)'} and this weight (${kind} vendor mapping by pincode)`);
    }
    if (switchOn(service.settings, 'get_locationwise_vendor') && !(await this.vendorRule(ctx, isLocationRule))) {
      throw new BadRequestException('No vendor for this pickup location (Vendor mapping master, origin)');
    }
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
