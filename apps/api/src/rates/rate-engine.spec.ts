import { describe, expect, it } from 'vitest';
import { computeGst, computeRate, computeWeights, RateError, Slab, slabPrice } from './rate-engine';

// A typical international express card:
// 0-0.5 kg: 1200 flat, then +300 per 0.5 kg up to 5 kg, then 550/kg up to 70 kg.
const slabs: Slab[] = [
  { fromWeight: 0, toWeight: 0.5, type: 'FLAT', rate: 1200 },
  { fromWeight: 0.5, toWeight: 5, type: 'ADDITIONAL', rate: 300, step: 0.5 },
  { fromWeight: 5, toWeight: 70, type: 'PER_KG', rate: 550 },
];

describe('computeWeights', () => {
  it('uses volumetric weight when it is higher and rounds up to 0.5 kg', () => {
    const w = computeWeights({
      boxes: [{ length: 40, breadth: 30, height: 30, weight: 4 }], // vol = 7.2
      volumetricDivisor: 5000,
      rounding: 0.5,
    });
    expect(w.actualWeight.toNumber()).toBe(4);
    expect(w.volumetricWeight.toNumber()).toBe(7.2);
    expect(w.chargeableWeight.toNumber()).toBe(7.5);
  });

  it('uses the scale weight when given', () => {
    const w = computeWeights({ boxes: [], actualWeight: 2.1, volumetricDivisor: 5000, rounding: 0.5 });
    expect(w.chargeableWeight.toNumber()).toBe(2.5);
  });
});

describe('slabPrice', () => {
  it('flat slab', () => expect(slabPrice(slabs, 0.3).toNumber()).toBe(1200));
  it('additional slab counts each started step', () => {
    expect(slabPrice(slabs, 1).toNumber()).toBe(1500);
    expect(slabPrice(slabs, 2.5).toNumber()).toBe(1200 + 4 * 300);
    expect(slabPrice(slabs, 5).toNumber()).toBe(1200 + 9 * 300);
  });
  it('per kg slab', () => expect(slabPrice(slabs, 10).toNumber()).toBe(5500));
  it('throws when no slab covers the weight', () => expect(() => slabPrice(slabs, 80)).toThrow(RateError));
  it('slab order in input does not matter', () => {
    expect(slabPrice([...slabs].reverse(), 2.5).toNumber()).toBe(2400);
  });
});

describe('computeRate', () => {
  const weights = computeWeights({ boxes: [], actualWeight: 2.5, volumetricDivisor: 5000, rounding: 0.5 });

  it('adds fuel surcharge on freight and fsc-applicable charges', () => {
    const r = computeRate(
      {
        basis: 'WEIGHT',
        minFreight: 0,
        slabs,
        charges: [
          { code: 'DOC', name: 'Documentation', basis: 'FIXED', amount: 100, applyFsc: false },
          { code: 'REMOTE', name: 'Remote area', basis: 'PER_KG', amount: 20, applyFsc: true },
        ],
      },
      weights,
      20,
    );
    expect(r.freight.toNumber()).toBe(2400);
    expect(r.otherCharges.toNumber()).toBe(150);
    // (2400 + 50) * 20%
    expect(r.fuelSurcharge.toNumber()).toBe(490);
    expect(r.taxableAmount.toNumber()).toBe(3040);
  });

  it('contract FSC overrides vendor FSC and minimum freight applies', () => {
    const r = computeRate({ basis: 'WEIGHT', minFreight: 5000, fscPercent: 10, slabs }, weights, 25);
    expect(r.minFreightApplied).toBe(true);
    expect(r.freight.toNumber()).toBe(5000);
    expect(r.fuelSurcharge.toNumber()).toBe(500);
  });

  it('box-wise contract prices every box separately', () => {
    const w = computeWeights({
      boxes: [
        { length: 10, breadth: 10, height: 10, weight: 0.4 },
        { length: 10, breadth: 10, height: 10, weight: 0.9 },
      ],
      volumetricDivisor: 5000,
      rounding: 0.5,
    });
    const r = computeRate({ basis: 'BOX', minFreight: 0, slabs }, w, 0);
    expect(r.freight.toNumber()).toBe(1200 + 1500);
  });
});

describe('computeGst', () => {
  it('splits CGST/SGST inside the state', () => {
    const g = computeGst(1000, 18, true);
    expect([g.cgst.toNumber(), g.sgst.toNumber(), g.igst.toNumber(), g.total.toNumber()]).toEqual([90, 90, 0, 1180]);
  });
  it('charges IGST across states', () => {
    const g = computeGst(1000, 18, false);
    expect([g.cgst.toNumber(), g.igst.toNumber(), g.total.toNumber()]).toEqual([0, 180, 1180]);
  });
  it('keeps paise exact when tax is odd', () => {
    const g = computeGst(100.05, 18, true);
    expect(g.cgst.add(g.sgst).toNumber()).toBe(18.01);
  });
});
