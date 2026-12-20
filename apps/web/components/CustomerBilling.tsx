'use client';

import { FormEvent, useEffect, useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const CYCLES: [string, string][] = [['NONE', 'No fixed cycle'], ['WEEKLY', 'Weekly (Mon–Sun)'], ['FORTNIGHTLY', 'Fortnightly (1–15, 16–end)'], ['MONTHLY', 'Monthly']];

type Settings = { invoiceCycle: string; autoInvoice: boolean; seriesId: string | null; agingLimitDays: number; limitAction: string; emailOutstanding: boolean };

/** Staff screen: invoice cycle, auto invoice, credit / aging limits and the weekly outstanding email for one customer. */
export default function CustomerBilling({ customer, onClose }: { customer: { id: string; code: string; name: string }; onClose: () => void }) {
  const s = useApi<Settings & { creditLimit: string; series: { id: string; prefix: string }[]; lastAutoPeriod: string | null }>(`/customers/${customer.id}/billing-settings`);
  const [f, setF] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);
  const act = useAction();
  const edit = can('customers:update');
  useEffect(() => {
    if (s.data) {
      const { invoiceCycle, autoInvoice, seriesId, agingLimitDays, limitAction, emailOutstanding } = s.data;
      setF({ invoiceCycle, autoInvoice, seriesId: seriesId ?? null, agingLimitDays, limitAction, emailOutstanding });
    }
  }, [s.data]);
  if (!f) return <div className="panel"><ErrorBox error={s.error} />Loading…</div>;

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    const r = await act.run(() => api(`/customers/${customer.id}/billing-settings`, { method: 'PUT', body: { ...f, seriesId: f!.seriesId || null } }));
    if (r) setSaved(true);
  }
  const check = (k: 'autoInvoice' | 'emailOutstanding', label: string) => (
    <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6, color: 'var(--text)' }}>
      <input type="checkbox" disabled={!edit} checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{label}
    </label>
  );

  return (
    <form className="panel" onSubmit={save}>
      <div className="row" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Billing settings · {customer.code} {customer.name}</h2>
        <div className="spacer" />
        <button type="button" onClick={onClose}>Close</button>
      </div>
      <ErrorBox error={act.error || s.error} />
      <h3 className="sub">Invoicing</h3>
      <div className="grid4">
        <label>Invoice cycle<select disabled={!edit} value={f.invoiceCycle} onChange={(e) => setF({ ...f, invoiceCycle: e.target.value, autoInvoice: e.target.value === 'NONE' ? false : f.autoInvoice })}>{CYCLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Invoice series<select disabled={!edit} value={f.seriesId ?? ''} onChange={(e) => setF({ ...f, seriesId: e.target.value || null })}><option value="">Company default</option>{s.data?.series.map((x) => <option key={x.id} value={x.id}>{x.prefix}</option>)}</select></label>
        <div style={{ alignSelf: 'end' }}>{check('autoInvoice', 'Raise invoice automatically after each cycle')}</div>
        <div className="muted" style={{ alignSelf: 'end', fontSize: 12 }}>{s.data?.lastAutoPeriod ? `Last auto invoice up to ${fmt.date(s.data.lastAutoPeriod)}` : 'No auto invoice yet'}</div>
      </div>
      <h3 className="sub">Limits</h3>
      <div className="grid4">
        <label>Credit limit<input disabled value={Number(s.data?.creditLimit) > 0 ? `₹ ${fmt.money(s.data?.creditLimit)}` : 'No limit'} title="Change it with Edit on the customer" /></label>
        <label>Aging limit (days, 0 = off)<input type="number" min={0} max={365} disabled={!edit} value={f.agingLimitDays} onChange={(e) => setF({ ...f, agingLimitDays: Number(e.target.value) })} /></label>
        <label>When a limit is crossed<select disabled={!edit} value={f.limitAction} onChange={(e) => setF({ ...f, limitAction: e.target.value })}><option value="BLOCK">Stop the booking</option><option value="HOLD">Book it, but put the AWB on hold</option><option value="CONFIRM">Ask the booking person to confirm</option></select></label>
      </div>
      <h3 className="sub">Statements</h3>
      <div className="row">{check('emailOutstanding', 'Email the outstanding statement every Monday, 10 AM')}</div>
      <p className="muted" style={{ fontSize: 12 }}>Users with credit override (managers) are never stopped by these limits.</p>
      {edit && <div className="row"><div className="spacer" />{saved && <span className="muted">Saved.</span>}<button className="primary" disabled={act.busy}>Save</button></div>}
    </form>
  );
}
