'use client';

import { useState } from 'react';
import PortalShell from '@/components/PortalShell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { fmt, openFile } from '@/lib/api';

export default function PortalInvoices() {
  const fyStart = (() => { const d = new Date(); const y = d.getMonth() < 3 ? d.getFullYear() - 1 : d.getFullYear(); return `${y}-04-01`; })();
  const [range, setRange] = useState({ from: fyStart, to: new Date().toISOString().slice(0, 10) });
  const inv = useApi<any[]>('/portal/invoices');
  const l = useApi<any>(`/portal/ledger?from=${range.from}&to=${range.to}`);
  const act = useAction();
  const due = inv.data?.reduce((s, i) => s + Number(i.outstanding), 0) ?? 0;
  return (
    <PortalShell title="Invoices & ledger">
      <h1>Invoices & ledger</h1>
      <ErrorBox error={inv.error || l.error || act.error} />
      <div className="grid4">
        <div className="panel kpi"><span className="muted">Total due</span><b className={due > 0 ? 'neg' : ''}>₹ {fmt.money(due)}</b></div>
        <div className="panel kpi"><span className="muted">Invoices</span><b>{inv.data?.length ?? 0}</b></div>
      </div>
      <div className="panel">
        <h2>Invoices</h2>
        <table>
          <thead><tr><th>Invoice</th><th>Date</th><th>Period</th><th className="r">AWBs</th><th className="r">Taxable</th><th className="r">Total</th><th className="r">Due</th><th></th></tr></thead>
          <tbody>
            {inv.data?.map((i) => (
              <tr key={i.id}>
                <td>{i.invoiceNo}</td><td>{fmt.date(i.invoiceDate)}</td><td>{fmt.date(i.periodFrom)} – {fmt.date(i.periodTo)}</td>
                <td className="r">{i._count.shipments}</td><td className="r">{fmt.money(i.taxableAmount)}</td><td className="r">{fmt.money(i.total)}</td>
                <td className="r">{Number(i.outstanding) > 0 ? <b>{fmt.money(i.outstanding)}</b> : <span className="badge RECEIVED">PAID</span>}</td>
                <td><button className="link" onClick={() => act.run(() => openFile(`/portal/invoices/${i.id}/print`))}>View / print</button></td>
              </tr>
            ))}
            {inv.data && !inv.data.length && <tr><td colSpan={8} className="muted">No invoices yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Account statement</h2>
          <div className="spacer" />
          <label>From<input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
          <label>To<input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        </div>
        {l.data && (
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Details</th><th className="r">Debit</th><th className="r">Credit</th><th className="r">Balance</th></tr></thead>
            <tbody>
              <tr><td>{fmt.date(range.from)}</td><td colSpan={5} className="muted">Opening balance</td><td className="r">{fmt.money(l.data.opening)}</td></tr>
              {l.data.rows.map((r: any) => (
                <tr key={r.type + r.id}>
                  <td>{fmt.date(r.date)}</td><td><Badge value={r.type} /></td><td>{r.ref}</td><td>{r.narration}</td>
                  <td className="r">{Number(r.debit) ? fmt.money(r.debit) : ''}</td><td className="r">{Number(r.credit) ? fmt.money(r.credit) : ''}</td><td className="r">{fmt.money(r.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={4}>Closing balance</td><td className="r">{fmt.money(l.data.totalDebit)}</td><td className="r">{fmt.money(l.data.totalCredit)}</td><td className="r">{fmt.money(l.data.closing)}</td></tr></tfoot>
          </table>
        )}
      </div>
    </PortalShell>
  );
}
