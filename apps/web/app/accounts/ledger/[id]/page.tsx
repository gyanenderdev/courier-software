'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';

const INVOICE_LINK = '/invoices/';

export default function Ledger() {
  const { id } = useParams<{ id: string }>();
  const fyStart = (() => { const d = new Date(); const y = d.getMonth() < 3 ? d.getFullYear() - 1 : d.getFullYear(); return `${y}-04-01`; })();
  const [range, setRange] = useState({ from: fyStart, to: new Date().toISOString().slice(0, 10) });
  const qs = `from=${range.from}&to=${range.to}`;
  const l = useApi<any>(`/accounts/customers/${id}/ledger?${qs}`);
  const o = useApi<any>(`/accounts/customers/${id}/outstanding`);
  const act = useAction();
  const open = o.data?.rows[0]?.invoices ?? [];
  return (
    <Shell title="Ledger">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Ledger · {l.data?.customer.code} {l.data?.customer.name}</h1>
        <div className="spacer" />
        <label>From<input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label>To<input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        {can('accounts:export') && <button onClick={() => act.run(() => openFile(`/accounts/customers/${id}/ledger.csv?${qs}`, `ledger-${l.data?.customer.code ?? 'customer'}.csv`))}>Export CSV</button>}
      </div>
      <ErrorBox error={l.error ?? act.error} />
      {l.data && (
        <div className="panel">
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Narration</th><th className="r">Debit</th><th className="r">Credit</th><th className="r">Balance</th></tr></thead>
            <tbody>
              <tr><td>{fmt.date(range.from)}</td><td colSpan={5} className="muted">Opening balance</td><td className="r">{fmt.money(l.data.opening)}</td></tr>
              {l.data.rows.map((r: any) => (
                <tr key={r.type + r.id}>
                  <td>{fmt.date(r.date)}</td><td><Badge value={r.type} /></td>
                  <td>{r.type === 'INVOICE' ? <Link href={INVOICE_LINK + r.id}>{r.ref}</Link> : r.ref}</td>
                  <td>{r.narration}</td>
                  <td className="r">{Number(r.debit) ? fmt.money(r.debit) : ''}</td>
                  <td className="r">{Number(r.credit) ? fmt.money(r.credit) : ''}</td>
                  <td className="r">{fmt.money(r.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={4}>Closing balance</td><td className="r">{fmt.money(l.data.totalDebit)}</td><td className="r">{fmt.money(l.data.totalCredit)}</td><td className="r">{fmt.money(l.data.closing)}</td></tr></tfoot>
          </table>
        </div>
      )}
      <div className="panel">
        <h2>Open invoices</h2>
        <table>
          <thead><tr><th>Invoice</th><th>Date</th><th className="r">Total</th><th className="r">Received</th><th className="r">Notes</th><th className="r">Outstanding</th></tr></thead>
          <tbody>
            {open.map((i: any) => <tr key={i.id}><td><Link href={`/invoices/${i.id}`}>{i.invoiceNo}</Link></td><td>{fmt.date(i.invoiceDate)}</td><td className="r">{fmt.money(i.total)}</td><td className="r">{fmt.money(i.received)}</td><td className="r">{fmt.money(i.adjustments)}</td><td className="r"><b>{fmt.money(i.outstanding)}</b></td></tr>)}
            {!open.length && <tr><td colSpan={6} className="muted">No open invoices.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
