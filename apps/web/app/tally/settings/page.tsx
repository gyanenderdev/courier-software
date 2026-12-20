'use client';

import { FormEvent, useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

const LEDGERS = [
  ['salesLedger', 'Sales (courier charges)'], ['cgstLedger', 'Output CGST'], ['sgstLedger', 'Output SGST'], ['igstLedger', 'Output IGST'],
  ['tdsReceivableLedger', 'TDS receivable'], ['purchaseLedger', 'Purchase (freight)'], ['inputGstLedger', 'Input GST'], ['tdsPayableLedger', 'TDS payable'],
  ['roundOffLedger', 'Round off'],
] as const;
const MODES = ['CASH', 'CHEQUE', 'NEFT', 'UPI', 'CARD', 'OTHER'];
const VTYPES = [['sales', 'Sales'], ['creditNote', 'Credit note'], ['debitNote', 'Debit note'], ['receipt', 'Receipt'], ['purchase', 'Purchase'], ['payment', 'Payment']] as const;

export default function TallySettings() {
  const companies = useApi<any[]>('/companies');
  const [companyId, setCompanyId] = useState('');
  const settings = useApi<any>(companyId ? `/tally/settings/${companyId}` : null);
  const parties = useApi<{ customers: any[]; vendors: any[] }>('/tally/parties');
  const [s, setS] = useState<any | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const act = useAction();
  const edit = can('accounts:update');
  useEffect(() => { if (!companyId && companies.data?.length) setCompanyId(companies.data[0].id); }, [companies.data, companyId]);
  useEffect(() => { if (settings.data) setS(settings.data.settings); }, [settings.data]);
  useEffect(() => {
    if (parties.data) setNames(Object.fromEntries([...parties.data.customers.map((c) => ['c:' + c.id, c.tallyLedger ?? '']), ...parties.data.vendors.map((v) => ['v:' + v.id, v.tallyLedger ?? ''])]));
  }, [parties.data]);

  async function saveLedgers(e: FormEvent) {
    e.preventDefault();
    setMsg('');
    if (await act.run(() => api(`/tally/settings/${companyId}`, { method: 'PUT', body: s }))) setMsg('Ledger names saved.');
  }
  async function saveParties() {
    setMsg('');
    const changed = (list: any[], p: string) => list.filter((x) => (x.tallyLedger ?? '') !== (names[p + x.id] ?? '')).map((x) => ({ id: x.id, tallyLedger: names[p + x.id] || null }));
    const body = { customers: changed(parties.data!.customers, 'c:'), vendors: changed(parties.data!.vendors, 'v:') };
    const r = await act.run(() => api('/tally/parties', { method: 'PATCH', body }));
    if (r) { parties.setData(r as any); setMsg('Party ledger names saved.'); }
  }
  const field = (k: string, label: string, value: string, onChange: (v: string) => void) => (
    <label key={k}>{label}<input value={value} required disabled={!edit} onChange={(e) => onChange(e.target.value)} /></label>
  );

  return (
    <Shell title="Tally ledgers">
      <h1>Tally ledger names</h1>
      <p className="muted" style={{ marginTop: -8 }}>Names must match the ledgers and voucher types in your Tally company exactly. Party ledgers you leave blank use the customer / vendor name.</p>
      <ErrorBox error={act.error || settings.error || parties.error} />
      {msg && <div className="panel" style={{ background: '#e9f7ef', borderColor: '#b7e2c6', padding: 10 }}>{msg}</div>}
      {s && (
        <form className="panel" onSubmit={saveLedgers}>
          <div className="row" style={{ alignItems: 'flex-end', marginBottom: 12 }}>
            <label>Company<select value={companyId} onChange={(e) => { setCompanyId(e.target.value); setS(null); }}>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
            <label style={{ minWidth: 320 }}>Company name in Tally<input value={s.tallyCompany} disabled={!edit} placeholder="Blank = the company open in Tally" onChange={(e) => setS({ ...s, tallyCompany: e.target.value })} /></label>
            {!settings.data?.saved && <span className="chip">Default names, not saved yet</span>}
          </div>
          <h3 className="sec-title">Ledgers</h3>
          <div className="grid4">{LEDGERS.map(([k, l]) => field(k, l, s[k], (v) => setS({ ...s, [k]: v })))}</div>
          <h3 className="sec-title" style={{ marginTop: 16 }}>Cash / bank ledger by payment mode</h3>
          <div className="grid3" style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }}>{MODES.map((m) => field('b' + m, m, s.bankLedgers[m], (v) => setS({ ...s, bankLedgers: { ...s.bankLedgers, [m]: v } })))}</div>
          <h3 className="sec-title" style={{ marginTop: 16 }}>Voucher types</h3>
          <div className="grid3" style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }}>{VTYPES.map(([k, l]) => field('t' + k, l, s.voucherTypes[k], (v) => setS({ ...s, voucherTypes: { ...s.voucherTypes, [k]: v } })))}</div>
          {edit && <div className="row" style={{ marginTop: 12 }}><div className="spacer" /><button className="primary" disabled={act.busy}>Save ledger names</button></div>}
        </form>
      )}
      {parties.data && (
        <div className="panel">
          <div className="row" style={{ marginBottom: 10 }}>
            <h3 className="sec-title" style={{ margin: 0 }}>Party ledgers</h3>
            <div className="spacer" />
            {edit && <button className="primary" disabled={act.busy} onClick={saveParties}>Save party names</button>}
          </div>
          <div className="grid2">
            {(['customers', 'vendors'] as const).map((kind) => (
              <table key={kind}>
                <thead><tr><th>{kind === 'customers' ? 'Customer' : 'Vendor'}</th><th>Ledger name in Tally</th></tr></thead>
                <tbody>
                  {parties.data![kind].map((x: any) => {
                    const key = (kind === 'customers' ? 'c:' : 'v:') + x.id;
                    return (
                      <tr key={x.id}>
                        <td>{x.code}<div className="muted" style={{ fontSize: 12 }}>{x.name}</div></td>
                        <td><input value={names[key] ?? ''} placeholder={x.name} disabled={!edit} onChange={(e) => setNames({ ...names, [key]: e.target.value })} style={{ width: '100%' }} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ))}
          </div>
        </div>
      )}
    </Shell>
  );
}
