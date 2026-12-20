/**
 * Sales billing of one AWB (the "Sales Billing" tab of the booking form).
 * Pure functions, no database.
 *
 * Starts from the contract price (freight, FSC %, contract charges) and applies
 * what the user changed by hand:
 *  - freight:        manual freight amount, or
 *  - freightPerKg:   freight = rate x chargeable weight
 *  - fscPercent:     a different fuel surcharge %, 0 switches FSC off
 *  - charges:        the charge lines (replaces the contract charges); a line
 *                    can be outside GST (taxable = false), e.g. duty
 *  - discountPercent (of freight) and discountAmount: taken off the taxable value
 *  - grandTotal:     the total the customer should pay incl. GST; freight is
 *                    worked back from it ("reverse calculation"). Freight never
 *                    goes below zero.
 *
 *   taxable    = freight + FSC + taxable charges - discount
 *   nonTaxable = charges outside GST
 *   grandTotal = taxable + GST on taxable + nonTaxable
 */
import { D, Decimal, money, Num } from '../common/money';
import { RateError } from './rate-engine';

export interface SalesChargeLine {
  code: string;
  name: string;
  amount: Num;
  applyFsc?: boolean;
  taxable?: boolean;
}

export interface SalesOverride {
  freight?: number | null;
  freightPerKg?: number | null;
  fscPercent?: number | null;
  charges?: SalesChargeLine[] | null;
  discountPercent?: number | null;
  discountAmount?: number | null;
  grandTotal?: number | null;
}

export interface SalesBase {
  chargeableWeight: Num;
  freight: Num;
  fscPercent: Num;
  charges: SalesChargeLine[];
}

export interface SalesResult {
  freight: Decimal;
  fscPercent: Decimal;
  fuelSurcharge: Decimal;
  charges: { code: string; name: string; amount: Decimal; applyFsc: boolean; taxable: boolean }[];
  otherCharges: Decimal; // all charge lines, taxable or not
  discount: Decimal;
  nonTaxableAmount: Decimal;
  taxableAmount: Decimal;
  gst: Decimal;
  grandTotal: Decimal;
  manual: boolean;
}

const has = (v: number | null | undefined): v is number => v !== null && v !== undefined && !Number.isNaN(v);

function normCharges(lines: SalesChargeLine[]) {
  return lines.map((c) => ({
    code: c.code,
    name: c.name,
    amount: money(c.amount),
    applyFsc: !!c.applyFsc,
    taxable: c.taxable !== false,
  }));
}

function forward(freight: Decimal, fscPercent: Decimal, charges: ReturnType<typeof normCharges>, discPct: Decimal, discAmt: Decimal, gstRate: Num) {
  if (charges.some((c) => c.amount.lt(0))) throw new RateError('A charge can not be negative');
  const fscBase = charges.filter((c) => c.applyFsc).reduce((s, c) => s.add(c.amount), freight);
  const fuelSurcharge = money(fscBase.mul(fscPercent).div(100));
  const taxableCharges = charges.filter((c) => c.taxable).reduce((s, c) => s.add(c.amount), D(0));
  const nonTaxable = money(charges.filter((c) => !c.taxable).reduce((s, c) => s.add(c.amount), D(0)));
  const gross = freight.add(fuelSurcharge).add(taxableCharges);
  const discount = money(freight.mul(discPct).div(100).add(discAmt));
  if (discount.gt(gross)) throw new RateError('Discount is more than the taxable value');
  const taxableAmount = money(gross.sub(discount));
  const gst = money(taxableAmount.mul(gstRate).div(100));
  return {
    freight,
    fscPercent,
    fuelSurcharge,
    charges,
    otherCharges: money(charges.reduce((s, c) => s.add(c.amount), D(0))),
    discount,
    nonTaxableAmount: nonTaxable,
    taxableAmount,
    gst,
    grandTotal: money(taxableAmount.add(gst).add(nonTaxable)),
  };
}

export function applySalesBilling(base: SalesBase, o: SalesOverride | null | undefined, gstRate: Num): SalesResult {
  o = o ?? {};
  const cw = D(base.chargeableWeight);
  const fscPercent = D(has(o.fscPercent) ? o.fscPercent : base.fscPercent);
  if (fscPercent.lt(0)) throw new RateError('FSC % can not be negative');
  const charges = normCharges(o.charges ?? base.charges);
  const discPct = D(o.discountPercent ?? 0);
  const discAmt = D(o.discountAmount ?? 0);
  if (discPct.lt(0) || discPct.gt(100)) throw new RateError('Discount % must be between 0 and 100');
  if (discAmt.lt(0)) throw new RateError('Discount can not be negative');

  let freight: Decimal;
  if (has(o.grandTotal)) {
    freight = reverseFreight(D(o.grandTotal), fscPercent, charges, discPct, discAmt, gstRate);
  } else if (has(o.freight)) {
    freight = money(o.freight);
  } else if (has(o.freightPerKg)) {
    freight = money(D(o.freightPerKg).mul(cw));
  } else {
    freight = money(base.freight);
  }
  if (freight.lt(0)) throw new RateError('Freight can not be negative');

  const manual = Object.values(o).some((v) => v !== null && v !== undefined);
  return { ...forward(freight, fscPercent, charges, discPct, discAmt, gstRate), manual };
}

/**
 * Freight that gives `target` as the grand total. The total is linear in the
 * freight (factor (1 + FSC% - discount%) x (1 + GST%)), so solve once and then
 * correct paise lost to rounding.
 */
function reverseFreight(target: Decimal, fscPercent: Decimal, charges: ReturnType<typeof normCharges>, discPct: Decimal, discAmt: Decimal, gstRate: Num): Decimal {
  if (target.lt(0)) throw new RateError('Grand total can not be negative');
  const perRupee = D(1).add(fscPercent.div(100)).sub(discPct.div(100)).mul(D(1).add(D(gstRate).div(100)));
  if (perRupee.lte(0)) throw new RateError('Discount % is too high to work freight back from the total');
  const atZero = forwardSafe(D(0), fscPercent, charges, discPct, discAmt, gstRate);
  if (atZero === null || target.lt(atZero)) {
    throw new RateError(`Grand total is too low: charges alone come to ${atZero ?? 'more than that'}; freight can not go below zero`);
  }
  let freight = money(target.sub(atZero).div(perRupee));
  for (let i = 0; i < 4; i++) {
    const t = forward(freight, fscPercent, charges, discPct, discAmt, gstRate).grandTotal;
    const diff = target.sub(t);
    if (diff.isZero()) break;
    const step = money(diff.div(perRupee));
    freight = money(freight.add(step.isZero() ? (diff.gt(0) ? 0.01 : -0.01) : step));
    if (freight.lt(0)) freight = D(0);
  }
  return freight;
}

function forwardSafe(...args: Parameters<typeof forward>): Decimal | null {
  try {
    return forward(...args).grandTotal;
  } catch {
    return null;
  }
}

/** Sales base from a stored contract quote (rateBreakup.sale). */
export function salesBaseFromQuote(sale: { chargeableWeight: Num; freight: Num; fscPercent: Num; charges?: { code: string; name: string; amount: Num }[] }): SalesBase {
  return {
    chargeableWeight: sale.chargeableWeight,
    freight: sale.freight,
    fscPercent: sale.fscPercent,
    charges: (sale.charges ?? []).map((c) => ({ code: c.code, name: c.name, amount: c.amount, applyFsc: (c as any).applyFsc ?? false, taxable: true })),
  };
}
