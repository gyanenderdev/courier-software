'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function Users() {
  const users = useApi<any[]>('/users');
  const roles = useApi<any[]>('/roles');
  const hubs = useApi<any[]>('/hubs');
  const [f, setF] = useState({ name: '', email: '', password: '', roleId: '', hubIds: [] as string[], validTill: '' });
  const act = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api('/users', { body: { ...f, validTill: f.validTill || null } }));
    if (r) {
      setF({ name: '', email: '', password: '', roleId: '', hubIds: [], validTill: '' });
      await users.reload();
    }
  }

  return (
    <Shell title="Users & roles">
      <h1>Users & roles</h1>
      <ErrorBox error={act.error || users.error} />
      {can('users:create') && (
        <form className="panel" onSubmit={create}>
          <h2>Add user</h2>
          <div className="grid4">
            <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
            <label>Email<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
            <label>Temporary password (10+ chars)<input type="password" autoComplete="new-password" minLength={10} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></label>
            <label>Role<select value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })} required><option value="">Select…</option>{roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
            <label>Hubs (none = all)<select multiple value={f.hubIds} onChange={(e) => setF({ ...f, hubIds: Array.from(e.target.selectedOptions).map((o) => o.value) })}>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
            <label>Login valid till<input type="date" value={f.validTill} onChange={(e) => setF({ ...f, validTill: e.target.value })} /></label>
          </div>
          <button className="primary" style={{ marginTop: 10 }} disabled={act.busy}>Add user</button>
        </form>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Hubs</th><th>Valid till</th><th>Last login</th><th>Active</th><th></th></tr></thead>
          <tbody>
            {users.data?.map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td><td>{u.email}</td><td>{u.role.name}</td>
                <td>{u.hubs.map((h: any) => hubs.data?.find((x) => x.id === h.hubId)?.code).join(', ') || 'All'}</td>
                <td>{fmt.date(u.validTill)}</td><td>{fmt.dateTime(u.lastLoginAt)}</td><td>{u.active ? 'Yes' : 'No'}</td>
                <td>{can('users:update') && <button className="link" onClick={() => act.run(async () => { await api(`/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } }); await users.reload(); })}>{u.active ? 'Disable' : 'Enable'}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <h2>Roles</h2>
        <table>
          <thead><tr><th>Role</th><th className="r">Users</th><th>Permissions</th></tr></thead>
          <tbody>{roles.data?.map((r) => <tr key={r.id}><td>{r.name}</td><td className="r">{r._count.users}</td><td style={{ fontSize: 12 }}>{r.permissions.join(', ')}</td></tr>)}</tbody>
        </table>
      </div>
    </Shell>
  );
}
