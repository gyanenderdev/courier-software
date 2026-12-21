import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/**
 * One place for Indian and shipping format rules. The web app has the same
 * rules in apps/web/lib/validators.ts so mistakes show while typing; the
 * server checks again on save, so a wrong value is never stored.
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

const clean = (v: string, upper: boolean) => {
  const t = v.trim();
  return upper ? t.toUpperCase().replace(/\s+/g, '') : t;
};
const UPPER: RuleName[] = ['gstin', 'pan', 'ifsc', 'iec', 'cin', 'country', 'hsCode'];

/**
 * Optional text with a format rule. Empty -> null; GSTIN/PAN/IFSC... are
 * upper-cased and spaces removed before the check.
 */
export function fmt(rule: RuleName) {
  const r = RULES[rule];
  const upper = UPPER.includes(rule);
  return z
    .preprocess((v) => (typeof v === 'string' ? (clean(v, upper) === '' ? null : clean(v, upper)) : v), z.string().refine(r.test, r.message).nullable())
    .optional();
}
/** Like fmt(), but empty becomes undefined (for objects where the key is simply left out). */
export function fmtU(rule: RuleName) {
  const r = RULES[rule];
  const upper = UPPER.includes(rule);
  return z.preprocess((v) => (typeof v === 'string' ? (clean(v, upper) === '' ? undefined : clean(v, upper)) : v === null ? undefined : v), z.string().refine(r.test, r.message).optional());
}
/** Required text with a format rule. */
export function fmtRequired(rule: RuleName) {
  const r = RULES[rule];
  const upper = UPPER.includes(rule);
  return z.preprocess((v) => (typeof v === 'string' ? clean(v, upper) : v), z.string().min(1, 'Required').refine(r.test, r.message));
}

/** Checks a value against a rule; for CSV import rows. */
export function check(rule: RuleName, value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  const v = clean(value, UPPER.includes(rule));
  return RULES[rule].test(v) ? null : RULES[rule].message;
}

/** Pincode rule that depends on the country (6 digits in India). */
export function pincodeIssue(country: string | null | undefined, pincode: string | null | undefined): string | null {
  if (!pincode || !pincode.trim()) return null;
  return (country ?? 'IN').toUpperCase() === 'IN' ? check('pincodeIN', pincode) : check('pincodeAny', pincode);
}

/** Same shape as a Zod validation error, so the screen can show it under the box. */
export function fieldErrors(errors: { path: string; message: string }[]) {
  return new BadRequestException({ message: 'Validation failed', errors });
}

/**
 * Checks fields of an object against rules (for settings JSON and CSV rows).
 * Returns the problems; values are not changed.
 */
export function formatIssues(obj: Record<string, unknown> | null | undefined, rules: Record<string, RuleName>, prefix = ''): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  for (const [key, rule] of Object.entries(rules)) {
    const v = obj?.[key];
    if (typeof v !== 'string') continue;
    const issue = check(rule, v);
    if (issue) out.push({ path: prefix + key, message: issue });
  }
  return out;
}
