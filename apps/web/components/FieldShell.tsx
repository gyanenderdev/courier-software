'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { session } from '@/lib/api';
import { cachedWork, flush, loadWork, queue, withQueued } from '@/lib/field';

interface FieldCtx {
  work: any | null;
  pending: number;
  failed: number;
  online: boolean;
  busy: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** call after queueing an entry: tries to send right away */
  afterSave: () => Promise<{ offline: boolean }>;
}
const Ctx = createContext<FieldCtx | null>(null);
export const useField = () => useContext(Ctx)!;

export function FieldProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [raw, setRaw] = useState<any | null>(null);
  const [tick, setTick] = useState(0);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await flush();
      if (r.offline) throw new TypeError('offline');
      setRaw(await loadWork());
      setOnline(true);
    } catch (e) {
      if (e instanceof TypeError) setOnline(false);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
      setTick((t) => t + 1);
    }
  }, []);

  useEffect(() => {
    if (!session.token()) {
      router.replace('/login');
      return;
    }
    setRaw(cachedWork());
    setOnline(navigator.onLine);
    void refresh();
    const on = () => void refresh();
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [refresh, router]);

  const afterSave = useCallback(async () => {
    setTick((t) => t + 1);
    const r = await flush().catch(() => ({ offline: true }) as const);
    if (!r.offline) {
      try {
        setRaw(await loadWork());
      } catch {
        /* keep the cached list */
      }
    }
    setOnline(!r.offline);
    setTick((t) => t + 1);
    return { offline: r.offline };
  }, []);

  const q = typeof window === 'undefined' ? [] : queue.all();
  void tick;
  const value: FieldCtx = {
    work: withQueued(raw),
    pending: q.filter((x) => !x.error).length,
    failed: q.filter((x) => x.error).length,
    online,
    busy,
    error,
    refresh,
    afterSave,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export default function FieldShell({ title, back, children }: { title: string; back?: string; children: React.ReactNode }) {
  const f = useField();
  return (
    <div className="f-app">
      <header className="f-top">
        {back ? <Link href={back} className="f-back" aria-label="Back">‹</Link> : <span className="f-logo">CC</span>}
        <div className="f-title">{title}</div>
        <button className="f-refresh" onClick={() => void f.refresh()} disabled={f.busy} aria-label="Refresh">{f.busy ? '…' : '↻'}</button>
      </header>
      {!f.online && <div className="f-banner off">No network. You can keep working; results are saved on the phone.</div>}
      {f.pending > 0 && <div className="f-banner wait">{f.pending} result{f.pending > 1 ? 's' : ''} saved on phone, will send when network is back.</div>}
      {f.failed > 0 && <Link href="/field/sync" className="f-banner bad">{f.failed} result{f.failed > 1 ? 's' : ''} could not be sent. Tap to see.</Link>}
      {f.error && <div className="f-banner bad">{f.error}</div>}
      <main className="f-main">{children}</main>
    </div>
  );
}
