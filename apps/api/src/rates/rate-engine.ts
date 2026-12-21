/**
 * Rate engine: pure functions, no database. Given a contract (slabs + charges),
 * a fuel surcharge % and the shipment weights, return the price breakup.
 *
 * Slab rules (weights in kg, `from` exclusive, `to` inclusive):
 *  - FLAT:       fixed price for any weight in the slab
 *  - PER_KG:     rate x weight
 *  - ADDITIONAL: price at the slab's start weight (from the earlier slabs)
 *                + rate for every `step` kg (or part of it) above the start
 */
import { D, Decimal, money, Num, roundUpWeight } from '../common/money';

export type SlabType = 'FLAT' | 'PER_KG' | 'ADDITIONAL';

export interface Slab {
  fromWeight: Num;
  toWeight: Num;
  type: SlabType;
  rate: Num;
  step?: Num;
}

export interface Charge {
  code: string;
  name: string;
  basis: string; // FIXED | PER_KG | PERCENT
  amount: Num;
  applyFsc: boolean;
}

export interface ContractInput {
  basis: 'WEIGHT' | 'BOX';
  minFreight: Num;
  fscPercent?: Num | null;
  slabs: Slab[];
  charges?: Charge[];
}

export interface Box {
  length: Num;
  breadth: Num;
  height: Num;
  /** weight of ONE box, kg */
  weight: Num;
  /** number of same-size boxes on this row (default 1) */
  count?: number;
}

export interface WeightResult {
  actualWeight: Decimal;
  volumetricWeight: Decimal;
  chargeableWeight: Decimal;
  /** chargeable weight of each box, used by box-wise contracts */
  boxChargeable: Decimal[];
  /** which weight decided the chargeable weight */
  basis?: 'ACTUAL' | 'VOLUMETRIC' | 'HALF' | 'CONSIGNER' | 'ADD' | 'MANUAL';
}

/**
 * Weight rules (ITD "CFT contract") for a customer / service:
 *  - volumetricDivisor: L x B x H / divisor; 0 = no volumetric weight at all
 *  - multiplier:        volumetric weight x multiplier (e.g. 1.2 for oversize lanes)
 *  - volDiscountPercent: volumetric weight reduced by this % before comparing
 *  - halfWeight:        when volumetric is higher, charge actual + half the difference
 *  - lineWise:          chargeable worked out and rounded box by box, then added up
 */
export interface WeightRules {
  volumetricDivisor: number;
  rounding: Num;
  multiplier?: Num;
  volDiscountPercent?: Num;
  halfWeight?: boolean;
  lineWise?: boolean;
  /** Rounding of each line (line-wise); default `rounding`, 0 = not rounded. */
  lineRounding?: Num | null;
  /** Total chargeable weight is not rounded. */
  noTotalRounding?: boolean;
  /** Chargeable = actual weight (volumetric ignored for billing). */
  actualOnly?: boolean;
  /** Volumetric weight rounded up to 3 decimals. */
  volUp3?: boolean;
}

export class RateError extends Error {}

/** Chargeable of one actual / volumetric pair under the rules (not rounded). */
function chargeOf(actual: Decimal, vol: Decimal, halfWeight: boolean): { w: Decimal; basis: 'ACTUAL' | 'VOLUMETRIC' | 'HALF' } {
  if (vol.lte(actual)) return { w: actual, basis: 'ACTUAL' };
  if (halfWeight) return { w: actual.add(vol.sub(actual).div(2)), basis: 'HALF' };
  return { w: vol, basis: 'VOLUMETRIC' };
}

/**
 * Actual, volumetric and chargeable weight, rounded up to `rounding` kg.
 * Total chargeable = the highest of (actual vs volumetric under the rules),
 * the consigner's declared weight and the ADD (minimum) weight.
 */
export function computeWeights(input: WeightRules & {
  boxes: Box[];
  actualWeight?: Num;
  consignerWeight?: Num | null;
  addWeight?: Num | null;
}): WeightResult {
  // `|| 5000` keeps old data (divisor missing) working; an explicit rule of 0 switches volumetric off.
  const divisor = input.volumetricDivisor === 0 ? 0 : input.volumetricDivisor || 5000;
  const factor = D(input.multiplier ?? 1).mul(D(100).sub(D(input.volDiscountPercent ?? 0))).div(100);
  const half = !!input.halfWeight;
  const lineStep = input.lineRounding ?? input.rounding;
  const totalStep = input.noTotalRounding ? 0 : input.rounding;
  const volOf = (v: Decimal) => (input.volUp3 ? v.mul(1000).ceil().div(1000) : v);
  const pick = (a: Decimal, v: Decimal) => (input.actualOnly ? { w: a, basis: 'ACTUAL' as const } : chargeOf(a, v, half));
  let actual = D(0);
  let volumetric = D(0);
  let lineSum = D(0);
  const boxChargeable: Decimal[] = [];
  for (const b of input.boxes) {
    const n = Math.max(1, Math.floor(b.count ?? 1));
    const vol1 = divisor ? volOf(D(b.length).mul(b.breadth).mul(b.height).div(divisor).mul(factor)) : D(0);
    const one = roundUpWeight(pick(D(b.weight), vol1).w, input.lineWise ? lineStep : input.rounding);
    for (let i = 0; i < n; i++) boxChargeable.push(one);
    actual = actual.add(D(b.weight).mul(n));
    volumetric = volumetric.add(vol1.mul(n));
    lineSum = lineSum.add(one.mul(n));
  }
  // An explicit total (e.g. weighed on the scale) wins over the sum of boxes.
  const scale = input.actualWeight !== undefined && input.actualWeight !== null && D(input.actualWeight).gt(0);
  if (scale) actual = D(input.actualWeight!);

  volumetric = volOf(volumetric);
  const best = pick(actual, volumetric);
  let chargeable = roundUpWeight(best.w, totalStep);
  let basis: WeightResult['basis'] = best.basis;
  // Line-wise: each row rounded on its own (only when the boxes carry the weights).
  if (input.lineWise && input.boxes.length && !scale && lineSum.gt(chargeable)) {
    chargeable = lineSum.toDecimalPlaces(3);
  }
  for (const [w, b] of [[input.consignerWeight, 'CONSIGNER'], [input.addWeight, 'ADD']] as const) {
    if (w !== undefined && w !== null && D(w).gt(0)) {
      const r = roundUpWeight(w, totalStep);
      if (r.gt(chargeable)) {
        chargeable = r;
        basis = b;
      }
    }
  }
  return {
    actualWeight: actual.toDecimalPlaces(3),
    volumetricWeight: volumetric.toDecimalPlaces(3),
    chargeableWeight: chargeable,
    boxChargeable,
    basis,
  };
}

function sortSlabs(slabs: Slab[]): Slab[] {
  return [...slabs].sort((a, b) => D(a.fromWeight).cmp(D(b.fromWeight)));
}

/** Price of `weight` kg using the slab table. */
export function slabPrice(slabs: Slab[], weight: Num): Decimal {
  const sorted = sortSlabs(slabs);
  const w = D(weight);
  if (w.lte(0)) throw new RateError('Weight must be greater than zero');
  const idx = sorted.findIndex((s) => w.gt(s.fromWeight) && w.lte(s.toWeight));
  if (idx === -1) throw new RateError(`No rate slab covers ${w.toString()} kg`);
  const slab = sorted[idx];
  switch (slab.type) {
    case 'FLAT':
      return D(slab.rate);
    case 'PER_KG':
      return D(slab.rate).mul(w);
    case 'ADDITIONAL': {
      const from = D(slab.fromWeight);
      const base = from.gt(0) ? slabPrice(sorted.slice(0, idx), from) : D(0);
      const step = D(slab.step ?? 0.5);
      if (step.lte(0)) throw new RateError('ADDITIONAL slab needs a step > 0');
      const units = w.sub(from).div(step).ceil();
      return base.add(units.mul(slab.rate));
    }
    default:
      throw new RateError(`Unknown slab type ${(slab as Slab).type}`);
  }
}

export interface ChargeLine {
  code: string;
  name: string;
  amount: Decimal;
  applyFsc?: boolean;
}

export interface RateResult {
  chargeableWeight: Decimal;
  freight: Decimal;
  minFreightApplied: boolean;
  fscPercent: Decimal;
  fuelSurcharge: Decimal;
  charges: ChargeLine[];
  otherCharges: Decimal;
  taxableAmount: Decimal;
}

/**
 * Switches that change how the price is worked out:
 *  - freight: PARCEL prices every parcel on its own (like a box-wise contract);
 *    AVERAGE prices the average chargeable weight per parcel x parcels
 *  - fscOnCharges: false = fuel surcharge on freight only, never on other charges
 */
export interface RateOptions {
  freight?: 'TOTAL' | 'PARCEL' | 'AVERAGE';
  fscOnCharges?: boolean;
}

export function computeRate(contract: ContractInput, weights: WeightResult, vendorFscPercent: Num = 0, opts: RateOptions = {}): RateResult {
  if (!contract.slabs.length) throw new RateError('Contract has no slabs');

  const parcels = weights.boxChargeable.length;
  const byParcel = contract.basis === 'BOX' || (opts.freight === 'PARCEL' && parcels > 0);
  let freight: Decimal;
  if (byParcel) freight = weights.boxChargeable.reduce((sum, w) => sum.add(slabPrice(contract.slabs, w)), D(0));
  else if (opts.freight === 'AVERAGE' && parcels > 1) freight = slabPrice(contract.slabs, weights.chargeableWeight.div(parcels).toDecimalPlaces(3)).mul(parcels);
  else freight = slabPrice(contract.slabs, weights.chargeableWeight);

  if (contract.basis === 'BOX' && parcels === 0) {
    throw new RateError('Box-wise contract needs box dimensions');
  }

  let minFreightApplied = false;
  if (freight.lt(contract.minFreight)) {
    freight = D(contract.minFreight);
    minFreightApplied = true;
  }
  freight = money(freight);

  const charges: ChargeLine[] = [];
  let fscBase = freight;
  for (const c of contract.charges ?? []) {
    let amount: Decimal;
    if (c.basis === 'PER_KG') amount = D(c.amount).mul(weights.chargeableWeight);
    else if (c.basis === 'PERCENT') amount = freight.mul(c.amount).div(100);
    else amount = D(c.amount);
    amount = money(amount);
    charges.push({ code: c.code, name: c.name, amount, applyFsc: c.applyFsc });
    if (c.applyFsc && opts.fscOnCharges !== false) fscBase = fscBase.add(amount);
  }

  const fscPercent = D(contract.fscPercent ?? vendorFscPercent);
  const fuelSurcharge = money(fscBase.mul(fscPercent).div(100));
  const otherCharges = charges.reduce((s, c) => s.add(c.amount), D(0));
  return {
    chargeableWeight: weights.chargeableWeight,
    freight,
    minFreightApplied,
    fscPercent,
    fuelSurcharge,
    charges,
    otherCharges: money(otherCharges),
    taxableAmount: money(freight.add(fuelSurcharge).add(otherCharges)),
  };
}

export interface GstResult {
  cgst: Decimal;
  sgst: Decimal;
  igst: Decimal;
  total: Decimal;
}

/** Same state -> CGST + SGST (half each); different state -> IGST. */
export function computeGst(taxable: Num, ratePercent: Num, sameState: boolean): GstResult {
  const t = D(taxable);
  const tax = money(t.mul(ratePercent).div(100));
  if (sameState) {
    const half = money(tax.div(2));
    const other = tax.sub(half);
    return { cgst: half, sgst: other, igst: D(0), total: money(t.add(tax)) };
  }
  return { cgst: D(0), sgst: D(0), igst: tax, total: money(t.add(tax)) };
}
