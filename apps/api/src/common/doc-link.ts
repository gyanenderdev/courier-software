import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed, expiring links to one document (AWB PDF, carrier label, POD, MIS
 * report, ledger) that alerts can carry instead of a file attachment. The
 * token names the document; nothing else can be opened with it.
 */
export type DocKind = 'awb' | 'label' | 'pod' | 'mis' | 'ledger' | 'invoice';
export interface DocRef { k: DocKind; i: string; r?: string; f?: string; t?: string; e: number }

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url');
const secret = () => {
  const s = process.env.DOC_LINK_SECRET || process.env.JWT_SECRET;
  if (!s || s.length < 16) throw new Error('JWT_SECRET (or DOC_LINK_SECRET) must be set to make document links');
  return s;
};
const sign = (body: string) => createHmac('sha256', secret()).update(body).digest('base64url').slice(0, 32);

export const DOC_LINK_DAYS = 30;

export function docToken(ref: Omit<DocRef, 'e'>, days = DOC_LINK_DAYS, now = Date.now()): string {
  const body = b64(JSON.stringify({ ...ref, e: Math.floor(now / 1000) + days * 86_400 }));
  return `${body}.${sign(body)}`;
}

/** The document a token names, or null when it is forged, damaged or expired. */
export function readDocToken(token: string, now = Date.now()): DocRef | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const ref = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as DocRef;
    return ref.e * 1000 > now ? ref : null;
  } catch {
    return null;
  }
}

/** Full link to a document, or '' when the public address of the API is not set. */
export function docUrl(ref: Omit<DocRef, 'e'>): string {
  // Local setups without PUBLIC_API_URL get this computer's API address.
  const local = process.env.NODE_ENV === 'production' ? '' : `http://localhost:${process.env.PORT ?? 4000}/api`;
  const base = (process.env.PUBLIC_API_URL || local).replace(/\/$/, '');
  return base ? `${base}/docs/${docToken(ref)}` : '';
}
