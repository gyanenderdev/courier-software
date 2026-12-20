import { describe, expect, it } from 'vitest';
import { advanceStatus } from '../shipments/status';
import { loadCredentials, maskSecrets } from './credentials';
import { ADAPTERS, getAdapter } from './registry';
import { mapStatusText } from './status-map';
import { CarrierNotConfiguredError } from './types';

describe('carrier status mapping', () => {
  it.each([
    ['Delivered - Signed for by: J SMITH', 'DELIVERED'],
    ['On FedEx vehicle for delivery', 'OUT_FOR_DELIVERY'],
    ['Clearance delay - Import', 'EXCEPTION'],
    ['International shipment release - Import', 'OTHER'],
    ['Departed FedEx location', 'IN_TRANSIT'],
    ['Shipment information sent to FedEx', 'BOOKED'],
    ['Returned to shipper', 'RTO'],
  ])('%s -> %s', (text, code) => expect(mapStatusText(text)).toBe(code));
});

describe('status only moves forward', () => {
  it('ignores a late in-transit after delivery', () => expect(advanceStatus('DELIVERED', 'IN_TRANSIT')).toBeNull());
  it('moves from manifested to in transit', () => expect(advanceStatus('MANIFESTED', 'IN_TRANSIT')).toBe('IN_TRANSIT'));
});

describe('credentials', () => {
  const env = { CARRIER_HPL_BASE_URL: 'https://x', CARRIER_HPL_USERNAME: 'u', CARRIER_HPL_PASSWORD: 'p' };
  it('reads CARRIER_<PROFILE>_* variables', () => {
    const c = loadCredentials('hpl', ['BASE_URL', 'USERNAME', 'PASSWORD'], 'hpl', env);
    expect(c.baseUrl).toBe('https://x');
    expect(c.values.password).toBe('p');
  });
  it('names the missing variables', () => {
    expect(() => loadCredentials('SKYNET', ['ACCOUNT_NO'], 'skynet', env)).toThrow(CarrierNotConfiguredError);
    expect(() => loadCredentials('SKYNET', ['ACCOUNT_NO'], 'skynet', env)).toThrow(/CARRIER_SKYNET_ACCOUNT_NO/);
  });
  it('masks secrets before logging', () => {
    expect(maskSecrets({ username: 'u', password: 'p', nested: { api_key: 'k', token: 't' }, Authorization: 'Bearer x' })).toEqual({
      username: 'u', password: '***', nested: { api_key: '***', token: '***' }, Authorization: '***',
    });
  });
});

describe('registry', () => {
  it('has the three aggregators plus manual and mock', () => {
    expect(ADAPTERS.map((a) => a.code).sort()).toEqual(['hpl', 'manual', 'mock', 'skynet', 'stardoortodoor']);
    expect(getAdapter('hpl')?.capabilities.booking).toBe(true);
  });
});
