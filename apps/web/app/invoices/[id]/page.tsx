'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import Shell from '@/components/Shell';
import EInvoicePanel from '@/components/EInvoicePanel';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { data: inv, error, setData, reload } = useApi<any>(`/invoices/${id}`);
  const act = useAction();
  const layouts = useApi<any[]>('/custom-invoices');
  const [layout, setLayout] = useState('');
  if (!inv) return <Shell><ErrorBox error={error} /></Shell>;
  return (
    <Shell title={inv.invoiceNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Invoice {inv.invoiceNo}</h1>
        <Badge value={inv.status} />
        {inv.status !== 'CANCELLED' && <span className={inv.locked ? 'lock-tag' : 'lock-tag open'}>{inv.locked ? 'Locked' : 'Open'}</span>}
        <div className="spacer" />
        {inv.status !== 'CANCELLED' && !inv.locked && can('invoice:update') && (
          <button disabled={act.busy} onClick={() => void act.run(async () => setData(await api(`/invoices/${inv.id}/lock`, { body: {} })))}>Lock</button>
        )}
        {inv.status !== 'CANCELLED' && inv.locked && can('invoice:unlock') && (
          <button disabled={act.busy} onClick={() => {
            const reason = window.prompt('Reason for unlocking? Its AWBs can then be edited by users with AWB unlock rights.');
            if (reason) void act.run(async () => setData(await api(`/invoices/${inv.id}/unlock`, { body: { reason } })));
          }}>Unlock</button>
        )}
        <select value={layout} onChange={(e) => setLayout(e.target.value)} title="Print layout (Billing > Custom invoice)" style={{ width: 'auto' }}>
          <option value="">Customer layout</option>
          <option value="BUILTIN">Built-in layout</option>
          {(layouts.data ?? []).filter((l) => l.active).map((l) => <option key={l.code} value={l.code}>{l.code} · {l.name}</option>)}
        </select>
        <button onClick={() => act.run(() => openFile(`/invoices/${inv.id}/print${layout ? `?layout=${layout}` : ''}`))}>Print / PDF</button>
        {can('invoice:unlock') && inv.status !== 'CANCELLED' && (
          <button className="danger" disabled={act.busy} onClick={() => {
            const reason = window.prompt('Reason for cancelling this invoice? Its AWBs become unbilled again.');
            if (reason) void act.run(async () => setData(await api(`/invoices/${inv.id}/cancel`, { body: { reason } })));
          }}>Cancel invoice</button>
        )}
      </div>
      <ErrorBox error={act.error} />
      <EInvoicePanel kind="invoice" id={inv.id} key={inv.status} onChange={() => void reload()} />
      <div className="panel inv-head">
        <section>
          <div className="inv-label">Bill to</div>
          <div className="inv-name">{inv.customer.name}</div>
          <div className="muted">Code {inv.customer.code}</div>
          {(inv.customer.city || inv.customer.state) && <div>{[inv.customer.city, inv.customer.state].filter(Boolean).join(', ')}</div>}
          <div>GSTIN <span className="mono">{inv.customer.gstin || '–'}</span></div>
        </section>
        <section>
          <div className="inv-label">Invoice details</div>
          <dl className="inv-dl">
            <dt>Invoice no.</dt><dd className="mono">{inv.invoiceNo}</dd>
            <dt>Invoice date</dt><dd>{fmt.date(inv.invoiceDate)}</dd>
            <dt>Billing period</dt><dd>{fmt.date(inv.periodFrom)} – {fmt.date(inv.periodTo)}</dd>
            <dt>Billed by</dt><dd>{inv.company.name}</dd>
            <dt>AWBs</dt><dd>{inv.shipments.length}</dd>
          </dl>
        </section>
        <section className="inv-sum">
          <div className="inv-label">Amount</div>
          <dl className="inv-dl num">
            <dt>Freight</dt><dd>{fmt.money(inv.freight)}</dd>
            <dt>Fuel surcharge</dt><dd>{fmt.money(inv.fuelSurcharge)}</dd>
            <dt>Other charges</dt><dd>{fmt.money(inv.otherCharges)}</dd>
            <dt className="sub">Taxable value</dt><dd className="sub">{fmt.money(inv.taxableAmount)}</dd>
            {Number(inv.igst) > 0 ? (
              <><dt>IGST @ {Number(inv.gstRate)}%</dt><dd>{fmt.money(inv.igst)}</dd></>
            ) : (
              <><dt>CGST @ {Number(inv.gstRate) / 2}%</dt><dd>{fmt.money(inv.cgst)}</dd><dt>SGST @ {Number(inv.gstRate) / 2}%</dt><dd>{fmt.money(inv.sgst)}</dd></>
            )}
          </dl>
          <div className="inv-total"><span>Total</span><span>₹ {fmt.money(inv.total)}</span></div>
        </section>
      </div>
      <div className="panel">
        <table>
          <thead><tr><th>AWB</th><th>Date</th><th>Service</th><th>Dest.</th><th className="r">Chg Wt</th><th className="r">Freight</th><th className="r">FSC</th><th className="r">Other</th><th className="r">Taxable</th></tr></thead>
          <tbody>{inv.shipments.map((s: any) => <tr key={s.id}><td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td><td>{fmt.date(s.bookingDate)}</td><td>{s.service.code}</td><td>{s.destCity} {s.destCountry}</td><td className="r">{Number(s.chargeableWeight)}</td><td className="r">{fmt.money(s.freight)}</td><td className="r">{fmt.money(s.fuelSurcharge)}</td><td className="r">{fmt.money(s.otherCharges)}</td><td className="r">{fmt.money(s.taxableAmount)}</td></tr>)}</tbody>
        </table>
        {inv.status === 'CANCELLED' && <p className="muted">Cancelled invoices keep their number; their AWBs were released for re-billing.</p>}
      </div>
    </Shell>
  );
}
