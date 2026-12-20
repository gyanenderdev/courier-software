'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const ORDER = ['HIGHER', 'DUPLICATE', 'NOT_FOUND', 'NO_COST', 'LOWER', 'MATCHED'];

export default function BillReco() {
  const { id } = useParams<{ id: string }>();
  const [tolerance, setTolerance] = useState('1');
  const [only, setOnly] = useState('');
  const { data, error, reload } = useApi<any>(`/purchase-bills/${id}/reco?tolerance=${Number(tolerance) || 0}`);
  const act = useAction();
  if (!data) return <Shell><ErrorBox error={error} /></Shell>;
  const { bill } = data;
  const rows = data.rows.filter((r: any) => !only || r.status === only).sort((a: any, b: any) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  return (
    <Shell title={`Bill ${bill.billNo}`}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>{bill.vendor.name} · bill {bill.billNo}</h1>
        <Badge value={bill.status} />
        <div className="spacer" />
        {can('purchase:delete') && bill.status === 'ACTIVE' && (
          <button className="danger" disabled={act.busy} onClick={() => {
            const reason = window.prompt('Reason for cancelling this bill?');
            if (reason) void act.run(async () => { await api(`/purchase-bills/${id}/cancel`, { body: { reason } }); await reload(); });
          }}>Cancel bill</button>
        )}
      </div>
      <ErrorBox error={act.error} />
      {(bill.mawbNo || bill.jobNo || bill.portOfDeparture || bill.items?.length > 0) && (
        <div className="panel">
          <div className="row" style={{ flexWrap: "wrap", gap: "6px 18px" }}>
            {([['MAWB', bill.mawbNo], ['Flight', bill.flightNo], ['Gross weight', bill.grossWeight && Number(bill.grossWeight)], ['Port of departure', bill.portOfDeparture], ['Port of arrival', bill.portOfArrival],
              ['Job no.', bill.jobNo], ['Sub agent', bill.subAgent], ['Shipper', bill.shipperName], ['Goods', bill.goodsDescription], ['Due date', bill.dueDate && fmt.date(bill.dueDate)]] as [string, any][])
              .filter(([, v]) => v).map(([k, v]) => <div key={k}><span className="muted">{k}</span> <b>{v}</b></div>)}
          </div>
          {bill.items?.length > 0 && (
            <table style={{ marginTop: 8 }}>
              <thead><tr><th>MAWB</th><th>Description</th><th className="r">Weight</th><th className="r">Unit rate</th><th className="r">Rate</th><th>GST</th><th className="r">IGST</th><th className="r">CGST</th><th className="r">SGST</th><th className="r">Total</th></tr></thead>
              <tbody>{bill.items.map((i: any, n: number) => (
                <tr key={n}><td>{i.mawb ?? ''}</td><td>{i.description}</td><td className="r">{i.weight}</td><td className="r">{fmt.money(i.unitRate)}</td><td className="r">{fmt.money(i.rate)}</td><td>{i.gstType} {i.taxPercent}%</td>
                  <td className="r">{fmt.money(i.igst)}</td><td className="r">{fmt.money(i.cgst)}</td><td className="r">{fmt.money(i.sgst)}</td><td className="r">{fmt.money(i.total)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}
      <div className="grid4" style={{ marginBottom: 16 }}>
        <div className="panel kpi"><div className="muted">Bill total</div><b>₹ {fmt.money(bill.total)}</b><div className="muted">taxable {fmt.money(bill.taxableAmount)} + GST {fmt.money(bill.gstAmount)}</div></div>
        <div className="panel kpi"><div className="muted">AWB lines</div><b>{bill.lineCount}</b><div className="muted">sum ₹ {fmt.money(bill.linesTotal)}</div></div>
        <div className="panel kpi"><div className="muted">Over-billed</div><b className={Number(data.overBilled) > 0 ? 'neg' : ''}>₹ {fmt.money(data.overBilled)}</b><div className="muted">claim this back from the vendor</div></div>
        <div className="panel kpi"><div className="muted">Our AWBs not on this bill</div><b>{data.notBilled.length}</b><div className="muted">{bill.periodFrom ? `${fmt.date(bill.periodFrom)} – ${fmt.date(bill.periodTo)}` : 'set a bill period to see these'}</div></div>
      </div>
      <div className="panel">
        <div className="row" style={{ marginBottom: 8, alignItems: 'center' }}>
          {Object.entries(data.summary).map(([k, v]: [string, any]) => (
            <button key={k} className={only === k ? 'primary' : ''} onClick={() => setOnly(only === k ? '' : k)}>{k.replace('_', ' ')} · {v.count}</button>
          ))}
          <div className="spacer" />
          <label>Tolerance ₹<input type="number" min="0" step="0.5" value={tolerance} onChange={(e) => setTolerance(e.target.value)} style={{ width: 90 }} /></label>
        </div>
        <table>
          <thead><tr><th>Billed ref</th><th>Our AWB</th><th>Booked</th><th className="r">Our wt</th><th className="r">Billed wt</th><th className="r">Expected</th><th className="r">Billed</th><th className="r">Diff</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r: any) => (
              <tr key={r.id}>
                <td>{r.ref}</td><td>{r.awbNo ? <Link href={`/shipments/${r.awbNo}`}>{r.awbNo}</Link> : '–'}</td><td>{fmt.date(r.bookingDate)}</td>
                <td className="r">{r.ourWeight ?? '–'}</td><td className="r">{r.billedWeight ?? '–'}</td>
                <td className="r">{r.expected === null ? '–' : fmt.money(r.expected)}</td><td className="r">{fmt.money(r.billed)}</td>
                <td className={`r ${Number(r.diff) > 0 ? 'neg' : ''}`}>{r.diff === null ? '–' : fmt.money(r.diff)}</td>
                <td><Badge value={r.status} />{r.alsoOnBill && <div className="muted">also on {r.alsoOnBill}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.notBilled.length > 0 && (
        <div className="panel">
          <h2>Our AWBs in this period that the vendor has not billed</h2>
          <table>
            <thead><tr><th>AWB</th><th>Forwarding no.</th><th>Booked</th><th className="r">Expected cost</th></tr></thead>
            <tbody>{data.notBilled.map((s: any) => <tr key={s.id}><td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td><td>{s.forwardingNo ?? '–'}</td><td>{fmt.date(s.bookingDate)}</td><td className="r">{s.purchaseAmount ? fmt.money(s.purchaseAmount) : '–'}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
