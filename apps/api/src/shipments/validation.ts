/**
 * Booking form checks taken from ITD's Add AWB form. Pure functions.
 */

export const KYC_TYPES = ['GSTIN', 'AADHAAR', 'PAN', 'PASSPORT', 'VOTER_ID', 'EORI', 'OTHER'] as const;
export type KycType = (typeof KYC_TYPES)[number];

const KYC_RULES: Record<Exclude<KycType, 'OTHER'>, [RegExp, string]> = {
  GSTIN: [/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'GSTIN must be 15 characters like 07ABCDE1234F1Z2'],
  AADHAAR: [/^\d{12}$/, 'Aadhaar must be 12 digits'],
  PAN: [/^[A-Z]{5}\d{4}[A-Z]$/, 'PAN must look like ABCDE1234F'],
  PASSPORT: [/^[A-Z][0-9]{7}$/, 'Passport no. must be 8 characters like K1234567'],
  VOTER_ID: [/^[A-Z]{3}\d{7}$/, 'Voter ID must be 10 characters like ABC1234567'],
  EORI: [/^[A-Z]{2}[A-Z0-9]{1,15}$/, 'EORI must start with the 2-letter country code, max 17 characters'],
};

/** Normalised KYC number, or an error message. */
export function checkKyc(type: string, value: string): { ok: true; value: string } | { ok: false; error: string } {
  const v = value.replace(/[\s-]/g, '').toUpperCase();
  if (!v) return { ok: false, error: 'KYC number is empty' };
  const rule = KYC_RULES[type as keyof typeof KYC_RULES];
  if (!rule) return type === 'OTHER' ? { ok: true, value: v } : { ok: false, error: `Unknown KYC type ${type}` };
  return rule[0].test(v) ? { ok: true, value: v } : { ok: false, error: rule[1] };
}

/** E-way bill numbers are 12 digits. */
export const EWAY_RE = /^\d{12}$/;
/** Goods moving inside India at or above this value need an e-way bill (GST rule). */
export const EWAY_LIMIT = 50_000;

/** "a@x.com, b@y.in; c@z.com" -> list, or the first bad entry. */
export function parseEmailList(text: string): { ok: true; emails: string[] } | { ok: false; error: string } {
  const parts = text.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  const bad = parts.find((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  if (bad) return { ok: false, error: `Not an email address: ${bad}` };
  if (parts.length > 10) return { ok: false, error: 'At most 10 alert emails' };
  return { ok: true, emails: [...new Set(parts.map((x) => x.toLowerCase()))] };
}

const IST = 330 * 60_000;
/**
 * Pickups run 9 AM to 7 PM India time, Monday to Saturday. A time before 9
 * moves to 9 AM that day, after 7 PM (or on Sunday) to 9 AM of the next
 * working day.
 */
export function pickupSlot(at: Date): { at: Date; moved: boolean } {
  const local = new Date(at.getTime() + IST); // fields read as UTC = India wall clock
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const nineOn = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 9, 0) - IST);
  let day = new Date(local);
  let moved = false;
  if (minutes >= 19 * 60) {
    day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1));
    moved = true;
  } else if (minutes < 9 * 60) {
    moved = true;
  }
  if (day.getUTCDay() === 0) {
    day = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1));
    moved = true;
  }
  return moved ? { at: nineOn(day), moved } : { at, moved };
}
