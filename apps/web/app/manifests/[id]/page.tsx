'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile, upload } from '@/lib/api';
import ManifestDetails, { ManifestCharges } from '@/components/ManifestDetails';

export default function ManifestPage() {
  const { id } = useParams<{ id: string }>();
  const { data: m, error, setData } = useApi<any>(`/manifests/${id}`);
  const closedBags = useApi<any[]>(m ? `/bags?status=CLOSED&hubId=${m.hubId}` : null);
  const [bagNo, setBagNo] = useState('');
  const act = useAction();

  if (!m) return <Shell><ErrorBox error={error} /></Shell>;
  const open = m.status === 'OPEN' && can('manifest:update');
  const awbs = m.bags.reduce((n: number, b: any) => n + b.shipments.length, 0);
  const weight = m.bags.reduce((n: number, b: any) => n + b.shipments.reduce((x: number, s: any) => x + Number(s.actualWeight), 0), 0);
  const call = (path: string, body: unknown = {}) => act.run(async () => setData(await api(`/manifests/${m.id}${path}`, { body })));

  async function addBag(e: FormEvent) {
    e.preventDefault();
    await call('/bags', { bagNo: bagNo.trim() });
    setBagNo('');
    await closedBags.reload();
  }

  return (
    <Shell title={m.manifestNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Manifest {m.manifestNo}</h1>
        <Badge value={m.status} />
        <div className="spacer" />
        {can('manifest:export') && <button onClick={() => act.run(() => openFile(`/manifests/${m.id}/export.csv`, `${m.manifestNo}.csv`))}>Export CSV</button>}
        {open && <button className="primary" disabled={act.busy} onClick={() => call('/close')}>Close manifest</button>}
        {m.status === 'CLOSED' && can('manifest:update') && <button className="primary" disabled={act.busy} onClick={() => call('/dispatch')}>Dispatch</button>}
        {m.status === 'CLOSED' && can('manifest:unlock') && <button disabled={act.busy} onClick={() => call('/reopen')}>Reopen</button>}
      </div>
      <ErrorBox error={act.error} />
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <span><b>{m.hub.code}</b> → {m.destHub?.code ?? m.destination ?? '–'} · {m.vendor.name}{m.lineHaulVendor && ` · line haul ${m.lineHaulVendor.code}`}</span>
          <div className="spacer" />
          <span className="muted">{m.bags.length} bags · {awbs} AWBs · {weight.toFixed(2)} kg{m.vendorWeight != null && ` · vendor ${Number(m.vendorWeight)} kg`}</span>
        </div>
        <ManifestDetails m={m} onSaved={setData} />
        <div className="row" style={{ marginTop: 10 }}>
          {(['cd', 'mawb'] as const).map((k) => (
            <span key={k} className="row" style={{ gap: 6 }}>
              <b>{k === 'cd' ? 'CD image' : 'MAWB image'}</b>
              {(k === 'cd' ? m.hasCdImage : m.hasMawbImage) ? <button className="link" onClick={() => act.run(() => openFile(`/manifests/${m.id}/images/${k}`))}>View</button> : <span className="muted">none</span>}
              {can('manifest:update') && (
                <label className="link" style={{ cursor: 'pointer' }}>Upload
                  <input type="file" accept=".jpg,.jpeg,.png,.pdf" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) void act.run(async () => setData(await upload(`/manifests/${m.id}/images/${k}`, file))); }} />
                </label>
              )}
            </span>
          ))}
        </div>
      </div>
      <ManifestCharges m={m} onSaved={setData} />
      {open && (
        <form className="panel row" onSubmit={addBag}>
          <label>Add closed bag<input value={bagNo} onChange={(e) => setBagNo(e.target.value.toUpperCase())} list="closed-bags" required /></label>
          <datalist id="closed-bags">{closedBags.data?.filter((b) => !b.manifestId).map((b) => <option key={b.id} value={b.bagNo}>{b.destination}</option>)}</datalist>
          <button className="primary" disabled={act.busy}>Add bag</button>
        </form>
      )}
      {m.bags.map((b: any) => (
        <div className="panel" key={b.id}>
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}><Link href={`/bags/${b.id}`}>{b.bagNo}</Link> <span className="muted">→ {b.destination ?? '–'} · {b.shipments.length} AWBs</span></h2>
            <div className="spacer" />
            {open && <button className="link" onClick={() => call('/bags/remove', { bagNo: b.bagNo })}>Remove bag</button>}
          </div>
          <table>
            <thead><tr><th>AWB</th><th>Forwarding</th><th>Consignee</th><th>Dest.</th><th className="r">Pcs</th><th className="r">Wt</th><th>Contents</th></tr></thead>
            <tbody>
              {b.shipments.map((s: any) => (
                <tr key={s.id}><td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td><td>{s.forwardingNo}</td><td>{s.consignee?.name}</td><td>{s.destCity} {s.destCountry}</td><td className="r">{s.pieces}</td><td className="r">{Number(s.actualWeight)}</td><td>{s.contents}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </Shell>
  );
}
