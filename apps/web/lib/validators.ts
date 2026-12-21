/**
 * Same format rules as the API (apps/api/src/common/validators.ts), so a
 * mistake shows under the box while typing. The server checks again on save.
 */
// ISO 3166-1 alpha-2 codes
export const COUNTRY_CODES = new Set(
  ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ ' +
    'DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ ' +
    'OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
    'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(' '),
);

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** GSTIN: 2-digit state, PAN, entity no., Z, check character (mod 36). */
export function isGstin(v: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v)) return false;
  const state = Number(v.slice(0, 2));
  if ((state < 1 || state > 38) && state !== 97 && state !== 99) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GSTIN_CHARS.indexOf(v[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === v[14];
}

export const RULES = {
  gstin: { test: isGstin, message: 'GSTIN is not valid (15 characters like 07ABCDE1234F1Z2; check the last character)' },
  pan: { test: (v: string) => /^[A-Z]{5}\d{4}[A-Z]$/.test(v), message: 'PAN must be 10 characters like ABCDE1234F' },
  ifsc: { test: (v: string) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), message: 'IFSC must be 11 characters like HDFC0001234' },
  iec: { test: (v: string) => /^[A-Z0-9]{10}$/.test(v), message: 'IEC must be 10 letters/digits' },
  cin: { test: (v: string) => /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(v), message: 'CIN must be 21 characters like U72900DL2015PTC123456' },
  pincodeIN: { test: (v: string) => /^[1-9]\d{5}$/.test(v), message: 'Indian pincode must be 6 digits' },
  phone: { test: (v: string) => /^\+?[\d\s()-]+$/.test(v) && (v.match(/\d/g)?.length ?? 0) >= 6 && (v.match(/\d/g)?.length ?? 0) <= 15, message: 'Phone must be 6 to 15 digits (+, space and - allowed)' },
  mobileIN: { test: (v: string) => /^[6-9]\d{9}$/.test(v.replace(/^(\+?91|0)/, '').replace(/[\s-]/g, '')), message: 'Indian mobile must be 10 digits starting with 6-9' },
  hsCode: { test: (v: string) => /^\d{4}(\d{2}){0,3}$/.test(v), message: 'HS code must be 4, 6, 8 or 10 digits' },
  country: { test: (v: string) => COUNTRY_CODES.has(v), message: 'Unknown country code (use the 2-letter ISO code, e.g. IN, AU, US)' },
  stateCode: { test: (v: string) => /^\d{2}$/.test(v) && Number(v) >= 1 && Number(v) <= 38 || v === '97' || v === '99', message: 'GST state code must be 2 digits (01-38)' },
  pincodeAny: { test: (v: string) => /^[A-Z0-9 -]{2,12}$/i.test(v), message: 'Postcode can only have letters, digits, space or -' },
} as const;
export type RuleName = keyof typeof RULES;

/** Max length for each rule, so the box stops extra typing. */
export const MAX_LEN: Partial<Record<RuleName, number>> = { gstin: 15, pan: 10, ifsc: 11, iec: 10, cin: 21, pincodeIN: 6, pincodeAny: 12, phone: 20, mobileIN: 14, hsCode: 10, country: 2, stateCode: 2 };
/** Rules whose value is upper case without spaces. */
export const UPPER: RuleName[] = ['gstin', 'pan', 'ifsc', 'iec', 'cin', 'country', 'hsCode'];

export function checkValue(rule: RuleName, raw: string): string | null {
  const v = UPPER.includes(rule) ? raw.trim().toUpperCase().replace(/\s+/g, '') : raw.trim();
  if (!v) return null;
  return RULES[rule].test(v) ? null : RULES[rule].message;
}

/** Guess the rule of a box from its label text (used when the box has no data-rule). */
export function ruleFromLabel(label: string): RuleName | 'email' | null {
  const l = label.toLowerCase();
  if (/gstin|gst no/.test(l)) return /kyc|vat|\//.test(l) ? null : 'gstin';
  if (/\bpan\b/.test(l)) return 'pan';
  if (/ifsc/.test(l)) return 'ifsc';
  if (/\biec\b/.test(l)) return 'iec';
  if (/\bcin\b/.test(l)) return 'cin';
  if (/hs code|hsn/.test(l)) return 'hsCode';
  if (/state code/.test(l)) return 'stateCode';
  if (/^(country|country code|coo|country of origin)\s*\*?$/.test(l.trim())) return 'country';
  if (/phone|mobile|contact no|whatsapp/.test(l)) return 'phone';
  if (/pincode|postcode|zip/.test(l)) return /origin|dest|pincodes/.test(l) ? null : 'pincodeAny';
  if (/e-?mail/.test(l) && !/cycle|time|auto|day|config|subject|body/.test(l)) return 'email';
  return null;
}
