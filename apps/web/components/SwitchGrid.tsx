'use client';

import { useEffect, useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';

type Sw = { group: string; key: string; label: string };

/**
 * ITD on/off switches of a customer / service / vendor, grouped like the ITD form.
 * `save` gets the whole switches object; the parent decides where it goes.
 */
export default function SwitchGrid({ kind, value, canEdit, save }: { kind: 'customer' | 'service' | 'vendor'; value: Record<string, boolean> | null | undefined; canEdit: boolean; save: (v: Record<string, boolean>) => Promise<unknown> }) {
  const cat = useApi<Record<string, Sw[]>>('/party-settings/switches');
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState('');
  const [saved, setSaved] = useState(false);
  const act = useAction();
  useEffect(() => { setOn(value ?? {}); setSaved(false); }, [value]);
  const list = (cat.data?.[kind] ?? []).filter((s) => !q || s.label.toLowerCase().includes(q.toLowerCase()));
  const groups = [...new Set(list.map((s) => s.group))];
  const count = Object.values(on).filter(Boolean).length;
  return (
    <div className="sw">
      <div className="row" style={{ marginBottom: 6 }}>
        <input placeholder="Find a setting" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
        <span className="muted">{count} on</span>
        <div className="spacer" />
        {saved && <span className="ok">Saved</span>}
        {canEdit && <button className="primary" disabled={act.busy} onClick={async () => { const r = await act.run(() => save(on)); if (r !== undefined) setSaved(true); }}>Save</button>}
      </div>
      <ErrorBox error={act.error || cat.error} />
      {groups.map((g) => (
        <fieldset key={g} disabled={!canEdit}>
          <legend>{g} <span className="muted">({list.filter((s) => s.group === g && on[s.key]).length}/{list.filter((s) => s.group === g).length})</span></legend>
          <div className="sw-grid">
            {list.filter((s) => s.group === g).map((s) => (
              <label key={s.key} className="sf-check" title={s.key}>
                <input type="checkbox" checked={!!on[s.key]} onChange={(e) => { setOn({ ...on, [s.key]: e.target.checked }); setSaved(false); }} />{s.label}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
