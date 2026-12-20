'use client';

import { FormEvent, useEffect, useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

const CHANNELS: [string, string][] = [['EMAIL', 'Email'], ['SMS', 'SMS'], ['WHATSAPP', 'WhatsApp']];
const EVENTS: [string, string][] = [
  ['AWB_BOOKED', 'Booked'], ['PICKED_UP', 'Picked up'], ['IN_TRANSIT', 'In transit'], ['OUT_FOR_DELIVERY', 'Out for delivery'], ['DELIVERED', 'Delivered'],
  ['EXCEPTION', 'On hold / RTO'], ['INVOICE_RAISED', 'Invoice'], ['PAYMENT_RECEIVED', 'Payment'], ['TICKET_OPENED', 'Complaint registered'], ['TICKET_REPLY', 'Complaint reply'], ['TICKET_RESOLVED', 'Complaint resolved'],
];

/** Staff screen: where a customer's alerts go and which ones they don't want. */
export default function CustomerAlerts({ customer, onClose }: { customer: { id: string; code: string; name: string }; onClose: () => void }) {
  const s = useApi<any>(`/notifications/customers/${customer.id}`);
  const [f, setF] = useState<{ email: string; phone: string; off: string[] }>({ email: '', phone: '', off: [] });
  const [saved, setSaved] = useState(false);
  const act = useAction();
  const edit = can('customers:update');
  useEffect(() => { if (s.data) setF({ email: s.data.email, phone: s.data.phone, off: s.data.off }); }, [s.data]);
  const toggle = (k: string) => setF({ ...f, off: f.off.includes(k) ? f.off.filter((x) => x !== k) : [...f.off, k] });

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    if (await act.run(() => api(`/notifications/customers/${customer.id}`, { method: 'PUT', body: f }))) setSaved(true);
  }

  return (
    <form className="panel" onSubmit={save}>
      <div className="row" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Alerts · {customer.code} {customer.name}</h2>
        <div className="spacer" />
        <button type="button" onClick={onClose}>Close</button>
      </div>
      <ErrorBox error={act.error || s.error} />
      <div className="grid2">
        <label>Alert email (blank = {s.data?.defaultEmail || 'customer email'})<input value={f.email} disabled={!edit} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="ops@client.com, accounts@client.com" /></label>
        <label>Alert mobile (blank = {s.data?.defaultPhone || 'customer phone'})<input value={f.phone} disabled={!edit} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="98xxxxxxxx" /></label>
      </div>
      <div className="row" style={{ marginTop: 12, gap: 18 }}>
        <b>Channels:</b>
        {CHANNELS.map(([k, l]) => (
          <label key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, color: 'var(--text)' }}><input type="checkbox" disabled={!edit} checked={!f.off.includes(k)} onChange={() => toggle(k)} />{l}</label>
        ))}
      </div>
      <div className="row" style={{ marginTop: 8, gap: 14 }}>
        <b>Alerts:</b>
        {EVENTS.map(([k, l]) => (
          <label key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, color: 'var(--text)' }}><input type="checkbox" disabled={!edit} checked={!f.off.includes(k)} onChange={() => toggle(k)} />{l}</label>
        ))}
      </div>
      <p className="muted" style={{ fontSize: 12 }}>Unticked items are never sent for this customer, including messages to their consignees.</p>
      {edit && <div className="row"><div className="spacer" />{saved && <span className="muted">Saved.</span>}<button className="primary" disabled={act.busy}>Save</button></div>}
    </form>
  );
}
