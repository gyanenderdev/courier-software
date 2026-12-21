'use client';

import { Fragment, useMemo, useState } from 'react';
import HistoryButton from '@/components/History';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

type Code = { code: string; from: string };
type Row = {
  serviceId: string; serviceCode: string; serviceName: string; active: boolean; autoBook: boolean;
  vendor: { id: string; code: string; name: string };
  adapter: { code: string; name: string; canTest: boolean; capabilities: { booking: boolean; tracking: boolean } | null };
  carrierServiceCode: string | null; credentialProfile: string | null;
  apiDoxCode: string | null; apiNonDoxCode: string | null; apiEnvelopeCode: string | null;
  vendorCodes: { dox: string | null; nonDox: string | null; envelope: string | null };
  effective: { DOX: Code; NDOX: Code; ENVELOPE: Code; profile: { profile: string; from: string } };
  credentials: { profile: string; ready: boolean; present: string[]; missing: string[] };
};
type Edit = { carrierServiceCode: string; credentialProfile: string; apiDoxCode: string; apiNonDoxCode: string; apiEnvelopeCode: string; autoBook: boolean };
type TestResult = { ok: boolean; message: string; durationMs?: number };

const CodeCell = ({ c }: { c: Code }) => (
  <td title={`From: ${c.from}`}><b>{c.code}</b><div className="muted small">{c.from}</div></td>
);

export default function ApiMapping() {
  const list = useApi<Row[]>('/carriers/mapping');
  const act = useAction();
  const [q, setQ] = useState('');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [edit, setEdit] = useState<{ id: string; v: Edit } | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult | 'busy'>>({});
  const canEdit = can('services:update');

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (list.data ?? []).filter((r) => {
      if (onlyIssues && (r.credentials.ready || r.adapter.code === 'manual')) return false;
      if (!t) return true;
      return [r.serviceCode, r.serviceName, r.vendor.code, r.vendor.name, r.adapter.code, r.credentials.profile].some((x) => x?.toLowerCase().includes(t));
    });
  }, [list.data, q, onlyIssues]);

  const api_ = (list.data ?? []).filter((r) => r.adapter.code !== 'manual');
  const ready = api_.filter((r) => r.credentials.ready).length;

  const startEdit = (r: Row) => setEdit({
    id: r.serviceId,
    v: { carrierServiceCode: r.carrierServiceCode ?? '', credentialProfile: r.credentialProfile ?? '', apiDoxCode: r.apiDoxCode ?? '', apiNonDoxCode: r.apiNonDoxCode ?? '', apiEnvelopeCode: r.apiEnvelopeCode ?? '', autoBook: r.autoBook },
  });

  const save = async () => {
    if (!edit) return;
    const saved = await act.run(() => api<Row>(`/carriers/mapping/${edit.id}`, { method: 'PUT', body: edit.v }));
    if (saved) {
      list.setData((list.data ?? []).map((r) => (r.serviceId === saved.serviceId ? saved : r)));
      setEdit(null);
    }
  };

  const test = async (id: string) => {
    setTests((t) => ({ ...t, [id]: 'busy' }));
    const r = await act.run(() => api<TestResult>(`/carriers/mapping/${id}/test`, { method: 'POST', body: {} }));
    setTests((t) => ({ ...t, [id]: r ?? { ok: false, message: 'Test failed' } }));
  };

  const set = (k: keyof Edit, val: string | boolean) => edit && setEdit({ ...edit, v: { ...edit.v, [k]: val } });

  return (
    <Shell title="API mapping">
      <div className="row">
        <h1 style={{ margin: 0 }}>Carrier API mapping</h1>
        <div className="spacer" />
        <span className="muted">{ready} of {api_.length} API services have credentials</span>
      </div>
      <p className="muted small">
        Each service sends the code shown for DOX, non-DOX and envelope (a document up to 0.5 kg). Credentials are read from the server&apos;s
        environment as <code>CARRIER_&lt;PROFILE&gt;_*</code>; this page shows only which variables are set, never their values.
      </p>
      <ErrorBox error={act.error || list.error} />
      <div className="panel">
        <div className="row" style={{ marginBottom: 6 }}>
          <input placeholder="Search service, vendor, adapter, profile" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 280 }} />
          <label className="check-inline"><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> Only missing credentials</label>
        </div>
        <table className="api-map">
          <thead>
            <tr>
              <th>Service</th><th>Vendor</th><th>Adapter</th><th>Credentials profile</th><th>Credentials</th>
              <th>DOX code</th><th>Non-DOX code</th><th>Envelope code</th><th>Auto-book</th><th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const t = tests[r.serviceId];
              const manual = r.adapter.code === 'manual';
              return (
                <Fragment key={r.serviceId}>
                  <tr className={r.active ? '' : 'muted'}>
                    <td className="nowrap"><b>{r.serviceCode}</b><div className="muted small">{r.serviceName}{r.active ? '' : ' · inactive'}</div></td>
                    <td>{r.vendor.code}<div className="muted small">{r.vendor.name}</div></td>
                    <td>{r.adapter.name}<div className="muted small">{r.adapter.code}</div></td>
                    <td>{manual ? '–' : <><code>CARRIER_{r.credentials.profile.toUpperCase()}_*</code><div className="muted small">{r.effective.profile.from}</div></>}</td>
                    <td>
                      {manual ? <span className="badge">No API</span>
                        : r.credentials.ready ? <span className="badge ACTIVE" title={r.credentials.present.join('\n')}>Set</span>
                          : <span className="badge FAILED" title={`Missing:\n${r.credentials.missing.join('\n')}`}>Missing {r.credentials.missing.length}</span>}
                      {!manual && !r.credentials.ready && <div className="muted small">{r.credentials.missing.map((m) => m.replace(`CARRIER_${r.credentials.profile.toUpperCase()}_`, '')).join(', ')}</div>}
                    </td>
                    <CodeCell c={r.effective.DOX} /><CodeCell c={r.effective.NDOX} /><CodeCell c={r.effective.ENVELOPE} />
                    <td>{r.autoBook ? 'Yes' : 'No'}</td>
                    <td className="api-map-act">
                      {canEdit && <button className="link" onClick={() => (edit?.id === r.serviceId ? setEdit(null) : startEdit(r))}>{edit?.id === r.serviceId ? 'Close' : 'Edit'}</button>}
                      <> · <HistoryButton entity="service" id={r.serviceId} title={`Service ${r.serviceCode}`} /></>
                      {canEdit && !manual && <> · <button className="link" disabled={t === 'busy'} onClick={() => test(r.serviceId)}>{t === 'busy' ? 'Testing…' : 'Test connection'}</button></>}
                      {t && t !== 'busy' && <div className={`small api-map-result ${t.ok ? 'ok-text' : 'bad-text'}`}>{t.ok ? '✓' : '✗'} {t.message}{t.durationMs !== undefined ? ` (${t.durationMs} ms)` : ''}</div>}
                    </td>
                  </tr>
                  {edit?.id === r.serviceId && (
                    <tr className="api-map-edit">
                      <td colSpan={10}>
                        <div className="grid6">
                          <label>Carrier product code<input value={edit.v.carrierServiceCode} onChange={(e) => set('carrierServiceCode', e.target.value)} placeholder={r.serviceCode} /></label>
                          <label>Service DOX code<input value={edit.v.apiDoxCode} onChange={(e) => set('apiDoxCode', e.target.value)} placeholder={r.vendorCodes.dox ? `vendor: ${r.vendorCodes.dox}` : ''} /></label>
                          <label>Service non-DOX code<input value={edit.v.apiNonDoxCode} onChange={(e) => set('apiNonDoxCode', e.target.value)} placeholder={r.vendorCodes.nonDox ? `vendor: ${r.vendorCodes.nonDox}` : ''} /></label>
                          <label>Service envelope code<input value={edit.v.apiEnvelopeCode} onChange={(e) => set('apiEnvelopeCode', e.target.value)} placeholder={r.vendorCodes.envelope ? `vendor: ${r.vendorCodes.envelope}` : 'uses DOX code'} /></label>
                          <label>Credentials profile<input value={edit.v.credentialProfile} onChange={(e) => set('credentialProfile', e.target.value.toUpperCase())} placeholder={r.effective.profile.from === 'Service' ? '' : r.effective.profile.profile.toUpperCase()} pattern="[A-Za-z0-9_]*" title="Letters, digits and _ only" /></label>
                          <label className="check-inline" style={{ alignSelf: 'end' }}><input type="checkbox" checked={edit.v.autoBook} onChange={(e) => set('autoBook', e.target.checked)} /> Book with API on save</label>
                        </div>
                        <div className="row" style={{ marginTop: 6 }}>
                          <button className="primary" disabled={act.busy} onClick={save}>Save</button>
                          <button onClick={() => setEdit(null)}>Cancel</button>
                          <span className="muted small">Order used: service type code → carrier product code → vendor type code → service code. Leave a box empty to fall back.</span>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!rows.length && <tr><td colSpan={10} className="muted">{list.loading ? 'Loading…' : 'No services'}</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
