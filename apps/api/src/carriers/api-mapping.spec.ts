import { describe, expect, it } from 'vitest';
import { credentialStatus, docKind, resolveApiCode, resolveProfile } from './api-mapping';
import { getAdapter } from './registry';

const svc = (over: Partial<Parameters<typeof resolveApiCode>[0]> = {}) => ({
  code: 'FDX-IP', carrierServiceCode: null, credentialProfile: null, settings: {}, vendor: { carrierCode: 'hpl', settings: {} }, ...over,
});

describe('docKind', () => {
  it('light documents are envelopes', () => {
    expect(docKind('DOX', 0.4)).toBe('ENVELOPE');
    expect(docKind('DOX', 0.5)).toBe('ENVELOPE');
    expect(docKind('DOX', 2)).toBe('DOX');
    expect(docKind('NDOX', 0.2)).toBe('NDOX');
  });
});

describe('resolveApiCode', () => {
  it('falls back to the service code', () => expect(resolveApiCode(svc(), 'NDOX')).toEqual({ code: 'FDX-IP', from: 'Service code' }));
  it('uses the carrier product code', () => expect(resolveApiCode(svc({ carrierServiceCode: 'IP' }), 'DOX').code).toBe('IP'));
  it('service type code beats product code', () => {
    const s = svc({ carrierServiceCode: 'IP', settings: { apiDoxCode: 'IPD', apiNonDoxCode: 'IPN' } });
    expect(resolveApiCode(s, 'DOX')).toEqual({ code: 'IPD', from: 'Service DOX code' });
    expect(resolveApiCode(s, 'NDOX').code).toBe('IPN');
    expect(resolveApiCode(s, 'ENVELOPE').code).toBe('IPD'); // no envelope code: DOX code
  });
  it('envelope code when set', () => expect(resolveApiCode(svc({ settings: { apiEnvelopeCode: 'ENV', apiDoxCode: 'D' } }), 'ENVELOPE').code).toBe('ENV'));
  it('vendor type code before the service code', () => {
    const s = svc({ vendor: { carrierCode: 'hpl', settings: { apiNonDoxCode: 'VN' } } });
    expect(resolveApiCode(s, 'NDOX')).toEqual({ code: 'VN', from: 'Vendor non-DOX code' });
    expect(resolveApiCode(s, 'DOX').code).toBe('FDX-IP');
  });
});

describe('resolveProfile', () => {
  it('service column, then service form, then vendor form, then adapter', () => {
    expect(resolveProfile(svc({ credentialProfile: 'HPL_FDX', settings: { apiProfile: 'X' } }), 'hpl').profile).toBe('HPL_FDX');
    expect(resolveProfile(svc({ settings: { apiProfile: 'SVC' } }), 'hpl').profile).toBe('SVC');
    expect(resolveProfile(svc({ vendor: { carrierCode: 'hpl', settings: { apiProfile: 'VEN' } } }), 'hpl')).toEqual({ profile: 'VEN', from: 'Vendor form' });
    expect(resolveProfile(svc(), 'hpl')).toEqual({ profile: 'hpl', from: 'Default' });
  });
});

describe('credentialStatus', () => {
  const hpl = getAdapter('hpl')!;
  it('names missing variables and never returns values', () => {
    const r = credentialStatus(hpl, 'hpl_fdx', { CARRIER_HPL_FDX_BASE_URL: 'https://x', CARRIER_HPL_FDX_PASSWORD: 'secret' });
    expect(r.ready).toBe(false);
    expect(r.missing).toContain('CARRIER_HPL_FDX_USERNAME');
    expect(r.present).toEqual(['CARRIER_HPL_FDX_BASE_URL', 'CARRIER_HPL_FDX_PASSWORD']);
    expect(JSON.stringify(r)).not.toContain('secret');
  });
  it('ready when all are set', () => {
    expect(credentialStatus(hpl, 'HPL', { CARRIER_HPL_BASE_URL: 'a', CARRIER_HPL_USERNAME: 'b', CARRIER_HPL_PASSWORD: 'c' }).ready).toBe(true);
  });
});
