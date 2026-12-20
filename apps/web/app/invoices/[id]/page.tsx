'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { data: inv, error, setData } = useApi<any>(`/invoices/${id}`);
  const act = useAction();
  if (!inv) return <Shell><ErrorBox error={error} /></Shell>;
  return (
    <Shell title={inv.invoiceNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Invoice {inv.invoiceNo}</h1>
        <Badge value={inv.status} />
        <div className="spacer" />
        <button onClick={() => act.run(() => openFile(`/invoices/${inv.id}/print`))}>Print / PDF</button>
        {can('invoice:unlock') && inv.status !== 'CANCELLED' && (
          <button className="danger" disabled={act.busy} onClick={() => {
            const reason = window.prompt('Reason for cancelling this invoice? Its AWBs become unbilled again.');
            if (reason) void act.run(async () => setData(await api(`/invoices/${inv.id}/cancel`, { body: { reason } })));
          }}>Cancel invoice</button>
        )}
      </div>
      <ErrorBox error={act.error} />
      <div className="grid2">
        <div className="panel kv">
          <div>Customer</div><div>{inv.customer.code} · {inv.customer.name}</div>
          <div>Billed by</div><div>{inv.company.name}</div>
          <div>Date</div><div>{fmt.date(inv.invoiceDate)}</div>
          <div>Period</div><div>{fmt.date(inv.periodFrom)} – {fmt.date(inv.periodTo)}</div>
        </div>
        <div className="panel kv">
          <div>Freight</div><div>{fmt.money(inv.freight)}</div>
          <div>Fuel surcharge</div><div>{fmt.money(inv.fuelSurcharge)}</div>
          <div>Other charges</div><div>{fmt.money(inv.otherCharges)}</div>
          <div>Taxable</div><div>{fmt.money(inv.taxableAmount)}</div>
          {Number(inv.igst) > 0 ? <><div>IGST {Number(inv.gstRate)}%</div><div>{fmt.money(inv.igst)}</div></> : <><div>CGST + SGST</div><div>{fmt.money(inv.cgst)} + {fmt.money(inv.sgst)}</div></>}
          <div><b>Total</b></div><div><b>₹ {fmt.money(inv.total)}</b></div>
        </div>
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
