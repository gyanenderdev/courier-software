'use client';

import { api, ApiError, session, upload } from './api';

/** Field logins (pickup / delivery staff): can update pickups or DRS but can't book AWBs. */
export function isFieldUser(perms = session.user()?.permissions ?? []) {
  if (perms.includes('*') || perms.includes('awb:create') || perms.includes('awb:*')) return false;
  return perms.some((p) => p === 'pickup:update' || p === 'drs:update' || p === 'drs:pod_upload');
}

const WORK_KEY = 'courier.field.work';
const QUEUE_KEY = 'courier.field.queue';

export interface QueueItem {
  id: string;
  kind: 'pickup' | 'delivery' | 'pod' | 'cash';
  path: string;
  body?: unknown;
  /** JPEG data URL for a POD photo */
  photo?: string;
  label: string;
  createdAt: string;
  error?: string;
  /** pickup id or DRS item id, to show the result before it is sent */
  ref: string;
}

const read = <T,>(k: string, d: T): T => {
  try {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : d;
  } catch {
    return d;
  }
};

export const queue = {
  all: () => read<QueueItem[]>(QUEUE_KEY, []),
  save: (q: QueueItem[]) => localStorage.setItem(QUEUE_KEY, JSON.stringify(q)),
  add(item: Omit<QueueItem, 'id' | 'createdAt'>) {
    const q = queue.all();
    q.push({ ...item, id: Math.random().toString(36).slice(2), createdAt: new Date().toISOString() });
    try {
      queue.save(q);
    } catch {
      throw new Error('Phone storage is full. Send the saved entries first (connect to the internet).');
    }
  },
  remove(id: string) {
    queue.save(queue.all().filter((x) => x.id !== id));
  },
};

/** Last downloaded work list, so the app opens without network. */
export const cachedWork = () => read<any | null>(WORK_KEY, null);

export async function loadWork() {
  const w = await api('/field/work');
  localStorage.setItem(WORK_KEY, JSON.stringify({ ...w, fetchedAt: new Date().toISOString() }));
  return { ...w, fetchedAt: new Date().toISOString() };
}

const isNetworkError = (e: unknown) => !(e instanceof ApiError);

async function dataUrlFile(url: string) {
  const blob = await (await fetch(url)).blob();
  return new File([blob], 'pod.jpg', { type: 'image/jpeg' });
}

/**
 * Sends saved entries in order. Stops at the first network failure (still
 * offline); an entry the server refuses keeps its error so the person can see
 * it and discard it.
 */
export async function flush(): Promise<{ sent: number; failed: number; offline: boolean }> {
  let sent = 0;
  let failed = 0;
  for (const item of queue.all()) {
    if (item.error) {
      failed++;
      continue;
    }
    try {
      if (item.kind === 'pod') await upload(item.path, await dataUrlFile(item.photo!));
      else await api(item.path, { body: item.body });
      queue.remove(item.id);
      sent++;
    } catch (e) {
      if (isNetworkError(e)) return { sent, failed, offline: true };
      const q = queue.all().map((x) => (x.id === item.id ? { ...x, error: (e as Error).message } : x));
      queue.save(q);
      failed++;
    }
  }
  return { sent, failed, offline: false };
}

/** Work list with results that are saved on the phone but not sent yet. */
export function withQueued(work: any) {
  if (!work) return work;
  const q = queue.all();
  const pick = new Map(q.filter((x) => x.kind === 'pickup').map((x) => [x.ref, x]));
  const del = new Map(q.filter((x) => x.kind === 'delivery').map((x) => [x.ref, x]));
  const pods = new Set(q.filter((x) => x.kind === 'pod').map((x) => x.ref));
  const cash = new Map(q.filter((x) => x.kind === 'cash').map((x) => [x.ref, x.body as any]));
  return {
    ...work,
    sheets: work.sheets.map((s: any) => ({
      ...s,
      pickups: s.pickups.map((p: any) => {
        const x = pick.get(p.id);
        return x ? { ...p, status: (x.body as any).status, statusReason: (x.body as any).reason, queued: true, queueError: x.error } : p;
      }),
    })),
    runs: work.runs.map((r: any) => ({
      ...r,
      items: r.items.map((i: any) => {
        const x = del.get(i.id);
        const b = x?.body as any;
        return {
          ...i,
          ...(x ? { result: b.result, receiverName: b.receiverName, reason: b.reason, queued: true, queueError: x.error } : {}),
          hasPod: i.hasPod || pods.has(i.id),
          cash: i.cash ?? (cash.has(i.id) ? { amount: cash.get(i.id).amount, mode: cash.get(i.id).mode, queued: true } : null),
        };
      }),
    })),
  };
}

export function summarize(work: any) {
  const pickups = work.sheets.flatMap((s: any) => s.pickups);
  const items = work.runs.flatMap((r: any) => r.items);
  return {
    pickupsOpen: pickups.filter((p: any) => p.status === 'ASSIGNED').length,
    pickupsDone: pickups.filter((p: any) => p.status === 'PICKED').length,
    deliveriesOpen: items.filter((i: any) => i.result === 'PENDING').length,
    delivered: items.filter((i: any) => i.result === 'DELIVERED').length,
    undelivered: items.filter((i: any) => i.result === 'UNDELIVERED').length,
  };
}

/** Shrinks a camera photo to at most 1280 px, JPEG, so it uploads fast on mobile data. */
export async function compressPhoto(file: File, max = 1280, quality = 0.72): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => bad(new Error('Could not read the photo'));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Cash taken at the door; the id is made here so a re-send is saved once. */
export function queueCash(entry: { kind: 'TOPAY' | 'PICKUP' | 'OTHER'; mode: 'CASH' | 'UPI'; amount: number; drsItemId?: string; pickupId?: string; awbNo?: string; note?: string }, ref: string, label: string) {
  const clientRef = `fc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  queue.add({ kind: 'cash', ref, path: '/field/cash', body: { clientRef, ...entry }, label });
}

/** Cash entries saved on the phone but not sent yet. */
export const queuedCash = () => queue.all().filter((x) => x.kind === 'cash').map((x) => x.body as any);

/** Freight for a to-pay AWB: taxable + 18% GST. */
export const toPayAmount = (taxable: unknown) => Math.round(Number(taxable ?? 0) * 118) / 100;

export const inr = (v: unknown) => {
  const n = Number(v ?? 0);
  return `₹ ${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
};

/** Today in India time, YYYY-MM-DD. */
export const todayIST = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export const addressLine = (a: any) => [a?.line1, a?.line2, a?.city, a?.state, a?.pincode].filter(Boolean).join(', ');
export const mapsUrl = (a: any) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressLine(a))}`;
export const telUrl = (p?: string | null) => (p ? `tel:${p.replace(/[^\d+]/g, '')}` : undefined);

export const PICKUP_FAIL_REASONS = ['Customer not available', 'Shipment not ready', 'Address not found', 'Customer cancelled', 'Vehicle problem'];
export const DELIVERY_FAIL_REASONS = ['Consignee not available', 'Address not found / incomplete', 'Refused by consignee', 'Premises closed', 'Asked to deliver later', 'Cash (to-pay) not ready'];
export const RELATIONS = ['Self', 'Family', 'Colleague', 'Security / reception', 'Neighbour'];
