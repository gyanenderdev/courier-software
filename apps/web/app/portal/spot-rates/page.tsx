'use client';

import Link from 'next/link';
import PortalShell from '@/components/PortalShell';
import SpotRateForm from '@/components/SpotRateForm';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, fmt } from '@/lib/api';

/** Customer asks for a one-off rate; office quotes; customer accepts and books with the request no. */
export default function PortalSpotRates() {
  const list = useApi<any[]>('/portal/spot-rates');
  const act = useAction();
  const decide = async (id: string, what: 'accept' | 'reject') => { if (await act.run(() => api(`/portal/spot-rates/${id}/${what}`, { method: 'POST' }))) void list.reload(); };
  return (
    <PortalShell title="Spot rates">
      <h1>Spot rate requests</h1>
      <ErrorBox error={list.error || act.error} />
      <SpotRateForm busy={act.busy} onSubmit={async (body) => { const r = await act.run(() => api('/portal/spot-rates', { body })); if (r) void list.reload(); return !!r; }} />
      <div className="panel">
        <h2>My requests</h2>
        <div className="table-scroll">
          <table className="dense">
            <thead><tr><th>Request no.</th><th>To</th><th className="r">PCS</th><th className="r">Chg. wt</th><th className="r">Freight / kg</th><th className="r">FSC %</th><th className="r">Other</th><th className="r">Total incl. GST</th><th>Valid till</th><th>Note</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {list.data?.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.requestNo}</b></td><td>{[r.destCity, r.destCountry].filter(Boolean).join(', ')}</td><td className="r">{r.pieces}</td><td className="r">{Number(r.chargeableWeight)}</td>
                  <td className="r">{r.freightPerKg ? fmt.money(r.freightPerKg) : ''}</td><td className="r">{r.fscPercent ?? ''}</td><td className="r">{r.otherCharges ? fmt.money(r.otherCharges) : ''}</td>
                  <td className="r">{r.quotedTotal ? <b>₹ {fmt.money(r.quotedTotal)}</b> : <span className="muted">waiting</span>}</td><td>{r.validTill ? fmt.date(r.validTill) : ''}</td><td>{r.quoteNote ?? ''}</td>
                  <td><Badge value={r.status} />{r.awbNo ? ` ${r.awbNo}` : ''}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {r.status === 'QUOTED' && <><button className="link" onClick={() => decide(r.id, 'accept')}>Accept</button> · <button className="link" onClick={() => decide(r.id, 'reject')}>Reject</button></>}
                    {r.status === 'ACCEPTED' && <Link href={`/portal/book?spot=${r.requestNo}`}>Book now →</Link>}
                  </td>
                </tr>
              ))}
              {list.data && !list.data.length && <tr><td colSpan={12} className="muted">No requests yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </PortalShell>
  );
}
