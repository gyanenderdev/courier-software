'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, session } from '@/lib/api';
import { PRIORITIES } from '@/lib/crm';

const blank = () => ({ title: '', description: '', priority: 'MEDIUM', dueAt: '', assignedToId: '' });

export default function Tasks() {
  const [view, setView] = useState<'mine' | 'given' | 'all'>('mine');
  const qs = view === 'mine' ? 'mine=true' : view === 'given' ? 'createdByMe=true' : '';
  const [showDone, setShowDone] = useState(false);
  const list = useApi<any[]>(`/tasks?${qs}${showDone ? '' : '&status=TODO,IN_PROGRESS'}`);
  const staff = useApi<any[]>('/staff');
  const [f, setF] = useState(blank());
  const act = useAction();
  const me = session.user()?.id;

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = { ...f, dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : undefined, assignedToId: f.assignedToId || undefined, description: f.description || undefined };
    if (await act.run(() => api('/tasks', { body }))) { setF(blank()); void list.reload(); }
  }
  const setStatus = async (id: string, status: string) => { await act.run(() => api(`/tasks/${id}`, { method: 'PATCH', body: { status } })); void list.reload(); };

  return (
    <Shell title="Tasks">
      <h1>Tasks</h1>
      {can('crm:create') && (
        <form className="panel row" onSubmit={save}>
          <label style={{ flex: 2, minWidth: 240 }}>Task<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={2} placeholder="e.g. Collect cheque from Kapoor Textiles" /></label>
          <label>For<select value={f.assignedToId} onChange={(e) => setF({ ...f, assignedToId: e.target.value })}><option value="">Me</option>{staff.data?.filter((u) => u.id !== me).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
          <label>Due<input type="datetime-local" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></label>
          <label>Priority<select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select></label>
          <button className="primary" disabled={act.busy}>Add task</button>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 10, alignItems: 'center' }}>
          <button className={view === 'mine' ? 'primary' : ''} onClick={() => setView('mine')}>My tasks</button>
          <button className={view === 'given' ? 'primary' : ''} onClick={() => setView('given')}>Given by me</button>
          {can('crm:update') && <button className={view === 'all' ? 'primary' : ''} onClick={() => setView('all')}>Everyone</button>}
          <div className="spacer" />
          <label style={{ flexDirection: 'row', alignItems: 'center' }}><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done</label>
        </div>
        <ErrorBox error={list.error ?? act.error} />
        <table>
          <thead><tr><th>Task</th><th>For</th><th>Due</th><th>Priority</th><th>Status</th><th /></tr></thead>
          <tbody>
            {list.data?.map((t) => (
              <tr key={t.id}>
                <td>{t.title}{t.description && <div className="muted">{t.description}</div>}</td><td>{t.assignedTo.name}</td>
                <td className={t.overdue ? 'overdue' : ''}>{t.dueAt ? fmt.dateTime(t.dueAt) : '–'}</td><td><Badge value={t.priority} /></td><td><Badge value={t.status} /></td>
                <td>
                  {t.status === 'TODO' && <button className="link" onClick={() => setStatus(t.id, 'IN_PROGRESS')}>Start</button>}{' '}
                  {(t.status === 'TODO' || t.status === 'IN_PROGRESS') && <button className="link" onClick={() => setStatus(t.id, 'DONE')}>Done</button>}
                </td>
              </tr>
            ))}
            {!list.data?.length && <tr><td colSpan={6} className="muted">No tasks.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
