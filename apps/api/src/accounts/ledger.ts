import { D, Decimal, money, Num } from '../common/money';

export interface LedgerEntry {
  date: Date;
  type: string; // INVOICE | RECEIPT | CREDIT_NOTE | DEBIT_NOTE | BILL | PAYMENT
  ref: string;
  id: string;
  narration?: string;
  debit: Num;
  credit: Num;
}

export interface LedgerRow extends Omit<LedgerEntry, 'debit' | 'credit'> {
  debit: Decimal;
  credit: Decimal;
  balance: Decimal;
}

/**
 * Running-balance statement. Balance = opening + debits - credits, so for a
 * customer a positive balance is money they owe us; for a vendor ledger the
 * caller puts bills on the credit side and a negative balance is what we owe.
 * Entries before `from` roll into the opening balance.
 */
export function statement(entries: LedgerEntry[], from?: Date, to?: Date) {
  const order: Record<string, number> = { OPENING: -1, REFUND: 3, INVOICE: 0, BILL: 0, DEBIT_NOTE: 1, CREDIT_NOTE: 2, RECEIPT: 3, PAYMENT: 3 };
  // Same calendar day: invoices first, then notes, then money, whatever the time of entry.
  const day = (d: Date) => Math.floor(d.getTime() / 86_400_000);
  const sorted = [...entries].sort(
    (a, b) => day(a.date) - day(b.date) || (order[a.type] ?? 9) - (order[b.type] ?? 9) || a.date.getTime() - b.date.getTime() || a.ref.localeCompare(b.ref),
  );
  let opening = D(0);
  let balance = D(0);
  let totalDebit = D(0);
  let totalCredit = D(0);
  const rows: LedgerRow[] = [];
  for (const e of sorted) {
    if (to && e.date > to) continue;
    const dr = money(e.debit);
    const cr = money(e.credit);
    if (from && e.date < from) {
      opening = opening.add(dr).sub(cr);
      balance = opening;
      continue;
    }
    balance = balance.add(dr).sub(cr);
    totalDebit = totalDebit.add(dr);
    totalCredit = totalCredit.add(cr);
    rows.push({ ...e, debit: dr, credit: cr, balance });
  }
  return { opening: money(opening), rows, totalDebit: money(totalDebit), totalCredit: money(totalCredit), closing: money(balance) };
}

export const AGE_BUCKETS = ['0-30', '31-60', '61-90', '90+'] as const;

/** Splits open invoice amounts into age buckets by days since the invoice date. */
export function ageing(open: { date: Date; outstanding: Num }[], asOf: Date) {
  const buckets: Record<(typeof AGE_BUCKETS)[number], Decimal> = { '0-30': D(0), '31-60': D(0), '61-90': D(0), '90+': D(0) };
  for (const o of open) {
    const days = Math.floor((asOf.getTime() - o.date.getTime()) / 86_400_000);
    const k = days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
    buckets[k] = buckets[k].add(o.outstanding);
  }
  return Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, money(v)])) as Record<(typeof AGE_BUCKETS)[number], Decimal>;
}

export type RecoStatus = 'MATCHED' | 'HIGHER' | 'LOWER' | 'NOT_FOUND' | 'NO_COST' | 'DUPLICATE';

/** Compares what the vendor billed with what we expected for one AWB. */
export function recoStatus(line: { found: boolean; duplicate: boolean; billed: Num; expected: Num | null | undefined }, tolerance: Num = 1): RecoStatus {
  if (!line.found) return 'NOT_FOUND';
  if (line.duplicate) return 'DUPLICATE';
  if (line.expected === null || line.expected === undefined) return 'NO_COST';
  const diff = D(line.billed).sub(line.expected);
  if (diff.abs().lte(tolerance)) return 'MATCHED';
  return diff.gt(0) ? 'HIGHER' : 'LOWER';
}
