'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const today = () => new Date().toISOString().slice(0, 10);

/** ITD Accounts: bank accounts and the Bank Ledger report. */
export default function BankAccounts() {
  const list = useApi<any[]>('/bank-accounts');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const act = useAction();
  const [f, setF] = useState<any>(null);
  const [sel, setSel] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const led = useApi<any>(sel ? `/bank-accounts/${sel}/ledger?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}` : null);

  async function save(e: FormEvent) {
    e.preventDefault();
    const { id, balance, companyCode, createdAt, ...body } = f;
    body.openingBalance = Number(body.openingBalance || 0);
    body.openingDate = String(body.openingDate).slice(0, 10);
    for (const k of ['ifsc', 'branch']) if (body[k] === '') body[k] = null;
    if (await act.run(() => api(id ? `/bank-accounts/${id}` : '/bank-accounts', { method: id ? 'PATCH' : 'POST', body }))) {
      setF(null);
      await list.reload();
    }
  }
  const total = (list.data ?? []).reduce((s, a) => s + Number(a.balance), 0);

  return (
    <Shell title="Bank accounts">
      <div className="row" style={{ marginBottom: 8 }}>
        <h1 style={{ margin: 0 }}>Bank accounts & bank ledger</h1>
        <div className="spacer" />
        {can('accounts:create') && <button className="primary" onClick={() => setF({ companyId: companies.data?.[0]?.id ?? '', name: '', accountNo: '', ifsc: '', branch: '', openingBalance: '0', openingDate: today(), active: true })}>New bank account</button>}
      </div>
      <ErrorBox error={act.error || list.error} />
      {f && (
        <form className="panel" onSubmit={save}>
          <h2>{f.id ? 'Edit bank account' : 'New bank account'}</h2>
          <div className="grid4">
            <label>Company *<select required disabled={!!f.id} value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })}>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
            <label>Bank name *<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="HDFC current / Cash in hand" /></label>
            <label>Account no. *<input required value={f.accountNo} onChange={(e) => setF({ ...f, accountNo: e.target.value })} /></label>
            <label>IFSC<input value={f.ifsc ?? ''} onChange={(e) => setF({ ...f, ifsc: e.target.value.toUpperCase() })} /></label>
            <label>Branch<input value={f.branch ?? ''} onChange={(e) => setF({ ...f, branch: e.target.value })} /></label>
            <label>Opening balance<input type="number" step="0.01" value={f.openingBalance} onChange={(e) => setF({ ...f, openingBalance: e.target.value })} /></label>
            <label>Opening date *<input type="date" required value={String(f.openingDate).slice(0, 10)} onChange={(e) => setF({ ...f, openingDate: e.target.value })} /></label>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <label className="check-inline"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active</label>
            <div className="spacer" />
            <button type="button" onClick={() => setF(null)}>Cancel</button>
            <button className="primary" disabled={act.busy}>Save</button>
          </div>
        </form>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>Company</th><th>Bank name</th><th>Bank account no.</th><th>IFSC</th><th className="num">Available balance</th><th>Status</th><th /></tr></thead>
          <tbody>
            {(list.data ?? []).map((a) => (
              <tr key={a.id} className={sel === a.id ? 'selected' : ''}>
                <td>{a.companyCode}</td><td>{a.name}</td><td>{a.accountNo}</td><td>{a.ifsc ?? ''}</td><td className="num"><b>{fmt.money(a.balance)}</b></td>
                <td>{a.active ? 'Active' : 'Inactive'}</td>
                <td className="nowrap"><button className="link" onClick={() => setSel(a.id)}>Ledger</button>{can('accounts:update') && <button className="link" onClick={() => setF({ ...a })}>Edit</button>}</td>
              </tr>
            ))}
            {!!list.data?.length && <tr><td colSpan={4}><b>Total</b></td><td className="num"><b>{fmt.money(total)}</b></td><td colSpan={2} /></tr>}
          </tbody>
        </table>
      </div>
      {led.data && (
        <div className="panel">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>{led.data.account.name} {led.data.account.accountNo}</h2>
            <div className="spacer" />
            <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <button onClick={() => window.print()}>Print</button>
          </div>
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Particulars</th><th className="num">In</th><th className="num">Out</th><th className="num">Balance</th></tr></thead>
            <tbody>
              <tr><td colSpan={6}>Opening</td><td className="num">{fmt.money(led.data.opening)}</td></tr>
              {led.data.rows.map((r: any) => (
                <tr key={r.type + r.id}>
                  <td>{fmt.date(r.date)}</td><td>{r.type.replace('_', ' ').toLowerCase()}</td><td>{r.ref}</td><td>{r.narration ?? ''}</td>
                  <td className="num">{Number(r.debit) ? fmt.money(r.debit) : ''}</td><td className="num">{Number(r.credit) ? fmt.money(r.credit) : ''}</td><td className="num">{fmt.money(r.balance)}</td>
                </tr>
              ))}
              <tr><td colSpan={4}><b>Closing</b></td><td className="num">{fmt.money(led.data.totalDebit)}</td><td className="num">{fmt.money(led.data.totalCredit)}</td><td className="num"><b>{fmt.money(led.data.closing)}</b></td></tr>
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
