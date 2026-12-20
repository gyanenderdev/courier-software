import { D, Decimal, money, Num } from '../common/money';

/** India time: report days and months follow the office clock, not UTC. */
const IST_MS = 330 * 60_000;
export const istDay = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
export const istMonth = (d: Date) => istDay(d).slice(0, 7);
/** Start of `from` and end of `to` (YYYY-MM-DD) in India time. */
export const istRange = (from: string, to: string) => ({ gte: new Date(`${from}T00:00:00+05:30`), lte: new Date(`${to}T23:59:59.999+05:30`) });

export interface MisInput {
  key: string;
  label: string;
  pieces: number;
  actualWeight: Num;
  chargeableWeight: Num;
  sale: Num;
  purchase: Num | null;
}

export interface MisRow {
  key: string;
  label: string;
  awbs: number;
  pieces: number;
  actualWeight: Decimal;
  chargeableWeight: Decimal;
  sale: Decimal;
  purchase: Decimal;
  /** AWBs with no purchase cost yet; their profit is not known. */
  noCost: number;
  profit: Decimal;
  marginPct: Decimal;
}

const blank = (key: string, label: string): MisRow => ({
  key, label, awbs: 0, pieces: 0, actualWeight: D(0), chargeableWeight: D(0), sale: D(0), purchase: D(0), noCost: 0, profit: D(0), marginPct: D(0),
});

function finish(r: MisRow): MisRow {
  const sale = money(r.sale);
  const purchase = money(r.purchase);
  const profit = money(sale.sub(purchase));
  return { ...r, sale, purchase, profit, actualWeight: r.actualWeight.toDecimalPlaces(3), chargeableWeight: r.chargeableWeight.toDecimalPlaces(3), marginPct: sale.gt(0) ? profit.div(sale).mul(100).toDecimalPlaces(1) : D(0) };
}

/** Groups AWBs by key. Rows keep first-seen order unless `sortByKey`, totals are summed the same way. */
export function misRows(input: MisInput[], sortByKey: boolean) {
  const map = new Map<string, MisRow>();
  const total = blank('TOTAL', 'Total');
  for (const s of input) {
    const r = map.get(s.key) ?? blank(s.key, s.label);
    for (const t of [r, total]) {
      t.awbs += 1;
      t.pieces += s.pieces;
      t.actualWeight = t.actualWeight.add(s.actualWeight);
      t.chargeableWeight = t.chargeableWeight.add(s.chargeableWeight);
      t.sale = t.sale.add(s.sale);
      if (s.purchase === null) t.noCost += 1;
      else t.purchase = t.purchase.add(s.purchase);
    }
    map.set(s.key, r);
  }
  const rows = [...map.values()].map(finish);
  rows.sort(sortByKey ? (a, b) => a.key.localeCompare(b.key) : (a, b) => b.sale.cmp(a.sale));
  return { rows, total: finish(total) };
}

/** Whole days between two instants (by India date), never negative. */
export const ageDays = (from: Date, to: Date) => Math.max(0, Math.round((Date.parse(istDay(to)) - Date.parse(istDay(from))) / 86_400_000));
