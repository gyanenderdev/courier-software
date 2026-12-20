import { Decimal } from '../generated/prisma/internal/prismaNamespace';

export { Decimal };
export type Num = Decimal | number | string;

export const D = (v: Num | null | undefined): Decimal => new Decimal(v ?? 0);

/** Round to 2 decimals, half up (paise). */
export const money = (v: Num): Decimal => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Round weight up to the next multiple of `step` kg (e.g. 0.5). */
export function roundUpWeight(weight: Num, step: Num): Decimal {
  const w = D(weight);
  const s = D(step);
  if (s.lte(0)) return w.toDecimalPlaces(3);
  return w.div(s).ceil().mul(s).toDecimalPlaces(3);
}
