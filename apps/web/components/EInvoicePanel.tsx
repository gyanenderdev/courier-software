'use client';

import { useState } from 'react';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const REASONS: [string, string][] = [['1', 'Duplicate'], ['2', 'Data entry mistake'], ['3', 'Order cancelled'], ['4', 'Others']];
export const STATE_LABEL: Record<string, string> = { PENDING: 'IRN pending', GENERATED: 'IRN generated', FAILED: 'IRN failed', CANCELLED: 'IRN cancelled', NOT_APPLICABLE: 'Not needed' };

/** IRN box on an invoice / note: state, IRN and ack, problems, generate and cancel. */
export default function EInvoicePanel({ kind, id, onChange }: { kind: 'invoice' | 'note'; id: string; onChange?: () => void }) {
  const { data, setData } = useApi<any>(`/einvoice/${kind}/${id}`);
  const act = useAction();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('2');
  const [remark, setRemark] = useState('');
  if (!data) return null;
  const e = data.einvoice;
  const edit = can('invoice:einvoice');

  async function run(path: string, body?: unknown) {
    const r = await act.run(() => api(`/einvoice/${kind}/${id}/${path}`, { body: body ?? {} }));
    if (r) { setData(r); setCancelling(false); onChange?.(); }
    else setData(await api(`/einvoice/${kind}/${id}`));
  }

  return (
    <div className="panel einv">
      <div className="row">
        <h2 style={{ margin: 0 }}>GST e-invoice</h2>
        <span className={`badge einv-${data.state}`}>{STATE_LABEL[data.state] ?? data.state}</span>
        {data.mode === 'SANDBOX' && <span className="muted">sandbox mode (test IRNs, not reported to GST)</span>}
        <div className="spacer" />
        {edit && ['PENDING', 'FAILED'].includes(data.state) && <button className="primary" disabled={act.busy} onClick={() => run('generate')}>Generate IRN</button>}
        {edit && data.cancellable && !cancelling && <button className="danger" onClick={() => setCancelling(true)}>Cancel IRN</button>}
      </div>
      <ErrorBox error={act.error} />
      {data.reason && <p className="muted" style={{ marginBottom: 0 }}>{data.reason}</p>}
      {data.state !== 'FAILED' && data.problems?.length > 0 && (
        <ul className="einv-problems">{data.problems.map((p: string) => <li key={p}>{p}</li>)}</ul>
      )}
      {data.state === 'FAILED' && e?.error && <ul className="einv-problems">{String(e.error).split('. ').map((p: string) => <li key={p}>{p}</li>)}</ul>}
      {e?.irn && (
        <div className="kv" style={{ marginTop: 8 }}>
          <div>IRN</div><div className="mono" style={{ wordBreak: 'break-all' }}>{e.irn}</div>
          <div>Ack no. / date</div><div>{e.ackNo} · {fmt.dateTime(e.ackDate)}</div>
          {e.cancelledAt && <><div>Cancelled</div><div>{fmt.dateTime(e.cancelledAt)} · {e.cancelReason}: {e.cancelRemark}</div></>}
          {data.state === 'GENERATED' && !data.cancellable && <><div>Cancel</div><div className="muted">24 hours have passed: correct it with a credit note</div></>}
        </div>
      )}
      {cancelling && (
        <form className="row tab-form" style={{ marginTop: 10 }} onSubmit={(ev) => { ev.preventDefault(); void run('cancel', { reason, remark }); }}>
          <label>Reason<select value={reason} onChange={(ev) => setReason(ev.target.value)}>{REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label style={{ flex: 1 }}>Remark<input value={remark} onChange={(ev) => setRemark(ev.target.value)} required minLength={3} maxLength={100} /></label>
          <button className="danger" disabled={act.busy}>Cancel IRN on portal</button>
          <button type="button" onClick={() => setCancelling(false)}>Back</button>
        </form>
      )}
    </div>
  );
}

export function EInvoiceBadge({ state }: { state: string }) {
  return state === 'NOT_APPLICABLE' ? <span className="muted">Not needed</span> : <Badge value={state} />;
}
