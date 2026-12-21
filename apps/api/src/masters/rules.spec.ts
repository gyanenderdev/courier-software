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
    expect(matchRule({ destHub: 'h2' }, { ...ctx, destHubId: 'h2' })).toBe(1);
    expect(matchRule({ destHub: 'h2' }, { ...ctx, destHubId: 'h3' })).toBeNull();
    expect(matchRule({ destHub: 'h2' }, ctx)).toBeNull();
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

describe('ITD rate modifier extras', () => {
  const ctx = { at, destCountry: 'US', chargeableWeight: 12, declaredValue: 50_000, pieces: 2, destState: 'CA', destCity: 'Los Angeles', originState: 'Delhi', paymentMode: 'CASH', csbForm: 'CSB_V' };
  it('matches states, cities, payment, CSB and high value', () => {
    expect(matchRule({ destStates: ['ca', 'ny'], originStates: ['DELHI'] }, ctx)).toBe(2);
    expect(matchRule({ destCities: ['SAN JOSE'] }, ctx)).toBeNull();
    expect(matchRule({ paymentMethod: 'cash', csbV: true }, ctx)).toBe(2);
    expect(matchRule({ csbIV: true }, ctx)).toBeNull();
    expect(matchRule({ highValueAmount: 25_000 }, ctx)).toBe(1);
    expect(matchRule({ highValueAmount: 75_000 }, ctx)).toBeNull();
    expect(matchRule({ dryIce: true }, { ...ctx, contents: 'Vaccines in DRY ICE' })).toBe(1);
    expect(matchRule({ originZone: 'z9' }, ctx, { originZoneIds: ['z9'] })).toBe(1);
  });
  it('uses girth and second side of boxes', () => {
    const boxes = [{ weight: 5, maxSide: 100, length: 100, breadth: 50, height: 40 }]; // girth 100 + 2*(50+40) = 280
    expect(matchRule({ minGirth: 270 }, { ...ctx, boxes })).toBe(1);
    expect(matchRule({ minGirth: 300 }, { ...ctx, boxes })).toBeNull();
    expect(matchRule({ minSecondSide: 60 }, { ...ctx, boxes })).toBeNull();
  });
  it('prices slab rate and per-PC dimension', () => {
    expect(modifierAmount({ slabRate: '0-10:50, 10-25:45, 25-:40' }, ctx, D(0), D(0)).toNumber()).toBe(540);
    expect(modifierAmount({ slabRate: '0-10:50, 10-:40' }, { ...ctx, chargeableWeight: 30 }, D(0), D(0)).toNumber()).toBe(1200);
    const boxes = [{ weight: 5, maxSide: 130 }, { weight: 5, maxSide: 90 }, { weight: 5, maxSide: 125 }];
    expect(modifierAmount({ perPcDimension: 120, fixedAmount: 500 }, { ...ctx, boxes }, D(0), D(0)).toNumber()).toBe(1000);
  });
});
