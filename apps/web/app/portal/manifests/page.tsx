'use client';

import { FormEvent, useState } from 'react';
import ManifestDetail from '@/components/ManifestDetail';
import PortalShell from '@/components/PortalShell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, fmt } from '@/lib/api';

/** Customer portal: hand over many AWBs in one manifest; the hub ticks them off as they arrive. */
export default function PortalManifests() {
  const list = useApi<any[]>('/portal/manifests');
  const avail = useApi<any[]>('/portal/manifests/available');
  const [pick, setPick] = useState<string[]>([]);
  const [bags, setBags] = useState('0');
  const [vehicleNo, setVehicleNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [open, setOpen] = useState<any | null>(null);
  const act = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const r: any = await act.run(() => api('/portal/manifests', { body: { awbNos: pick, bags: Number(bags || 0), vehicleNo: vehicleNo || null, remarks: remarks || null } }));
    if (r) { setPick([]); setOpen(r); await Promise.all([list.reload(), avail.reload()]); }
  }
  async function view(id: string) {
    const r = await act.run(() => api(`/portal/manifests/${id}`));
    if (r) setOpen(r);
  }

  return (
    <PortalShell title="Handover manifests">
      <h1>Handover manifests</h1>
      <p className="muted" style={{ marginTop: -6 }}>Giving us many parcels at once? Tick the AWBs, make one manifest, and hand over the printout with the parcels. You can see here when each AWB reaches our hub.</p>
      <ErrorBox error={act.error || list.error} />
      {open && <ManifestDetail key={open.id} m={open} staff={false} onChange={(m) => { setOpen(m); list.reload(); avail.reload(); }} onClose={() => setOpen(null)} />}
      <form className="panel compact" onSubmit={create}>
        <h2>New manifest</h2>
        <table className="dense">
          <thead><tr><th><input type="checkbox" checked={!!avail.data?.length && pick.length === avail.data.length} onChange={(e) => setPick(e.target.checked ? (avail.data ?? []).map((s) => s.awbNo) : [])} /></th><th>AWB</th><th>Booked</th><th>Reference</th><th>Consignee</th><th>Dest.</th><th className="r">PCS</th><th className="r">Weight (kg)</th></tr></thead>
          <tbody>
            {avail.data?.length === 0 && <tr><td colSpan={8} className="muted">All your booked AWBs are already on a manifest or at our hub.</td></tr>}
            {avail.data?.map((s) => (
              <tr key={s.id} className={pick.includes(s.awbNo) ? 'sel' : ''}>
                <td><input type="checkbox" checked={pick.includes(s.awbNo)} onChange={(e) => setPick(e.target.checked ? [...pick, s.awbNo] : pick.filter((a) => a !== s.awbNo))} /></td>
                <td>{s.awbNo}</td><td>{fmt.date(s.bookingDate)}</td><td>{s.referenceNo}</td><td>{s.consignee?.name}</td><td>{s.destCountry}</td><td className="r">{s.pieces}</td><td className="r">{Number(s.actualWeight)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row" style={{ marginTop: 8 }}>
          <label>Bags<input type="number" min="0" value={bags} onChange={(e) => setBags(e.target.value)} style={{ width: 80 }} /></label>
          <label>Vehicle no.<input value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value.toUpperCase())} /></label>
          <label>Remarks<input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
          <div className="spacer" />
          <span className="muted">{pick.length} selected</span>
          <button className="primary" disabled={act.busy || !pick.length}>Create manifest</button>
        </div>
      </form>
      <div className="panel compact">
        <h2>My manifests</h2>
        <table className="dense">
          <thead><tr><th>Manifest no.</th><th>Date</th><th className="r">AWBs</th><th className="r">Parcels</th><th className="r">Weight</th><th className="r">Received</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {list.data?.length === 0 && <tr><td colSpan={8} className="muted">No manifests yet.</td></tr>}
            {list.data?.map((m) => (
              <tr key={m.id}><td>{m.manifestNo}</td><td>{fmt.date(m.manifestDate)}</td><td className="r">{m.awbs}</td><td className="r">{m.parcels}</td><td className="r">{m.weight}</td><td className="r">{m.received}/{m.awbs}</td><td><Badge value={m.status} /></td><td><button className="link" onClick={() => view(m.id)}>Open</button></td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </PortalShell>
  );
}
