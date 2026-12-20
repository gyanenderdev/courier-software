import { describe, expect, it } from 'vitest';
import { D } from '../common/money';
import { addTatDays, istDay, matchRule, modifierAmount } from './rules';

const at = new Date('2026-12-20T06:00:00Z');

describe('rule masters', () => {
  it('matches only when every set field fits, and scores by fields set', () => {
    const ctx = { at, customerId: 'c1', serviceId: 's1', destCountry: 'AU', pieces: 3, chargeableWeight: 12 };
    expect(matchRule({}, ctx)).toBe(0);
    expect(matchRule({ customer: 'c1', destCountries: ['AU', 'NZ'] }, ctx)).toBe(2);
    expect(matchRule({ customer: 'c2' }, ctx)).toBeNull();
    expect(matchRule({ minWeight: 10, maxWeight: 20 }, ctx)).toBe(1);
    expect(matchRule({ maxPieces: 2 }, ctx)).toBeNull();
    expect(matchRule({ from: '2026-12-21' }, ctx)).toBeNull();
    expect(matchRule({ till: '2026-12-19' }, ctx)).toBeNull();
    expect(matchRule({ destZone: 'z1' }, ctx, { destZoneIds: ['z1'] })).toBe(1);
    expect(matchRule({ contents: ['LITHIUM'] }, { ...ctx, contents: 'Phone with lithium battery' })).toBe(1);
    expect(matchRule({ minDimension: 120 }, { ...ctx, boxes: [{ weight: 5, maxSide: 80 }, { weight: 9, maxSide: 130 }] })).toBe(1);
  });

  it('works out rate-modifier amounts', () => {
    const ctx = { at, pieces: 4, chargeableWeight: 2.2, declaredValue: 50_000 };
    expect(modifierAmount({ fixedAmount: 100 }, ctx, D(1000), D(100)).toNumber()).toBe(100);
    expect(modifierAmount({ fixedAmount: 25, ratePer: 'PCS' }, ctx, D(1000), D(100)).toNumber()).toBe(100);
    expect(modifierAmount({ fixedAmount: 10, ratePer: 'HALF_KG' }, ctx, D(1000), D(100)).toNumber()).toBe(50);
    expect(modifierAmount({ pctFreightFsc: 10 }, ctx, D(1000), D(100)).toNumber()).toBe(110);
    expect(modifierAmount({ pctValue: 0.1, minAmount: 75 }, ctx, D(1000), D(100)).toNumber()).toBe(75);
  });

  it('adds TAT days skipping holidays', () => {
    expect(istDay(addTatDays(at, 3, new Set()))).toBe('2026-12-23');
    expect(istDay(addTatDays(at, 3, new Set(['2026-12-21', '2026-12-25'])))).toBe('2026-12-24');
  });
});
