'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile, upload } from '@/lib/api';

const KINDS: [string, string][] = [['INVOICE', 'Invoice'], ['PACKING_LIST', 'Packing list'], ['KYC', 'KYC copy'], ['PHOTO', 'Photo'], ['OTHER', 'Other']];
const kindLabel = (k: string) => KINDS.find(([v]) => v === k)?.[1] ?? k;
const size = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function Attachments({ s }: { s: any }) {
  const { data, setData } = useApi<{ rows: any[] }>(`/shipments/${s.id}/attachments`);
  const act = useAction();
  const [kind, setKind] = useState('INVOICE');
  const [shared, setShared] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [formKey, setFormKey] = useState(0);
  const edit = can('awb:update') && s.status !== 'CANCELLED';

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    const r = await act.run(() => upload(`/shipments/${s.id}/attachments`, file, { kind, visibleToCustomer: String(shared) }));
    if (r) {
      setData(r);
      setFile(null);
      setFormKey((k) => k + 1);
    }
  }

  return (
    <>
      <ErrorBox error={act.error} />
      {edit && (
        <form key={formKey} className="row tab-form" onSubmit={add}>
          <label>Type<select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label style={{ flex: 1 }}>File (PDF, JPG, PNG, up to 5 MB)<input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          <label className="check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Show to customer</label>
          <button disabled={act.busy || !file}>Upload</button>
        </form>
      )}
      {data && data.rows.length === 0 && <p className="muted">No documents on this AWB yet.</p>}
      {data && data.rows.length > 0 && (
        <table>
          <thead><tr><th>Type</th><th>File</th><th className="r">Size</th><th>Customer</th><th>Uploaded</th><th /></tr></thead>
          <tbody>
            {data.rows.map((a) => (
              <tr key={a.id}>
                <td>{kindLabel(a.kind)}</td>
                <td><a href="#" onClick={(e) => { e.preventDefault(); void act.run(() => openFile(`/shipments/${s.id}/attachments/${a.id}`)); }}>{a.name}</a></td>
                <td className="r">{size(a.size)}</td>
                <td>{a.visibleToCustomer ? 'Shown' : <span className="muted">Staff only</span>}</td>
                <td className="muted">{fmt.dateTime(a.createdAt)} · {a.uploadedBy ?? '–'}</td>
                <td className="r">{edit && <button className="link danger" disabled={act.busy} onClick={() => { if (window.confirm(`Remove ${a.name}?`)) void act.run(async () => setData(await api(`/shipments/${s.id}/attachments/${a.id}`, { method: 'DELETE' }))); }}>Remove</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function Comments({ s }: { s: any }) {
  const { data, setData } = useApi<{ rows: any[] }>(`/shipments/${s.id}/comments`);
  const act = useAction();
  const [text, setText] = useState('');
  const [shared, setShared] = useState(false);

  async function add(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api(`/shipments/${s.id}/comments`, { body: { text, internal: !shared } }));
    if (r) {
      setData(r as any);
      setText('');
      setShared(false);
    }
  }

  return (
    <>
      <ErrorBox error={act.error} />
      <form className="row tab-form" onSubmit={add}>
        <label style={{ flex: 1 }}>Comment<input value={text} onChange={(e) => setText(e.target.value)} required minLength={2} maxLength={1000} placeholder="e.g. Consignee asked for delivery after 2 PM" /></label>
        <label className="check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Show to customer</label>
        <button disabled={act.busy}>Add</button>
      </form>
      {data && data.rows.length === 0 && <p className="muted">No comments yet.</p>}
      <ul className="comments">
        {data?.rows.map((c) => (
          <li key={c.id} className={c.internal ? '' : 'shared'}>
            <div>{c.text}</div>
            <span className="muted">{c.by ?? 'Customer'} · {fmt.dateTime(c.createdAt)} · {c.internal ? 'internal' : 'shown to customer'}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Pod({ s, onSaved }: { s: any; onSaved: (x: any) => void }) {
  const act = useAction();
  const delivered = s.status === 'DELIVERED';
  const [file, setFile] = useState<File | null>(null);
  const [receiver, setReceiver] = useState('');
  const [at, setAt] = useState('');
  const [formKey, setFormKey] = useState(0);
  const allowed = can('drs:pod_upload') && s.status !== 'CANCELLED';

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    const r = await act.run(() => upload(`/shipments/${s.id}/pod`, file, {
      receiverName: receiver || undefined,
      deliveredAt: at ? new Date(at).toISOString() : undefined,
      markDelivered: delivered ? undefined : 'true',
    }));
    if (r) {
      onSaved(r);
      setFile(null);
      setFormKey((k) => k + 1);
    }
  }

  return (
    <>
      <ErrorBox error={act.error} />
      <div className="kv" style={{ marginBottom: 10 }}>
        <div>Status</div><div>{delivered ? <>Delivered {fmt.dateTime(s.deliveredAt)}{s.receiverName ? ` · received by ${s.receiverName}` : ''}</> : s.status.replace(/_/g, ' ').toLowerCase()}</div>
        <div>POD</div><div>{s.podPath ? <a href="#" onClick={(e) => { e.preventDefault(); void act.run(() => openFile(`/shipments/${s.id}/pod`)); }}>View POD</a> : <span className="muted">Not uploaded</span>}</div>
      </div>
      {allowed && (
        <form key={formKey} className="row tab-form" onSubmit={save}>
          <label style={{ flex: 1 }}>{s.podPath ? 'Replace POD' : 'POD file'} (PDF, JPG, PNG)<input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          {!delivered && <label>Received by<input value={receiver} onChange={(e) => setReceiver(e.target.value)} style={{ width: 150 }} /></label>}
          {!delivered && <label>Delivered at<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>}
          <button className={delivered ? '' : 'primary'} disabled={act.busy || !file}>{delivered ? 'Upload' : 'Mark delivered + upload'}</button>
        </form>
      )}
    </>
  );
}

function Clone({ s }: { s: any }) {
  const router = useRouter();
  const act = useAction();
  const [reason, setReason] = useState('');
  const [copyBoxes, setCopyBoxes] = useState(true);
  const [askLimit, setAskLimit] = useState<string | null>(null);

  async function go(confirmOverLimit?: boolean) {
    setAskLimit(null);
    try {
      const r: any = await api(`/shipments/${s.id}/clone`, { body: { reason, copyBoxes, confirmOverLimit } });
      router.push(`/shipments/${r.id}`);
    } catch (e: any) {
      if (e?.status === 409 && (e?.details as any)?.code === 'CONFIRM_OVER_LIMIT') setAskLimit(e.message);
      else await act.run(() => Promise.reject(e));
    }
  }

  return (
    <>
      <ErrorBox error={act.error} />
      <p className="muted" style={{ marginTop: 0 }}>
        Makes a new AWB for the same customer with the same service, shipper, consignee, items and export details. Forwarding / MAWB / e-way bill / invoice numbers are not copied and the price is worked out again.
      </p>
      <form className="row tab-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <label style={{ flex: 1 }}>Reason for cloning<input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={200} placeholder="e.g. Second carton for the same consignee" /></label>
        <label className="check"><input type="checkbox" checked={copyBoxes} onChange={(e) => setCopyBoxes(e.target.checked)} /> Copy boxes and weight</label>
        <button className="primary" disabled={act.busy || reason.trim().length < 3}>Clone AWB</button>
      </form>
      {askLimit && (
        <div className="hold-banner">
          {askLimit} <button className="primary" onClick={() => void go(true)}>Book anyway</button> <button onClick={() => setAskLimit(null)}>Cancel</button>
        </div>
      )}
      {s.clonedFromId && <p className="muted">This AWB is itself a clone{s.cloneReason ? `: ${s.cloneReason}` : ''}.</p>}
    </>
  );
}

type Tab = 'docs' | 'comments' | 'pod' | 'clone';

/** ITD edit-page tabs: documents, comments, POD and clone. */
export default function AwbTabs({ s, onSaved }: { s: any; onSaved: (x: any) => void }) {
  const [tab, setTab] = useState<Tab>('docs');
  const tabs: [Tab, string, boolean][] = [
    ['docs', 'Documents', true],
    ['comments', 'Comments', true],
    ['pod', 'POD', true],
    ['clone', 'Clone', can('awb:create')],
  ];
  return (
    <div className="panel">
      <div className="tabs-inline">
        {tabs.filter(([, , show]) => show).map(([k, l]) => (
          <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'docs' && <Attachments s={s} />}
      {tab === 'comments' && <Comments s={s} />}
      {tab === 'pod' && <Pod s={s} onSaved={onSaved} />}
      {tab === 'clone' && <Clone s={s} />}
    </div>
  );
}
