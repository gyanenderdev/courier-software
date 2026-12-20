'use client';

import { FormEvent, useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

/** Staff screen: who from this customer can sign in to the customer portal. */
export default function PortalLogins({ customer, onClose }: { customer: { id: string; code: string; name: string }; onClose: () => void }) {
  const list = useApi<any[]>(`/customers/${customer.id}/portal-users`);
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '' });
  const act = useAction();
  const edit = can('customers:update');

  async function add(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api(`/customers/${customer.id}/portal-users`, { body: { ...f, phone: f.phone || undefined } }));
    if (r) { setF({ name: '', email: '', phone: '', password: '' }); await list.reload(); }
  }
  const patch = async (id: string, body: Record<string, unknown>) => {
    if (await act.run(() => api(`/customers/${customer.id}/portal-users/${id}`, { method: 'PATCH', body }))) await list.reload();
  };
  const reset = (id: string) => {
    const password = window.prompt('New password for this login (at least 10 characters)');
    if (password) void patch(id, { password });
  };

  return (
    <div className="panel">
      <div className="row" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Portal logins · {customer.code} {customer.name}</h2>
        <div className="spacer" />
        <button onClick={onClose}>Close</button>
      </div>
      <ErrorBox error={act.error || list.error} />
      <table>
        <thead><tr><th>Name</th><th>Email (login)</th><th>Phone</th><th>Last login</th><th>Active</th><th></th></tr></thead>
        <tbody>
          {list.data?.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td><td>{u.email}</td><td>{u.phone}</td><td>{u.lastLoginAt ? fmt.dateTime(u.lastLoginAt) : 'Never'}</td><td>{u.active ? 'Yes' : 'No'}</td>
              <td>{edit && <div className="row"><button className="link" onClick={() => patch(u.id, { active: !u.active })}>{u.active ? 'Disable' : 'Enable'}</button><button className="link" onClick={() => reset(u.id)}>Reset password</button></div>}</td>
            </tr>
          ))}
          {list.data && !list.data.length && <tr><td colSpan={6} className="muted">No portal login yet.</td></tr>}
        </tbody>
      </table>
      {edit && (
        <form className="row" onSubmit={add} style={{ marginTop: 12 }}>
          <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
          <label>Email<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
          <label>Phone<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
          <label>Password<input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={10} autoComplete="new-password" /></label>
          <button className="primary" disabled={act.busy}>Add login</button>
        </form>
      )}
    </div>
  );
}
