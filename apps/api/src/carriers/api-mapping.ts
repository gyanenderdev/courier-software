import { loadCredentials } from './credentials';
import { CarrierAdapter, CarrierNotConfiguredError } from './types';

/**
 * Which product code and which credentials a service sends to its carrier API.
 * The same rules are used for booking and for the API mapping screen, so the
 * screen always shows what a booking will really send.
 */

export type ApiDocKind = 'DOX' | 'NDOX' | 'ENVELOPE';

/** A document up to this weight is sent as an envelope when an envelope code is set. */
export const ENVELOPE_MAX_KG = 0.5;

type Codes = { apiDoxCode?: string | null; apiNonDoxCode?: string | null; apiEnvelopeCode?: string | null; apiProfile?: string | null };

export interface MappingService {
  code: string;
  carrierServiceCode: string | null;
  credentialProfile: string | null;
  settings: unknown;
  vendor: { carrierCode: string; settings: unknown };
}

const obj = (v: unknown): Codes => (v && typeof v === 'object' ? (v as Codes) : {});
const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export function docKind(docType: string, actualWeight: number): ApiDocKind {
  if (docType !== 'DOX') return 'NDOX';
  return actualWeight > 0 && actualWeight <= ENVELOPE_MAX_KG ? 'ENVELOPE' : 'DOX';
}

function typeCode(c: Codes, kind: ApiDocKind) {
  if (kind === 'ENVELOPE') return clean(c.apiEnvelopeCode) ?? clean(c.apiDoxCode);
  return clean(kind === 'DOX' ? c.apiDoxCode : c.apiNonDoxCode);
}

/**
 * Order: the service's code for this type (DOX / non-DOX / envelope), the
 * service's carrier product code, the vendor's code for this type, then the
 * service code itself. An envelope with no envelope code uses the DOX code.
 */
export function resolveApiCode(s: MappingService, kind: ApiDocKind): { code: string; from: string } {
  const svc = obj(s.settings);
  const ven = obj(s.vendor.settings);
  const label = kind === 'NDOX' ? 'non-DOX' : kind === 'DOX' ? 'DOX' : 'envelope';
  const own = typeCode(svc, kind);
  if (own) return { code: own, from: `Service ${label} code` };
  const product = clean(s.carrierServiceCode);
  if (product) return { code: product, from: 'Carrier product code' };
  const vendor = typeCode(ven, kind);
  if (vendor) return { code: vendor, from: `Vendor ${label} code` };
  return { code: s.code, from: 'Service code' };
}

/** Credentials profile: service column, service form, vendor form, then the adapter code. */
export function resolveProfile(s: MappingService, adapterCode: string): { profile: string; from: string } {
  const col = clean(s.credentialProfile);
  if (col) return { profile: col, from: 'Service' };
  const svc = clean(obj(s.settings).apiProfile);
  if (svc) return { profile: svc, from: 'Service form' };
  const ven = clean(obj(s.vendor.settings).apiProfile);
  if (ven) return { profile: ven, from: 'Vendor form' };
  return { profile: adapterCode, from: 'Default' };
}

export interface CredentialStatus {
  profile: string;
  ready: boolean;
  /** Variable names only, never values. */
  present: string[];
  missing: string[];
}

/** Which CARRIER_<PROFILE>_* variables are set. Values are never returned. */
export function credentialStatus(adapter: CarrierAdapter, profile: string, env: NodeJS.ProcessEnv = process.env): CredentialStatus {
  const prefix = `CARRIER_${profile.toUpperCase()}_`;
  const present = Object.keys(env).filter((k) => k.startsWith(prefix) && env[k]).sort();
  try {
    loadCredentials(profile, adapter.requiredCredentials, adapter.code, env);
    return { profile, ready: true, present, missing: [] };
  } catch (e) {
    if (!(e instanceof CarrierNotConfiguredError)) throw e;
    const missing = adapter.requiredCredentials.map((r) => prefix + r).filter((k) => !env[k]);
    return { profile, ready: false, present, missing };
  }
}
