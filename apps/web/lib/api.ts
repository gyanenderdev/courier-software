'use client';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';
const TOKEN_KEY = 'courier.token';
const USER_KEY = 'courier.user';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: string;
  permissions: string[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const session = {
  token: () => (typeof window === 'undefined' ? null : localStorage.getItem(TOKEN_KEY)),
  user: (): SessionUser | null => {
    if (typeof window === 'undefined') return null;
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  },
  set(token: string, user: SessionUser) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

export function can(permission: string): boolean {
  const p = session.user()?.permissions ?? [];
  return p.includes('*') || p.includes(permission) || p.includes(permission.split(':')[0] + ':*');
}

async function raw(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = session.token();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await fetch(API_URL + path, { ...init, headers });
  if (res.status === 401 && typeof window !== 'undefined' && !path.startsWith('/auth/login')) {
    session.clear();
    window.location.href = '/login';
  }
  if (!res.ok) {
    let body: any = undefined;
    try {
      body = await res.json();
    } catch {
      /* ignore */
    }
    if (body?.errors?.length && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('api-field-errors', { detail: body.errors }));
    const msg = body?.errors?.length
      ? body.errors.map((e: any) => `${e.path ? fieldName(e.path) + ': ' : ''}${e.message}`).join('; ')
      : Array.isArray(body?.message)
        ? body.message.join('; ')
        : body?.message ?? `Request failed (${res.status})`;
    throw new ApiError(msg, res.status, body);
  }
  return res;
}

/** "consignee.phone" -> "Consignee phone", "items.0.hsCode" -> "Item 1 HS code". */
export function fieldName(path: string): string {
  const parts = String(path).split('.').map((p) => (/^\d+$/.test(p) ? `#${Number(p) + 1}` : p.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase()));
  const t = parts.join(' ').replace(/\bhs code\b/, 'HS code').replace(/\bgstin\b/, 'GSTIN').replace(/\bpan\b/, 'PAN').replace(/\bifsc\b/, 'IFSC').replace(/\biec\b/, 'IEC').replace(/\bkyc\b/, 'KYC');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await raw(path, { method: opts.method ?? (opts.body ? 'POST' : 'GET'), body: opts.body ? JSON.stringify(opts.body) : undefined });
  return res.json();
}

/** Uploads one file as multipart field "file". */
export async function upload<T = any>(path: string, file: File, fields: Record<string, string | undefined> = {}): Promise<T> {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== '') fd.append(k, v);
  fd.append('file', file);
  const res = await raw(path, { method: 'POST', body: fd });
  return res.json();
}

/** Opens a protected file (label PDF, invoice print, CSV) in a new tab or downloads it. */
export async function openFile(path: string, download?: string) {
  const res = await raw(path);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  if (download) {
    const a = document.createElement('a');
    a.href = url;
    a.download = download;
    a.click();
  } else {
    window.open(url, '_blank', 'noopener');
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const fmt = {
  money: (v: unknown) => Number(v ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  date: (v: unknown) => (v ? new Date(String(v)).toLocaleDateString('en-IN') : ''),
  dateTime: (v: unknown) => (v ? new Date(String(v)).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''),
  kg: (v: unknown) => `${Number(v ?? 0)} kg`,
};
