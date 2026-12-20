import { describe, expect, it } from 'vitest';
import { bestContract } from './rates.module';

const row = (id: string, x: Partial<Record<string, string | null>> = {}, day = '2026-01-01') => ({
  id, productCode: null, originHubId: null, originZoneId: null, originStates: null, destStates: null, destCities: null, destPincodes: null,
  effectiveFrom: new Date(day), ...x,
});

describe('contract scope', () => {
  it('picks the most specific contract that fits, unscoped ones as fallback', () => {
    const rows = [row('general'), row('dox', { productCode: 'DOX' }), row('ny', { destStates: 'NY, NJ' }), row('ny-dox', { productCode: 'DOX', destStates: 'ny' })];
    expect(bestContract(rows, { productCode: 'DOX', destState: 'NY' })?.id).toBe('ny-dox');
    expect(bestContract(rows, { productCode: 'SPX', destState: 'NJ' })?.id).toBe('ny');
    expect(bestContract(rows, { productCode: 'SPX', destState: 'CA' })?.id).toBe('general');
    expect(bestContract([row('only-ny', { destStates: 'NY' })], { destState: 'CA' })).toBeNull();
    expect(bestContract([row('z', { originZoneId: 'zIN' })], {}, ['zIN'])?.id).toBe('z');
  });
  it('keeps the newest on a tie (rows come newest first)', () => {
    expect(bestContract([row('new', {}, '2026-06-01'), row('old')], {})?.id).toBe('new');
  });
});
