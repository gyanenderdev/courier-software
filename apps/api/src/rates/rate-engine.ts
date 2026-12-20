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
  weight: Num;
}

export interface WeightResult {
  actualWeight: Decimal;
  volumetricWeight: Decimal;
  chargeableWeight: Decimal;
  /** chargeable weight of each box, used by box-wise contracts */
  boxChargeable: Decimal[];
}

export class RateError extends Error {}

/** Actual, volumetric (L x B x H / divisor) and chargeable weight, rounded up to `rounding` kg. */
export function computeWeights(input: {
  boxes: Box[];
  actualWeight?: Num;
  volumetricDivisor: number;
  rounding: Num;
}): WeightResult {
  const divisor = input.volumetricDivisor || 5000;
  let actual = D(0);
  let volumetric = D(0);
  const boxChargeable: Decimal[] = [];
  for (const b of input.boxes) {
    const vol = D(b.length).mul(b.breadth).mul(b.height).div(divisor);
    actual = actual.add(b.weight);
    volumetric = volumetric.add(vol);
    boxChargeable.push(roundUpWeight(Decimal.max(D(b.weight), vol), input.rounding));
  }
  // An explicit total (e.g. weighed on the scale) wins over the sum of boxes.
  if (input.actualWeight !== undefined && input.actualWeight !== null && D(input.actualWeight).gt(0)) {
    actual = D(input.actualWeight);
  }
  const chargeable = roundUpWeight(Decimal.max(actual, volumetric), input.rounding);
  return {
    actualWeight: actual.toDecimalPlaces(3),
    volumetricWeight: volumetric.toDecimalPlaces(3),
    chargeableWeight: chargeable,
    boxChargeable,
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

export function computeRate(contract: ContractInput, weights: WeightResult, vendorFscPercent: Num = 0): RateResult {
  if (!contract.slabs.length) throw new RateError('Contract has no slabs');

  let freight =
    contract.basis === 'BOX'
      ? weights.boxChargeable.reduce((sum, w) => sum.add(slabPrice(contract.slabs, w)), D(0))
      : slabPrice(contract.slabs, weights.chargeableWeight);

  if (contract.basis === 'BOX' && weights.boxChargeable.length === 0) {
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
    if (c.applyFsc) fscBase = fscBase.add(amount);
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
