'use client';

import { useMemo, useState } from 'react';
import { AuditRow, HistoryTable } from '@/components/History';
import Shell from '@/components/Shell';
import { ErrorBox, useApi } from '@/components/ui';
import { openFile } from '@/lib/api';

type Options = { entities: { value: string; label: string; count: number }[]; actions: string[]; users: { id: string; name: string }[] };
type Page = { total: number; page: number; pageSize: number; items: AuditRow[] };

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 330 * 60_000 - n * 86_400_000).toISOString().slice(0, 10);

export default function AuditLog() {
  const opts = useApi<Options>('/audit/options');
  const [f, setF] = useState({ from: daysAgo(7), to: today(), userId: '', entity: '', action: '', q: '' });
  const [applied, setApplied] = useState(f);
  const [page, setPage] = useState(1);
  const params = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(applied)) if (v) p.set(k, v);
    return p;
  }, [applied]);
  const list = useApi<Page>(`/audit?${params}&page=${page}&pageSize=50`);
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <Shell title="Audit log">
      <div className="row">
        <h1 style={{ margin: 0 }}>Audit log</h1>
        <span className="muted">every create, edit and delete, with the old and new value of each field</span>
      </div>
      <ErrorBox error={list.error || opts.error} />
      <form className="panel filters" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(f); }}>
        <div className="grid6">
          <label>From<input type="date" value={f.from} onChange={set('from')} /></label>
          <label>To<input type="date" value={f.to} onChange={set('to')} /></label>
          <label>User<select value={f.userId} onChange={set('userId')}><option value="">All users</option>{opts.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
          <label>Module<select value={f.entity} onChange={set('entity')}><option value="">All modules</option>{opts.data?.entities.map((e) => <option key={e.value} value={e.value}>{e.label} ({e.count})</option>)}</select></label>
          <label>Action<select value={f.action} onChange={set('action')}><option value="">All actions</option>{opts.data?.actions.map((a) => <option key={a} value={a}>{a.replace(/[_-]/g, ' ')}</option>)}</select></label>
          <label>AWB / code<input value={f.q} onChange={set('q')} placeholder="AWB no., customer code…" /></label>
        </div>
        <div className="row" style={{ marginTop: 6 }}>
          <button className="primary">Show</button>
          <button type="button" onClick={() => openFile(`/audit/export.csv?${params}`, 'audit-log.csv')}>Export CSV</button>
          <div className="spacer" />
          {list.data && <span className="muted">{list.data.total} entries</span>}
        </div>
      </form>
      <div className="panel">
        {list.loading && !list.data ? <p className="muted">Loading…</p> : <HistoryTable rows={list.data?.items ?? []} showRecord />}
        {pages > 1 && (
          <div className="row" style={{ marginTop: 6 }}>
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Prev</button>
            <span className="muted">Page {page} of {pages}</span>
            <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next ›</button>
          </div>
        )}
      </div>
    </Shell>
  );
}
