import { describe, expect, it } from 'vitest';
import { ageing, recoStatus, statement } from './ledger';

const d = (s: string) => new Date(s + 'T00:00:00Z');

describe('statement', () => {
  const entries = [
    { date: d('2026-11-01'), type: 'INVOICE', ref: 'I1', id: '1', debit: 1000, credit: 0 },
    { date: d('2026-11-20'), type: 'RECEIPT', ref: 'R1', id: '2', debit: 0, credit: 600 },
    { date: d('2026-12-01'), type: 'INVOICE', ref: 'I2', id: '3', debit: 500.5, credit: 0 },
    { date: d('2026-12-01'), type: 'RECEIPT', ref: 'R2', id: '4', debit: 0, credit: 100 },
    { date: d('2026-12-05'), type: 'CREDIT_NOTE', ref: 'C1', id: '5', debit: 0, credit: 50 },
  ];

  it('keeps a running balance, invoices before receipts on the same day', () => {
    const s = statement(entries);
    expect(s.rows.map((r) => r.ref)).toEqual(['I1', 'R1', 'I2', 'R2', 'C1']);
    expect(s.rows.map((r) => r.balance.toNumber())).toEqual([1000, 400, 900.5, 800.5, 750.5]);
    expect(s.closing.toNumber()).toBe(750.5);
  });

  it('rolls earlier entries into the opening balance and stops at `to`', () => {
    const s = statement(entries, d('2026-12-01'), d('2026-12-02'));
    expect(s.opening.toNumber()).toBe(400);
    expect(s.rows.map((r) => r.ref)).toEqual(['I2', 'R2']);
    expect(s.totalDebit.toNumber()).toBe(500.5);
    expect(s.totalCredit.toNumber()).toBe(100);
    expect(s.closing.toNumber()).toBe(800.5);
  });
});

describe('ageing', () => {
  it('buckets by days since invoice date', () => {
    const a = ageing(
      [
        { date: d('2026-12-10'), outstanding: 100 },
        { date: d('2026-11-01'), outstanding: 200 },
        { date: d('2026-10-01'), outstanding: 300 },
        { date: d('2026-08-01'), outstanding: 400 },
      ],
      d('2026-12-20'),
    );
    expect(Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.toNumber()]))).toEqual({ '0-30': 100, '31-60': 200, '61-90': 300, '90+': 400 });
  });
});

describe('recoStatus', () => {
  it('classifies vendor bill lines', () => {
    expect(recoStatus({ found: false, duplicate: false, billed: 10, expected: 10 })).toBe('NOT_FOUND');
    expect(recoStatus({ found: true, duplicate: true, billed: 10, expected: 10 })).toBe('DUPLICATE');
    expect(recoStatus({ found: true, duplicate: false, billed: 10, expected: null })).toBe('NO_COST');
    expect(recoStatus({ found: true, duplicate: false, billed: 1000.5, expected: 1000 })).toBe('MATCHED');
    expect(recoStatus({ found: true, duplicate: false, billed: 1100, expected: 1000 })).toBe('HIGHER');
    expect(recoStatus({ found: true, duplicate: false, billed: 900, expected: 1000 })).toBe('LOWER');
  });
});
