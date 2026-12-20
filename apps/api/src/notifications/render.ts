/** Pure helpers for alert texts and phone numbers. */

const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g;

/** Names used in a template, in order of first appearance. */
export function placeholders(text: string): string[] {
  const seen: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) if (!seen.includes(m[1])) seen.push(m[1]);
  return seen;
}

/** Fills {{name}} from vars; unknown names become empty. */
export function render(text: string, vars: Record<string, unknown>): string {
  return text.replace(PLACEHOLDER, (_, k: string) => (vars[k] === null || vars[k] === undefined ? '' : String(vars[k])));
}

/** Values for provider templates (DLT / WhatsApp), in the order the body uses them. */
export function orderedParams(body: string, vars: Record<string, unknown>): string[] {
  return placeholders(body).map((k) => (vars[k] === null || vars[k] === undefined ? '' : String(vars[k])));
}

export const isEmail = (s: string | null | undefined): s is string => !!s && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());

/**
 * Phone in international digits without "+" (e.g. 919810012345), or null if we
 * can't tell the country. Ten-digit numbers are Indian when the address is in India.
 */
export function normalizePhone(raw: string | null | undefined, country = 'IN'): string | null {
  if (!raw) return null;
  const s = raw.trim();
  const digits = s.replace(/\D/g, '');
  if (s.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  if (s.startsWith('00')) return digits.length - 2 >= 8 && digits.length - 2 <= 15 ? digits.slice(2) : null;
  if (country.toUpperCase() === 'IN') {
    if (digits.length === 10 && /^[6-9]/.test(digits)) return '91' + digits;
    if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits[1])) return '91' + digits.slice(1);
    if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits[2])) return digits;
  }
  return null;
}

/** Retry wait after a failed send: 1, 5, 15, 60 minutes, then give up. */
export const RETRY_MINUTES = [1, 5, 15, 60];
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
