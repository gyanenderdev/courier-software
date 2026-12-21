/**
 * Service switches for routes: lanes (GB / EU / IN / rest of world) and which
 * vendor-mapping rules count for "vendor from pincode weight wise" and
 * "location wise vendor". Pure functions.
 */
import { switchOn } from './party-settings';

/** EU member states (ISO-2). */
export const EU_COUNTRIES = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE'];

type Region = 'GB' | 'EU' | 'IN' | 'ROW';
export const regionOf = (country: string | null | undefined): Region => {
  const c = String(country ?? '').trim().toUpperCase();
  if (c === 'GB' || c === 'UK') return 'GB';
  if (c === 'IN') return 'IN';
  return EU_COUNTRIES.includes(c) ? 'EU' : 'ROW';
};

/** Lane switches: switch key -> [from region, to region]. */
export const LANES: Record<string, [Region, Region]> = {
  gb_to_gb: ['GB', 'GB'], gb_to_eu: ['GB', 'EU'], gb_to_in: ['GB', 'IN'], gb_to_row: ['GB', 'ROW'],
  in_to_gb: ['IN', 'GB'], eu_to_gb: ['EU', 'GB'], row_to_gb: ['ROW', 'GB'],
};
const name = (r: Region) => (r === 'ROW' ? 'rest of world' : r);

/** With any lane switch on, the service carries only the ticked lanes. Returns an error or null. */
export function laneIssue(serviceSettings: unknown, serviceCode: string, origin: string | null | undefined, dest: string | null | undefined): string | null {
  const on = Object.entries(LANES).filter(([k]) => switchOn(serviceSettings, k));
  if (!on.length) return null;
  const from = regionOf(origin), to = regionOf(dest);
  if (on.some(([, [f, t]]) => f === from && t === to)) return null;
  return `Service ${serviceCode} does not run ${name(from)} to ${name(to)}. It runs: ${on.map(([, [f, t]]) => `${name(f)} to ${name(t)}`).join(', ')}`;
}

/**
 * Which "vendor from pincode weight wise" switch covers this AWB:
 * CLVS = international, domestic = same country, e-commerce = domestic with COD.
 */
export function pincodeVendorSwitch(serviceSettings: unknown, origin: string | null | undefined, dest: string | null | undefined, codAmount?: number | null): string | null {
  const domestic = String(origin ?? 'IN').toUpperCase() === String(dest ?? '').toUpperCase();
  if (domestic && (codAmount ?? 0) > 0 && switchOn(serviceSettings, 'get_vendor_pincode_weight_wise_ecommerce')) return 'e-commerce';
  if (domestic && switchOn(serviceSettings, 'get_vendor_pincode_weight_wise_domestic')) return 'domestic';
  if (!domestic && switchOn(serviceSettings, 'get_vendor_pincode_weight_wise')) return 'international';
  return null;
}

const has = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== '');
/** A vendor-mapping rule keyed on destination pincode (and weight, when set). */
export const isPincodeRule = (d: Record<string, unknown>) => has(d.destPincodes);
/** A vendor-mapping rule keyed on the pickup location. */
export const isLocationRule = (d: Record<string, unknown>) => ['originHub', 'originZone', 'originStates', 'originCities', 'originPincodes', 'originCountries'].some((k) => has(d[k]));
/** A rule with a zone condition (service switch "Give priority to zone for vendor mapping"). */
export const isZoneRule = (d: Record<string, unknown>) => has(d.destZone) || has(d.originZone);
