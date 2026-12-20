'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';
import { CHANNEL_LABEL, RECIPIENT_LABEL } from '@/lib/alerts';

function Editor({ t, vars, onSaved, onClose }: { t: any; vars: string[]; onSaved: (t: any) => void; onClose: () => void }) {
  const [f, setF] = useState({ subject: t.subject ?? '', body: t.body, providerTemplateId: t.providerTemplateId ?? '' });
  const [to, setTo] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const act = useAction();
  const insert = (v: string) => setF({ ...f, body: `${f.body}{{${v}}}` });
  async function save() {
    const r = await act.run(() => api(`/notifications/templates/${t.id}`, { method: 'PATCH', body: { body: f.body, providerTemplateId: f.providerTemplateId, ...(t.channel === 'EMAIL' ? { subject: f.subject } : {}) } }));
    if (r) onSaved(r);
  }
  async function test() {
    setSent(null);
    const r = await act.run(() => api(`/notifications/templates/${t.id}/test`, { body: { to } }));
    if (r) setSent(r.testMode ? 'Recorded in test mode (not actually sent).' : 'Sent.');
  }
  return (
    <div className="panel" style={{ background: '#f8fbfd', margin: '6px 0 10px' }}>
      <ErrorBox error={act.error} />
      {t.channel === 'EMAIL' && <label>Subject<input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></label>}
      <label style={{ marginTop: 8 }}>Message<textarea rows={t.channel === 'EMAIL' ? 7 : 3} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
      <div className="muted" style={{ fontSize: 12, margin: '6px 0' }}>
        Insert: {vars.map((v) => <button key={v} type="button" className="chip" onClick={() => insert(v)}>{`{{${v}}}`}</button>)}
        {t.channel !== 'EMAIL' && <span> · {f.body.length} characters</span>}
      </div>
      {t.channel !== 'EMAIL' && (
        <label>{t.channel === 'SMS' ? 'MSG91 / DLT template id' : 'Approved WhatsApp template name'}
          <input value={f.providerTemplateId} onChange={(e) => setF({ ...f, providerTemplateId: e.target.value })} placeholder="Required before real sending" />
          <span className="muted" style={{ fontSize: 12 }}>The approved template must have the same variables in the same order as this message.</span>
        </label>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        <input placeholder={t.channel === 'EMAIL' ? 'Send a test to email' : 'Send a test to mobile'} value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 220 }} />
        <button type="button" disabled={act.busy || !to} onClick={test}>Send test</button>
        {sent && <span className="muted">{sent}</span>}
        <div className="spacer" />
        <button type="button" onClick={onClose}>Close</button>
        <button className="primary" disabled={act.busy} onClick={save}>Save</button>
      </div>
    </div>
  );
}

export default function AlertTemplates() {
  const { data, error, setData } = useApi<any>('/notifications/templates');
  const status = useApi<any>('/notifications/status');
  const [open, setOpen] = useState<string | null>(null);
  const act = useAction();
  const edit = can('notifications:update');
  const replace = (t: any) => setData({ ...data, templates: data.templates.map((x: any) => (x.id === t.id ? t : x)) });
  const chOn = (c: string) => status.data?.channels.find((x: any) => x.channel === c)?.on;

  return (
    <Shell title="Alert templates">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Message templates</h1>
        <div className="spacer" />
        <Link href="/alerts" className="btn">Alert log</Link>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>Switch on the alerts you want. SMS needs a DLT-approved template and WhatsApp an approved template before real sending; email works as soon as the mail server is set up.</p>
      <ErrorBox error={error || act.error} />
      {data && Object.entries(data.events).map(([event, e]: [string, any]) => (
        <div key={event} className="panel">
          <h2>{e.label}</h2>
          <table>
            <tbody>
              {data.templates.filter((t: any) => t.event === event).map((t: any) => (
                <Fragment key={t.id}>
                  <tr key={t.id}>
                    <td style={{ width: 150 }}>
                      <label style={{ flexDirection: 'row', alignItems: 'center', gap: 8, color: 'var(--text)' }}>
                        <input type="checkbox" checked={t.active} disabled={!edit || act.busy} onChange={(ev) => act.run(async () => replace(await api(`/notifications/templates/${t.id}`, { method: 'PATCH', body: { active: ev.target.checked } })))} />
                        <b>{CHANNEL_LABEL[t.channel]}</b>
                      </label>
                      {!chOn(t.channel) && <span className="muted" style={{ fontSize: 11 }}>channel off on server</span>}
                    </td>
                    <td style={{ width: 110 }}>to {RECIPIENT_LABEL[t.recipient]}</td>
                    <td className="muted" style={{ whiteSpace: 'pre-wrap' }}>{t.subject ? <b style={{ color: 'var(--text)' }}>{t.subject}<br /></b> : null}{t.body.length > 180 ? t.body.slice(0, 180) + '…' : t.body}</td>
                    <td style={{ width: 70 }}>{edit && <button className="link" onClick={() => setOpen(open === t.id ? null : t.id)}>{open === t.id ? 'Close' : 'Edit'}</button>}</td>
                  </tr>
                  {open === t.id && <tr key={t.id + '-e'}><td colSpan={4}><Editor t={t} vars={e.vars} onSaved={(x) => { replace(x); setOpen(null); }} onClose={() => setOpen(null)} /></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </Shell>
  );
}
