import { applies } from '../notifications/switch-map';
import { BadRequestException, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { istDay, istEnd, istStart } from '../common/dates';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { audit, auditChange } from '../common/audit';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { D, Decimal, money } from '../common/money';
import { RuleContext, RulesService } from '../masters/rules';
import { Box, computeRate, computeWeights, RateError, RateResult, WeightResult } from './rate-engine';
import { billingSwitches, changesWeights, originZoneByFor, SideRules, splitCodes, ZoneBy, zoneByFor } from './billing-switches';
import { switchOn } from '../masters/party-settings';
import { laneIssue } from '../masters/route-switches';

export const BoxSchema = z.object({
  length: z.coerce.number().min(0),
  breadth: z.coerce.number().min(0),
  height: z.coerce.number().min(0),
  weight: z.coerce.number().min(0),
  count: z.coerce.number().int().min(1).max(999).optional(),
});

/** Weights typed by hand on the AWB (awb.weight:manual). */
export const WeightOverrideSchema = z.object({
  actualWeight: z.coerce.number().min(0).optional(),
  volumetricWeight: z.coerce.number().min(0).optional(),
  chargeableWeight: z.coerce.number().positive().optional(),
});
export type WeightOverride = z.infer<typeof WeightOverrideSchema>;

const QuoteSchema = z.object({
  customerId: z.string(),
  serviceId: z.string().optional(), // omit to quote every service that has a rate
  destCountry: z.string().length(2).transform((s) => s.toUpperCase()),
  docType: z.enum(['DOX', 'NDOX']).default('NDOX'),
  actualWeight: z.coerce.number().min(0).optional(),
  boxes: z.array(BoxSchema).default([]),
  consignerWeight: z.coerce.number().min(0).optional(),
  addWeight: z.coerce.number().min(0).optional(),
  date: z.coerce.date().optional(),
  originCountry: z.string().length(2).transform((s) => s.toUpperCase()).optional(),
});

const VendorCompareSchema = QuoteSchema.omit({ customerId: true, serviceId: true }).extend({ serviceId: z.string().optional(), vendorId: z.string().optional() });

const FscSchema = z.object({
  side: z.enum(['SALES', 'PURCHASE']),
  customerId: z.string().nullable().optional(),
  serviceId: z.string().nullable().optional(),
  vendorId: z.string().nullable().optional(),
  percent: z.coerce.number().min(0).max(100),
  effectiveFrom: z.coerce.date(),
  effectiveTo: z.coerce.date().nullable().optional(),
  active: z.boolean().default(true),
}).refine((f) => f.side === 'SALES' || !f.customerId, { message: 'A purchase FSC can not be customer-wise', path: ['customerId'] })
  .refine((f) => !f.effectiveTo || f.effectiveTo >= f.effectiveFrom, { message: 'Effective to is before effective from', path: ['effectiveTo'] });
const FscListSchema = z.object({
  side: z.enum(['SALES', 'PURCHASE']).optional(),
  customerId: z.string().optional(),
  serviceId: z.string().optional(),
  vendorId: z.string().optional(),
  active: z.enum(['true', 'false']).optional(),
  on: z.coerce.date().optional(), // rules in force on this date
});

const SlabSchema = z.object({
  fromWeight: z.coerce.number().min(0),
  toWeight: z.coerce.number().positive(),
  type: z.enum(['FLAT', 'PER_KG', 'ADDITIONAL']),
  rate: z.coerce.number().min(0),
  step: z.coerce.number().positive().optional(),
});
const ChargeSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  basis: z.enum(['FIXED', 'PER_KG', 'PERCENT']).default('FIXED'),
  amount: z.coerce.number(),
  applyFsc: z.boolean().default(false),
});
const ContractSchema = z
  .object({
    name: z.string().min(1),
    kind: z.enum(['CUSTOMER', 'VENDOR']),
    customerId: z.string().optional().nullable(),
    vendorId: z.string().optional().nullable(),
    serviceId: z.string(),
    destZoneId: z.string(),
    basis: z.enum(['WEIGHT', 'BOX']).default('WEIGHT'),
    docType: z.enum(['ALL', 'DOX', 'NDOX']).default('ALL'),
    currency: z.string().default('INR'),
    minFreight: z.coerce.number().min(0).default(0),
    fscPercent: z.coerce.number().min(0).max(100).optional().nullable(),
    effectiveFrom: z.coerce.date(),
    effectiveTo: z.coerce.date().optional().nullable(),
    active: z.boolean().default(true),
    productCode: z.string().trim().max(40).optional().nullable(),
    originHubId: z.string().optional().nullable(),
    originZoneId: z.string().optional().nullable(),
    originStates: z.string().trim().max(500).optional().nullable(),
    destStates: z.string().trim().max(500).optional().nullable(),
    destCities: z.string().trim().max(1000).optional().nullable(),
    destPincodes: z.string().trim().max(5000).optional().nullable(),
    destHubCode: z.string().trim().max(20).optional().nullable(),
    contractType: z.string().trim().max(30).optional().nullable(),
    weightUnit: z.enum(['KG', 'LB']).default('KG'),
    calcMethod: z.string().trim().max(30).optional().nullable(),
    tatDays: z.coerce.number().int().min(0).max(365).optional().nullable(),
    airline: z.string().trim().max(60).optional().nullable(),
    flightNo: z.string().trim().max(20).optional().nullable(),
    incoterm: z.string().trim().max(10).optional().nullable(),
    remarks: z.string().trim().max(500).optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
    slabs: z.array(SlabSchema).min(1),
    charges: z.array(ChargeSchema).default([]),
  })
  .superRefine((c, ctx) => {
    const sorted = [...c.slabs].sort((a, b) => a.fromWeight - b.fromWeight);
    if (sorted[0].fromWeight !== 0) ctx.addIssue({ code: 'custom', path: ['slabs'], message: 'First slab must start at 0 kg' });
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].toWeight <= sorted[i].fromWeight)
        ctx.addIssue({ code: 'custom', path: ['slabs', i], message: 'toWeight must be greater than fromWeight' });
      if (i > 0 && sorted[i].fromWeight !== sorted[i - 1].toWeight)
        ctx.addIssue({ code: 'custom', path: ['slabs', i], message: 'Slabs must be continuous (each starts where the previous ends)' });
    }
    if (c.kind === 'VENDOR' && !c.vendorId) ctx.addIssue({ code: 'custom', path: ['vendorId'], message: 'Vendor contract needs vendorId' });
  });
type ContractInput = z.infer<typeof ContractSchema>;

export interface ServiceQuote {
  weightRuleId?: string | null;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  weights: WeightResult;
  sale: (RateResult & { contractId: string }) | null;
  purchase: (RateResult & { contractId: string }) | null;
  /** Vendor whose purchase rate was used (vendor mapping may change it). */
  vendorId?: string;
  error?: string;
}

export interface ContractScope {
  productCode?: string | null;
  originHubId?: string | null;
  originCountry?: string | null;
  originState?: string | null;
  originPincode?: string | null;
  destState?: string | null;
  destCity?: string | null;
  destPincode?: string | null;
}
type Scoped = {
  productCode: string | null; originHubId: string | null; originZoneId: string | null; originStates: string | null;
  destStates: string | null; destCities: string | null; destPincodes: string | null; effectiveFrom: Date;
};
const csvList = (v: string | null) => (v ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);

/** Pure: the contract whose scope fits the AWB, most specific first (newest on a tie). Unscoped contracts always fit. */
export function bestContract<T extends Scoped>(rows: T[], s: ContractScope, originZoneIds: string[] = []): T | null {
  let top: { c: T; score: number } | null = null;
  for (const c of rows) {
    let score = 0;
    let ok = true;
    const one = (want: string | null, have: string | null | undefined) => {
      if (!want) return;
      score++;
      if (want.toUpperCase() !== String(have ?? '').toUpperCase()) ok = false;
    };
    const list = (want: string | null, have: string | null | undefined) => {
      const l = csvList(want);
      if (!l.length) return;
      score++;
      if (!have || !l.includes(have.trim().toUpperCase())) ok = false;
    };
    one(c.productCode, s.productCode);
    one(c.originHubId, s.originHubId);
    if (c.originZoneId) { score++; if (!originZoneIds.includes(c.originZoneId)) ok = false; }
    list(c.originStates, s.originState);
    list(c.destStates, s.destState);
    list(c.destCities, s.destCity);
    list(c.destPincodes, s.destPincode);
    if (!ok) continue;
    if (!top || score > top.score) top = { c, score };
  }
  return top?.c ?? null;
}

@Injectable()
export class RatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
  ) {}

  async vendorFsc(vendorId: string, at: Date) {
    const f = await this.prisma.fuelSurcharge.findFirst({
      where: { vendorId, effectiveFrom: { lte: at } },
      orderBy: { effectiveFrom: 'desc' },
    });
    return f?.percent ?? 0;
  }

  /**
   * FSC master (ITD "FSC"): the most specific active rule in force on the date.
   * Customer beats service beats vendor; a rule with none of them is the general one.
   */
  async fscRule(side: 'SALES' | 'PURCHASE', m: { customerId?: string | null; serviceId?: string | null; vendorId?: string | null; at: Date }) {
    const either = (k: 'customerId' | 'serviceId' | 'vendorId', v?: string | null) => ({ OR: [{ [k]: null }, ...(v ? [{ [k]: v }] : [])] });
    const rules = await this.prisma.fscRule.findMany({
      where: {
        // Dates are Indian calendar days: a rule from 21 Dec applies all of 21 Dec IST.
        side, active: true, effectiveFrom: { lte: m.at > istDay(m.at) ? m.at : istDay(m.at) },
        AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: istDay(m.at) } }] }, either('customerId', side === 'SALES' ? m.customerId : null), either('serviceId', m.serviceId), either('vendorId', m.vendorId)],
      },
    });
    const score = (r: { customerId: string | null; serviceId: string | null; vendorId: string | null }) => (r.customerId ? 4 : 0) + (r.serviceId ? 2 : 0) + (r.vendorId ? 1 : 0);
    return rules.sort((a, b) => score(b) - score(a) || b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0] ?? null;
  }

  /**
   * FSC % for one side. Order: a customer's own contract FSC (or the vendor
   * contract's for purchase) > FSC master > the general tariff's FSC > vendor fuel table.
   */
  async fscPercent(side: 'SALES' | 'PURCHASE', contract: { customerId?: string | null; fscPercent: unknown }, m: { customerId?: string; serviceId: string; vendorId: string; at: Date }) {
    const own = contract.fscPercent != null && (side === 'PURCHASE' || !!contract.customerId);
    if (own) return D(contract.fscPercent as any);
    const rule = await this.fscRule(side, m);
    if (rule) return D(rule.percent);
    if (contract.fscPercent != null) return D(contract.fscPercent as any);
    return D(await this.vendorFsc(m.vendorId, m.at));
  }

  /** Every vendor's purchase rate side by side for one destination and weight. */
  async vendorCompare(b: z.infer<typeof VendorCompareSchema>) {
    const at = b.date ?? new Date();
    const zones = await this.prisma.zoneCountry.findMany({ where: { countryCode: b.destCountry }, select: { zoneId: true } });
    if (!zones.length) return [];
    const contracts = await this.prisma.rateContract.findMany({
      where: {
        kind: 'VENDOR', active: true, serviceId: b.serviceId, vendorId: b.vendorId ?? { not: null }, destZoneId: { in: zones.map((z) => z.zoneId) },
        docType: { in: ['ALL', b.docType] }, effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: at } }],
        service: { active: true },
      },
      include: { slabs: true, charges: true, service: true, vendor: { select: { id: true, code: true, name: true } } },
      orderBy: { effectiveFrom: 'desc' },
    });
    // newest contract per service + vendor
    const seen = new Set<string>();
    const rows = [];
    for (const c of contracts) {
      const key = `${c.serviceId}:${c.vendorId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const weights = computeWeights({
        boxes: b.boxes, actualWeight: b.actualWeight, volumetricDivisor: c.service.volumetricDivisor, rounding: c.service.weightRounding,
        multiplier: 1, volDiscountPercent: 0, halfWeight: false, lineWise: false, consignerWeight: b.consignerWeight, addWeight: b.addWeight,
      });
      const base = { serviceId: c.serviceId, serviceCode: c.service.code, serviceName: c.service.name, vendor: c.vendor, contractId: c.id, chargeableWeight: weights.chargeableWeight };
      if (weights.chargeableWeight.lte(0)) return [];
      try {
        const fsc = await this.fscPercent('PURCHASE', c, { serviceId: c.serviceId, vendorId: c.vendorId!, at });
        const r = computeRate({ ...(c as any), fscPercent: fsc }, weights, 0);
        rows.push({ ...base, freight: r.freight, fscPercent: r.fscPercent, fuelSurcharge: r.fuelSurcharge, otherCharges: r.otherCharges, total: r.taxableAmount, perKg: money(r.taxableAmount.div(weights.chargeableWeight)) });
      } catch (e) {
        if (e instanceof RateError) rows.push({ ...base, error: e.message });
        else throw e;
      }
    }
    return rows.sort((x: any, y: any) => (x.total?.toNumber() ?? Infinity) - (y.total?.toNumber() ?? Infinity));
  }

  /**
   * Picks the contract for a shipment. For sale rates a customer-specific
   * contract wins over the general tariff (customerId = null).
   */
  async findContract(
    kind: 'CUSTOMER' | 'VENDOR',
    opts: { customerId?: string; vendorId?: string; serviceId: string; destCountry: string; docType: string; at: Date; scope?: ContractScope; zoneBy?: ZoneBy; originZoneBy?: ZoneBy; zoneFromShipper?: boolean },
  ) {
    // Service switch "Zones from location master by shipper country": the rate zone is the shipper's country (import lanes).
    const zones = opts.zoneFromShipper && opts.scope?.originCountry
      ? await this.destZones('COUNTRY', opts.scope.originCountry.toUpperCase(), null, null)
      : await this.destZones(opts.zoneBy ?? 'COUNTRY', opts.destCountry, opts.scope?.destState, opts.scope?.destPincode);
    if (!zones.length) return null;
    const base = {
      kind,
      active: true,
      serviceId: opts.serviceId,
      destZoneId: { in: zones.map((z) => z.zoneId) },
      docType: { in: ['ALL', opts.docType] },
      effectiveFrom: { lte: opts.at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: opts.at } }],
    };
    const include = { slabs: true, charges: true } as const;
    const orderBy = { effectiveFrom: 'desc' } as const;
    const originZones = opts.scope
      ? (await this.destZones(opts.originZoneBy ?? 'COUNTRY', (opts.scope.originCountry ?? 'IN').toUpperCase(), opts.scope.originState, opts.scope.originPincode)).map((z) => z.zoneId)
      : [];
    const pick = async (where: Prisma.RateContractWhereInput) => bestContract(await this.prisma.rateContract.findMany({ where, include, orderBy, take: 200 }), opts.scope ?? {}, originZones);
    if (kind === 'VENDOR') return pick({ ...base, vendorId: opts.vendorId });
    return (await pick({ ...base, customerId: opts.customerId })) ?? (await pick({ ...base, customerId: null }));
  }

  /**
   * Destination zones of an AWB. COUNTRY: zone master by country. PINCODE: the
   * pincode master's zone codes. STATE: the state master's zones. Falls back to the
   * country when the pincode / state has no zones.
   */
  async destZones(by: ZoneBy, country: string, state?: string | null, pincode?: string | null): Promise<{ zoneId: string }[]> {
    let codes: string[] = [];
    if (by === 'PINCODE' && pincode) {
      const p = await this.prisma.pincode.findUnique({ where: { country_pincode: { country: country.toUpperCase(), pincode: pincode.trim().toUpperCase() } }, select: { zoneCodes: true } });
      codes = splitCodes(p?.zoneCodes);
    } else if (by === 'STATE' && state) {
      const recs = await this.prisma.masterRecord.findMany({ where: { type: 'state', active: true }, select: { code: true, name: true, data: true } });
      const st = state.trim().toLowerCase();
      const hit = recs.find((r) => r.name.toLowerCase() === st || r.code?.toLowerCase() === st);
      codes = splitCodes((hit?.data as { zones?: unknown } | null)?.zones);
    }
    if (codes.length) {
      const z = await this.prisma.zone.findMany({ where: { code: { in: codes } }, select: { id: true } });
      if (z.length) return z.map((x) => ({ zoneId: x.id }));
    }
    return this.prisma.zoneCountry.findMany({ where: { countryCode: country }, select: { zoneId: true } });
  }

  /** The most specific active weight rule: customer + service > customer > service; a DOX/NDOX rule beats ALL. */
  async weightRule(customerId: string, serviceId: string, docType: string) {
    const rules = await this.prisma.weightRule.findMany({
      where: { active: true, customerId: { in: [customerId] }, serviceId: { in: [serviceId] }, docType: { in: ['ALL', docType] } },
    });
    const any = await this.prisma.weightRule.findMany({
      where: { active: true, docType: { in: ['ALL', docType] }, OR: [{ customerId, serviceId: null }, { customerId: null, serviceId }] },
    });
    const score = (x: { customerId: string | null; serviceId: string | null; docType: string }) => (x.customerId ? 4 : 0) + (x.serviceId ? 2 : 0) + (x.docType !== 'ALL' ? 1 : 0);
    return [...rules, ...any].sort((a, b) => score(b) - score(a))[0] ?? null;
  }

  /** Adds rate-modifier charges (Master > Rate modifier) to a computed rate. */
  private async withModifiers<T extends RateResult>(r: T, ctx: RuleContext, side: 'SALES' | 'PURCHASE'): Promise<T> {
    const extra: { code: string; name: string; amount: Decimal; applyFsc: boolean }[] = await this.rules.modifierCharges(ctx, side, r.freight, r.fuelSurcharge);
    // Charge master "Is default" charges start on every AWB's sales billing (once, at their default amount).
    if (side === 'SALES') {
      const have = new Set([...r.charges.map((c) => c.code), ...extra.map((c) => c.code)]);
      const defs = await this.prisma.chargeMaster.findMany({ where: { active: true, isDefault: true, isManual: false, defaultAmount: { gt: 0 } } });
      for (const c of defs) {
        if (have.has(c.code)) continue;
        const amt = c.basis === 'PER_KG' ? c.defaultAmount.mul(ctx.chargeableWeight ?? 0) : c.basis === 'PERCENT' ? r.freight.mul(c.defaultAmount).div(100) : c.defaultAmount;
        extra.push({ code: c.code, name: c.name, amount: money(amt), applyFsc: false });
      }
    }
    if (!extra.length) return r;
    const add = extra.reduce((s, c) => s.add(c.amount), D(0));
    return { ...r, charges: [...r.charges, ...extra], otherCharges: money(r.otherCharges.add(add)), taxableAmount: money(r.taxableAmount.add(add)) };
  }

  async quoteService(input: {
    customerId: string; serviceId: string; destCountry: string; docType: string; actualWeight?: number; boxes: Box[]; at: Date;
    consignerWeight?: number | null; addWeight?: number | null; weightOverride?: WeightOverride | null;
    /** Extra AWB details used by the rule masters (vendor mapping, rate modifier). */
    rule?: Partial<RuleContext>;
  }): Promise<ServiceQuote> {
    const service = await this.prisma.service.findUnique({ where: { id: input.serviceId } });
    if (!service) throw new NotFoundException('Service not found');
    const rule = await this.weightRule(input.customerId, service.id, input.docType);
    const minWeight = rule?.minWeight ? Number(rule.minWeight) : null;
    const add = Math.max(input.addWeight ?? 0, minWeight ?? 0) || null;
    // Customer / service / vendor switches that change weight and price (see billing-switches).
    const [cust, vend] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: input.customerId }, select: { settings: true } }),
      this.prisma.vendor.findUnique({ where: { id: service.vendorId }, select: { settings: true } }),
    ]);
    const sw = billingSwitches(cust?.settings, service.settings, vend?.settings);
    const weigh = (side: SideRules): WeightResult => {
      const w = computeWeights({
        boxes: input.boxes,
        actualWeight: input.actualWeight,
        volumetricDivisor: rule?.volumetricDivisor ?? service.volumetricDivisor,
        rounding: rule?.rounding ?? service.weightRounding,
        multiplier: rule?.multiplier ?? 1,
        volDiscountPercent: rule?.volDiscountPercent ?? 0,
        halfWeight: rule?.halfWeight ?? false,
        consignerWeight: input.consignerWeight,
        addWeight: add,
        ...side,
        lineWise: (rule?.lineWise ?? false) || !!side.lineWise,
      });
      const o = input.weightOverride;
      if (o) {
        if (o.actualWeight !== undefined) w.actualWeight = D(o.actualWeight).toDecimalPlaces(3);
        if (o.volumetricWeight !== undefined) w.volumetricWeight = D(o.volumetricWeight).toDecimalPlaces(3);
        if (o.chargeableWeight !== undefined) {
          w.chargeableWeight = D(o.chargeableWeight).toDecimalPlaces(3);
          w.basis = 'MANUAL';
        }
      }
      return w;
    };
    const weights = weigh(sw.sale);
    const purchaseWeights = changesWeights(sw.sale) || changesWeights(sw.purchase) ? weigh(sw.purchase) : weights;
    const result: ServiceQuote = { weightRuleId: rule?.id ?? null, serviceId: service.id, serviceCode: service.code, serviceName: service.name, weights, sale: null, purchase: null };
    if (weights.chargeableWeight.lte(0)) {
      result.error = 'Enter weight or box dimensions';
      return result;
    }
    const divisor = Number(rule?.volumetricDivisor ?? service.volumetricDivisor) || 5000;
    const boxes = (input.boxes ?? []).flatMap((b) =>
      Array.from({ length: b.count ?? 1 }, () => ({
        weight: Number(b.weight), maxSide: Math.max(Number(b.length), Number(b.breadth), Number(b.height)),
        length: Number(b.length), breadth: Number(b.breadth), height: Number(b.height), volumetric: (Number(b.length) * Number(b.breadth) * Number(b.height)) / divisor,
      })),
    );
    const ctx: RuleContext = {
      at: input.at, customerId: input.customerId, serviceId: service.id, vendorId: service.vendorId, destCountry: input.destCountry, docType: input.docType,
      pieces: boxes.length || undefined, actualWeight: weights.actualWeight.toNumber(), chargeableWeight: weights.chargeableWeight.toNumber(), volumetricWeight: weights.volumetricWeight.toNumber(), boxes, ...input.rule,
    };
    // Vendor mapping can send this route through another vendor (purchase side).
    const vendorId = (await this.rules.mappedVendor(ctx)) ?? service.vendorId;
    ctx.vendorId = vendorId;
    result.vendorId = vendorId;
    const r = input.rule ?? {};
    const scope: ContractScope = { productCode: r.productCode, originHubId: r.originHubId, originCountry: r.originCountry, originState: r.originState, originPincode: r.originPincode, destState: r.destState, destCity: r.destCity, destPincode: r.destPincode };
    const q = { serviceId: service.id, destCountry: input.destCountry, docType: input.docType, at: input.at, scope, zoneFromShipper: switchOn(service.settings, 'fetch_zone_from_shipper') };
    try {
      const sale = await this.findContract('CUSTOMER', { ...q, customerId: input.customerId, zoneBy: zoneByFor('CUSTOMER', service.settings, vend?.settings), originZoneBy: originZoneByFor('CUSTOMER', service.settings, vend?.settings) });
      if (sale) {
        const fsc = sw.saleFsc ? await this.fscPercent('SALES', sale, { customerId: input.customerId, serviceId: service.id, vendorId: service.vendorId, at: input.at }) : D(0);
        result.sale = await this.withModifiers({ ...computeRate({ ...(sale as any), fscPercent: fsc }, weights, 0, sw.saleRate), contractId: sale.id }, ctx, 'SALES');
      } else result.error = 'No sale rate contract for this customer, service and destination';
      const purchase = await this.findContract('VENDOR', { ...q, vendorId, zoneBy: zoneByFor('VENDOR', service.settings, vend?.settings), originZoneBy: originZoneByFor('VENDOR', service.settings, vend?.settings) });
      if (purchase) {
        const fsc = await this.fscPercent('PURCHASE', purchase, { serviceId: service.id, vendorId, at: input.at });
        result.purchase = await this.withModifiers({ ...computeRate({ ...(purchase as any), fscPercent: fsc }, purchaseWeights, 0, sw.purchaseRate), contractId: purchase.id }, ctx, 'PURCHASE');
      }
    } catch (e) {
      if (e instanceof RateError) result.error = e.message;
      else throw e;
    }
    return result;
  }
}

@Controller('rates')
export class RatesController {
  constructor(
    private readonly rates: RatesService,
    private readonly prisma: PrismaService,
  ) {}

  /** Rate calculator: one service, or every active service when serviceId is omitted. */
  @Post('quote')
  @RequirePermission('contracts:view')
  async quote(@ZodBody(QuoteSchema) b: z.infer<typeof QuoteSchema>, @CurrentUser() u: AuthUser) {
    const at = b.date ?? new Date();
    const serviceIds = b.serviceId
      ? [b.serviceId]
      // Service switch "Show service in rate calculator / rate API".
      // Lane switches: only services that run this lane.
      : (await this.prisma.service.findMany({ where: { active: true }, select: { id: true, code: true, settings: true } }))
          .filter((s) => applies(s.settings, 'show_in_rate_cal_rate_api') && !laneIssue(s.settings, s.code, b.originCountry ?? 'IN', b.destCountry))
          .map((s) => s.id);
    const quotes = await Promise.all(serviceIds.map((serviceId) => this.rates.quoteService({ ...b, serviceId, at })));
    const showPurchase = hasPermission(u.permissions, 'awb.vendor:view');
    return quotes
      .map((q) => (showPurchase ? q : { ...q, purchase: undefined }))
      .sort((a, b) => (a.sale?.taxableAmount.toNumber() ?? Infinity) - (b.sale?.taxableAmount.toNumber() ?? Infinity));
  }

  @Post('vendor-compare')
  @RequirePermission('awb.vendor:view')
  vendorCompare(@ZodBody(VendorCompareSchema) b: z.infer<typeof VendorCompareSchema>) {
    return this.rates.vendorCompare(b);
  }

  @Get('fsc')
  @RequirePermission('contracts:view')
  async fscList(@ZodQuery(FscListSchema) q: z.infer<typeof FscListSchema>, @CurrentUser() u: AuthUser) {
    const where: Prisma.FscRuleWhereInput = {
      side: hasPermission(u.permissions, 'awb.vendor:view') ? q.side : 'SALES',
      customerId: q.customerId, serviceId: q.serviceId, vendorId: q.vendorId,
      active: q.active ? q.active === 'true' : undefined,
      ...(q.on ? { effectiveFrom: { lte: istEnd(q.on) }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: istStart(q.on) } }] } : {}),
    };
    const rows = await this.prisma.fscRule.findMany({ where, orderBy: [{ side: 'asc' }, { effectiveFrom: 'desc' }], take: 1000 });
    const ids = (k: 'customerId' | 'serviceId' | 'vendorId') => [...new Set(rows.map((r) => r[k]).filter((x): x is string => !!x))];
    const [cs, ss, vs] = await Promise.all([
      this.prisma.customer.findMany({ where: { id: { in: ids('customerId') } }, select: { id: true, code: true, name: true } }),
      this.prisma.service.findMany({ where: { id: { in: ids('serviceId') } }, select: { id: true, code: true } }),
      this.prisma.vendor.findMany({ where: { id: { in: ids('vendorId') } }, select: { id: true, code: true } }),
    ]);
    const m = new Map<string, any>([...cs, ...ss, ...vs].map((x) => [x.id, x]));
    return rows.map((r) => ({ ...r, customer: r.customerId ? m.get(r.customerId) ?? null : null, service: r.serviceId ? m.get(r.serviceId) ?? null : null, vendor: r.vendorId ? m.get(r.vendorId) ?? null : null }));
  }

  @Post('fsc')
  @RequirePermission('contracts:create')
  async fscCreate(@ZodBody(FscSchema) b: z.infer<typeof FscSchema>, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.fscRule.create({ data: { ...b, createdById: u.id } });
    await audit(this.prisma, u.id, 'fsc', r.id, 'create', b);
    return r;
  }

  @Patch('fsc/:id')
  @RequirePermission('contracts:update')
  async fscUpdate(@Param('id') id: string, @ZodBody(FscSchema) b: z.infer<typeof FscSchema>, @CurrentUser() u: AuthUser) {
    if (!(await this.prisma.fscRule.findUnique({ where: { id } }))) throw new NotFoundException('FSC not found');
    const r = await this.prisma.fscRule.update({ where: { id }, data: b });
    await audit(this.prisma, u.id, 'fsc', id, 'update', b);
    return r;
  }

  @Delete('fsc/:id')
  @RequirePermission('contracts:delete')
  async fscDelete(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.fscRule.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('FSC not found');
    await this.prisma.fscRule.delete({ where: { id } });
    await audit(this.prisma, u.id, 'fsc', id, 'delete', { percent: r.percent, side: r.side });
    return { ok: true };
  }

  @Get('contracts')
  @RequirePermission('contracts:view')
  list(@ZodQuery(z.object({ kind: z.enum(['CUSTOMER', 'VENDOR']).optional(), customerId: z.string().optional(), serviceId: z.string().optional() })) q: any) {
    return this.prisma.rateContract.findMany({
      where: q,
      include: { service: true, destZone: true, customer: { select: { code: true, name: true } }, vendor: { select: { code: true, name: true } } },
      orderBy: [{ kind: 'asc' }, { effectiveFrom: 'desc' }],
    });
  }

  @Get('contracts/:id')
  @RequirePermission('contracts:view')
  async get(@Param('id') id: string) {
    const c = await this.prisma.rateContract.findUnique({ where: { id }, include: { slabs: { orderBy: { fromWeight: 'asc' } }, charges: true } });
    if (!c) throw new NotFoundException();
    return c;
  }

  @Post('contracts')
  @RequirePermission('contracts:create')
  async create(@ZodBody(ContractSchema) b: ContractInput, @CurrentUser() u: AuthUser) {
    const { slabs, charges, ...data } = b;
    if (data.kind === 'CUSTOMER') data.vendorId = null;
    const c = await this.prisma.rateContract.create({
      data: { ...data, slabs: { create: slabs }, charges: { create: charges } },
      include: { slabs: true, charges: true },
    });
    await audit(this.prisma, u.id, 'contract', c.id, 'create');
    return c;
  }

  /** Replaces the whole contract including slabs and charges. */
  @Patch('contracts/:id')
  @RequirePermission('contracts:update')
  async update(@Param('id') id: string, @ZodBody(ContractSchema) b: ContractInput, @CurrentUser() u: AuthUser) {
    const { slabs, charges, ...data } = b;
    const old = await this.prisma.rateContract.findUnique({ where: { id }, include: { slabs: true, charges: true } });
    const c = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.rateContract.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException();
      if (existing.kind !== data.kind) throw new BadRequestException('Contract kind cannot change');
      await tx.rateSlab.deleteMany({ where: { contractId: id } });
      await tx.contractCharge.deleteMany({ where: { contractId: id } });
      return tx.rateContract.update({
        where: { id },
        data: { ...data, slabs: { create: slabs }, charges: { create: charges } },
        include: { slabs: true, charges: true },
      });
    });
    await auditChange(this.prisma, u.id, 'contract', id, contractShape(old), contractShape(c));
    return c;
  }
}

/** A contract as one flat record for the history: slab and charge rows become short text lines. */
function contractShape(c: (Record<string, unknown> & { slabs: Record<string, unknown>[]; charges: Record<string, unknown>[] }) | null) {
  if (!c) return {};
  const { slabs, charges, id: _id, createdAt: _c, updatedAt: _u, ...rest } = c;
  const line = (r: Record<string, unknown>) => Object.entries(r).filter(([k, v]) => !/^(id|contractId|createdAt|updatedAt)$/.test(k) && v !== null && v !== '').map(([k, v]) => `${k}=${String(v)}`).join(' ');
  return { ...rest, slabs: slabs.map(line).sort().join('\n'), charges: charges.map(line).sort().join('\n') };
}

@Module({ providers: [RatesService, RulesService], controllers: [RatesController], exports: [RatesService, RulesService] })
export class RatesModule {}
