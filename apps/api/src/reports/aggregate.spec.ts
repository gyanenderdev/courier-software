import { describe, expect, it } from 'vitest';
import { ageDays, istDay, istMonth, istRange, misRows } from './aggregate';

describe('report helpers', () => {
  it('uses India dates', () => {
    expect(istDay(new Date('2026-12-19T19:00:00Z'))).toBe('2026-12-20'); // 00:30 IST
    expect(istDay(new Date('2026-12-19T18:00:00Z'))).toBe('2026-12-19'); // 23:30 IST
    expect(istMonth(new Date('2026-11-30T20:00:00Z'))).toBe('2026-12');
    const r = istRange('2026-12-01', '2026-12-31');
    expect(r.gte.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(r.lte.toISOString()).toBe('2026-12-31T18:29:59.999Z');
  });

  it('groups AWBs, counts missing cost and computes margin', () => {
    const { rows, total } = misRows(
      [
        { key: 'A', label: 'Alpha', pieces: 1, actualWeight: 2, chargeableWeight: 2.5, sale: 1000, purchase: 700 },
        { key: 'B', label: 'Beta', pieces: 2, actualWeight: 1, chargeableWeight: 1, sale: 3000, purchase: null },
        { key: 'A', label: 'Alpha', pieces: 3, actualWeight: 4, chargeableWeight: 4, sale: 1000, purchase: 900 },
      ],
      false,
    );
    expect(rows.map((r) => r.key)).toEqual(['B', 'A']); // biggest sale first
    const a = rows[1];
    expect([a.awbs, a.pieces, a.chargeableWeight.toNumber(), a.sale.toNumber(), a.purchase.toNumber(), a.profit.toNumber(), a.marginPct.toNumber()]).toEqual([2, 4, 6.5, 2000, 1600, 400, 20]);
    expect(rows[0].noCost).toBe(1);
    expect([total.awbs, total.sale.toNumber(), total.noCost]).toEqual([3, 5000, 1]);
    expect(misRows([{ key: '2026-12-02', label: 'x', pieces: 1, actualWeight: 1, chargeableWeight: 1, sale: 1, purchase: 1 }, { key: '2026-12-01', label: 'y', pieces: 1, actualWeight: 1, chargeableWeight: 1, sale: 9, purchase: 1 }], true).rows[0].key).toBe('2026-12-01');
  });

  it('counts age in India days', () => {
    expect(ageDays(new Date('2026-12-18T19:00:00Z'), new Date('2026-12-20T05:00:00Z'))).toBe(1);
    expect(ageDays(new Date('2026-12-20T05:00:00Z'), new Date('2026-12-19T05:00:00Z'))).toBe(0);
  });
});
