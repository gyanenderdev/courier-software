'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';
import { label, localInput, MODES } from '@/lib/crm';

const NEXT_STAGES = ['CONTACTED', 'QUOTED', 'NEGOTIATION'];

export default function InquiryPage() {
  const { id } = useParams<{ id: string }>();
  const { data: i, error, setData, reload } = useApi<any>(`/inquiries/${id}`);
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const [note, setNote] = useState<string | null>(null);
  const [fu, setFu] = useState({ dueAt: localInput(new Date(Date.now() + 86_400_000)), mode: 'CALL', purpose: '' });
  const [done, setDone] = useState<{ id: string; outcome: string; next: boolean; dueAt: string; mode: string; purpose: string } | null>(null);
  const [conv, setConv] = useState<{ code: string; billingCompanyId: string; creditLimit: string; gstin: string; address: string } | null>(null);
  const act = useAction();
  if (!i) return <Shell><ErrorBox error={error} /></Shell>;
  const closed = i.status === 'WON' || i.status === 'LOST';
  const patch = (body: Record<string, unknown>) => act.run(async () => setData(await api(`/inquiries/${i.id}`, { method: 'PATCH', body })));

  async function plan(e: FormEvent) {
    e.preventDefault();
    if (await act.run(() => api('/follow-ups', { body: { inquiryId: i.id, ...fu, dueAt: new Date(fu.dueAt).toISOString() } }))) { setFu({ ...fu, purpose: '' }); void reload(); }
  }
  async function markDone(e: FormEvent) {
    e.preventDefault();
    if (!done) return;
    const body = { outcome: done.outcome, next: done.next ? { dueAt: new Date(done.dueAt).toISOString(), mode: done.mode, purpose: done.purpose } : undefined };
    if (await act.run(() => api(`/follow-ups/${done.id}/done`, { body }))) { setDone(null); void reload(); }
  }
  async function convert(e: FormEvent) {
    e.preventDefault();
    if (!conv) return;
    const body = { code: conv.code, creditLimit: Number(conv.creditLimit || 0), billingCompanyId: conv.billingCompanyId || undefined, gstin: conv.gstin || undefined, address: conv.address || undefined };
    const r = await act.run(() => api(`/inquiries/${i.id}/convert`, { body }));
    if (r) { setData(r.inquiry); setConv(null); }
  }

  return (
    <Shell title={i.inquiryNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>{i.companyName}</h1>
        <Badge value={i.status} />
        <span className="muted">{i.inquiryNo} · {label(i.source)} · {fmt.date(i.createdAt)}</span>
        <div className="spacer" />
        {!closed && can('customers:create') && <button className="primary" onClick={() => setConv({ code: '', billingCompanyId: '', creditLimit: '0', gstin: '', address: '' })}>Won · convert to customer</button>}
        {i.customer && <Link className="button" href={`/accounts/ledger/${i.customer.id}`}>Customer {i.customer.code}</Link>}
      </div>
      <ErrorBox error={act.error} />
      {conv && (
        <form className="panel" onSubmit={convert}>
          <h2>Create customer from this inquiry</h2>
          <div className="row">
            <label>Customer code<input value={conv.code} onChange={(e) => setConv({ ...conv, code: e.target.value.toUpperCase() })} required /></label>
            <label>Billing company<select value={conv.billingCompanyId} onChange={(e) => setConv({ ...conv, billingCompanyId: e.target.value })}><option value="">— default —</option>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>Credit limit ₹<input type="number" min="0" value={conv.creditLimit} onChange={(e) => setConv({ ...conv, creditLimit: e.target.value })} /></label>
            <label>GSTIN<input value={conv.gstin} onChange={(e) => setConv({ ...conv, gstin: e.target.value.toUpperCase() })} /></label>
            <label style={{ flex: 1 }}>Address<input value={conv.address} onChange={(e) => setConv({ ...conv, address: e.target.value })} /></label>
            <button className="primary" disabled={act.busy}>Create customer</button><button type="button" onClick={() => setConv(null)}>Cancel</button>
          </div>
          <p className="muted">Name, contact, phone, email, city and state come from the inquiry. Add a rate contract for the new customer before the first booking.</p>
        </form>
      )}
      <div className="grid2">
        <div className="panel kv">
          <div>Contact</div><div>{i.contactName} · {i.phone}{i.email ? ` · ${i.email}` : ''}</div>
          <div>Location</div><div>{[i.city, i.state].filter(Boolean).join(', ') || '–'}</div>
          <div>Destinations</div><div>{i.destinations.join(', ') || '–'}</div>
          <div>Volume</div><div>{i.monthlyShipments ?? '–'} shipments / month{i.expectedRevenue ? ` · ₹ ${fmt.money(i.expectedRevenue)} / month` : ''}</div>
          <div>Sales person</div><div>{i.assignedTo?.name ?? '–'}</div>
          {i.requirement && <><div>Requirement</div><div style={{ whiteSpace: 'pre-wrap' }}>{i.requirement}</div></>}
          {i.lostReason && <><div>Lost because</div><div>{i.lostReason}</div></>}
        </div>
        <div className="panel">
          <h2>Stage</h2>
          {closed ? <p>{i.status === 'WON' ? `Converted on ${fmt.date(i.convertedAt)}.` : 'Marked lost.'}</p> : can('crm:update') && (
            <>
              <div className="row">
                {NEXT_STAGES.filter((s) => s !== i.status).map((s) => <button key={s} disabled={act.busy} onClick={() => patch({ status: s, ...(note !== null ? { quotedNote: note } : {}) })}>{label(s)}</button>)}
                <button className="danger" disabled={act.busy} onClick={() => { const r = window.prompt('Why was it lost? (rate, service, no response…)'); if (r) void patch({ status: 'LOST', lostReason: r }); }}>Lost</button>
              </div>
              <label style={{ marginTop: 10 }}>Quote / notes<textarea rows={3} value={note ?? i.quotedNote ?? ''} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== null && note !== (i.quotedNote ?? '') && patch({ quotedNote: note })} /></label>
            </>
          )}
        </div>
      </div>
      <div className="panel">
        <h2>Follow-ups</h2>
        <table>
          <thead><tr><th>When</th><th>Mode</th><th>Purpose</th><th>Outcome</th><th>By</th><th /></tr></thead>
          <tbody>
            {i.followUps.map((f: any) => (
              <tr key={f.id}>
                <td className={!f.doneAt && new Date(f.dueAt) < new Date() ? 'overdue' : ''}>{fmt.dateTime(f.dueAt)}</td><td>{f.mode}</td><td>{f.purpose}</td>
                <td>{f.outcome ?? ''}</td><td>{f.assignedTo.name}</td>
                <td>{f.doneAt ? <Badge value="DONE" /> : <button className="link" onClick={() => setDone({ id: f.id, outcome: '', next: true, dueAt: localInput(new Date(Date.now() + 2 * 86_400_000)), mode: 'CALL', purpose: '' })}>Mark done</button>}</td>
              </tr>
            ))}
            {!i.followUps.length && <tr><td colSpan={6} className="muted">No follow-ups yet.</td></tr>}
          </tbody>
        </table>
        {done && (
          <form className="panel" style={{ marginTop: 10, background: '#f6f9fc' }} onSubmit={markDone}>
            <label>What happened?<input value={done.outcome} onChange={(e) => setDone({ ...done, outcome: e.target.value })} required minLength={2} /></label>
            <div className="row" style={{ marginTop: 8 }}>
              <label style={{ flexDirection: 'row', alignItems: 'center' }}><input type="checkbox" checked={done.next} onChange={(e) => setDone({ ...done, next: e.target.checked })} /> Plan the next one</label>
              {done.next && <>
                <label>When<input type="datetime-local" value={done.dueAt} onChange={(e) => setDone({ ...done, dueAt: e.target.value })} /></label>
                <label>Mode<select value={done.mode} onChange={(e) => setDone({ ...done, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></label>
                <label style={{ flex: 1 }}>Purpose<input value={done.purpose} onChange={(e) => setDone({ ...done, purpose: e.target.value })} required /></label>
              </>}
              <button className="primary" disabled={act.busy}>Save</button><button type="button" onClick={() => setDone(null)}>Cancel</button>
            </div>
          </form>
        )}
        {!closed && can('crm:create') && !done && (
          <form className="row" style={{ marginTop: 10 }} onSubmit={plan}>
            <label>When<input type="datetime-local" value={fu.dueAt} onChange={(e) => setFu({ ...fu, dueAt: e.target.value })} required /></label>
            <label>Mode<select value={fu.mode} onChange={(e) => setFu({ ...fu, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></label>
            <label style={{ flex: 1 }}>Purpose<input value={fu.purpose} onChange={(e) => setFu({ ...fu, purpose: e.target.value })} required minLength={2} placeholder="e.g. share rate card" /></label>
            <button disabled={act.busy}>Plan follow-up</button>
          </form>
        )}
      </div>
    </Shell>
  );
}
