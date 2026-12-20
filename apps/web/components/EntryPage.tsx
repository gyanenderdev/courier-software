'use client';

import { FormEvent, ReactNode, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export type EntryField = {
  key: string; label: string; type?: 'text' | 'number' | 'date' | 'select'; required?: boolean;
  options?: { value: string; label: string }[]; default?: string;
};
export type EntryCol = { label: string; value: (r: any) => ReactNode; num?: boolean };

/**
 * List + add form + cancel for a simple accounts entry (bank transfer, refund,
 * opening balance, vendor note). Cancel asks for a reason.
 */
export default function EntryPage(props: {
  title: string; path: string; listPath?: string; perm: string; fields: EntryField[]; cols: EntryCol[];
  toBody?: (f: Record<string, string>) => Record<string, unknown>; extra?: ReactNode; hint?: string;
}) {
  const list = useApi<any[]>(props.listPath ?? props.path);
  const act = useAction();
  const blank = () => Object.fromEntries(props.fields.map((x) => [x.key, x.default ?? (x.type === 'date' ? new Date().toISOString().slice(0, 10) : '')]));
  const [f, setF] = useState<Record<string, string> | null>(null);
  const [status, setStatus] = useState('ACTIVE');

  async function save(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {};
    for (const x of props.fields) {
      const v = f![x.key];
      if (v === '' || v === undefined) continue;
      body[x.key] = x.type === 'number' ? Number(v) : v;
    }
    if (await act.run(() => api(props.path, { body: props.toBody ? props.toBody(f!) : body }))) {
      setF(null);
      await list.reload();
    }
  }
  async function cancel(id: string) {
    const reason = prompt('Reason for cancelling');
    if (!reason) return;
    if (await act.run(() => api(`${props.path}/${id}/cancel`, { body: { reason } }))) await list.reload();
  }
  const rows = (list.data ?? []).filter((r) => !status || r.status === status);

  return (
    <Shell title={props.title}>
      <div className="row" style={{ marginBottom: 8 }}>
        <h1 style={{ margin: 0 }}>{props.title}</h1>
        {props.hint && <span className="muted">{props.hint}</span>}
        <div className="spacer" />
        {can(`${props.perm}:create`) && <button className="primary" onClick={() => setF(blank())}>New</button>}
      </div>
      <ErrorBox error={act.error || list.error} />
      {props.extra}
      {f && (
        <form className="panel" onSubmit={save}>
          <div className="grid4">
            {props.fields.map((x) => (
              <label key={x.key}>{x.label}{x.required && ' *'}
                {x.type === 'select' ? (
                  <select required={x.required} value={f[x.key]} onChange={(e) => setF({ ...f, [x.key]: e.target.value })}>
                    {!x.default && <option value="">—</option>}
                    {x.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                ) : (
                  <input type={x.type ?? 'text'} step={x.type === 'number' ? '0.01' : undefined} required={x.required} value={f[x.key]} onChange={(e) => setF({ ...f, [x.key]: e.target.value })} />
                )}
              </label>
            ))}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <div className="spacer" />
            <button type="button" onClick={() => setF(null)}>Cancel</button>
            <button className="primary" disabled={act.busy}>Save</button>
          </div>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="ACTIVE">Active</option><option value="CANCELLED">Cancelled</option><option value="">All</option></select>
          <span className="muted">{rows.length} entries</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr>{props.cols.map((c) => <th key={c.label} className={c.num ? 'num' : ''}>{c.label}</th>)}<th>Status</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {props.cols.map((c) => <td key={c.label} className={c.num ? 'num' : ''}>{c.value(r)}</td>)}
                  <td><Badge value={r.status} /></td>
                  <td>{r.status === 'ACTIVE' && can(`${props.perm}:delete`) && <button className="link danger" onClick={() => cancel(r.id)}>Cancel</button>}</td>
                </tr>
              ))}
              {list.data && !rows.length && <tr><td colSpan={props.cols.length + 2} className="muted">Nothing here yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </Shell>
  );
}

export const money = (v: unknown) => fmt.money(v);
export const date = (v: unknown) => fmt.date(v);
