'use client';

import { FormEvent, useEffect, useState } from 'react';
import { ErrorBox, useAction } from '@/components/ui';
import { api } from '@/lib/api';

/** One input of a settings form. `options` makes a select; `multi` a list of checkboxes. */
export type Field = {
  k: string;
  label: string;
  type?: 'text' | 'number' | 'bool' | 'time' | 'textarea' | 'email';
  options?: { value: string; label: string }[];
  multi?: boolean;
  hint?: string;
  wide?: boolean;
};
export type Group = { title: string; fields: Field[] };

/** Loads nothing itself: give it the current values and the PUT path; it saves and shows "Saved". */
export default function SettingsForm({ groups, value, path, canEdit, onSaved, method = 'PUT' }: { groups: Group[]; value: Record<string, any> | null; path: string; canEdit: boolean; onSaved?: (v: any) => void; method?: 'PUT' | 'PATCH' }) {
  const [f, setF] = useState<Record<string, any>>({});
  const [saved, setSaved] = useState(false);
  const act = useAction();
  useEffect(() => { setF(value ?? {}); setSaved(false); }, [value]);

  const fields = groups.flatMap((g) => g.fields);
  async function save(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, any> = {};
    for (const x of fields) {
      const v = f[x.k];
      if (x.type === 'bool') body[x.k] = !!v;
      else if (x.multi) body[x.k] = Array.isArray(v) ? v : [];
      else if (x.type === 'number') body[x.k] = v === '' || v === null || v === undefined ? null : Number(v);
      else body[x.k] = v === undefined ? null : v;
    }
    const r = await act.run(() => api(path, { method, body }));
    if (r !== undefined) { setSaved(true); onSaved?.(r); }
  }
  const set = (k: string, v: any) => { setF({ ...f, [k]: v }); setSaved(false); };

  return (
    <form onSubmit={save} className="sf">
      {groups.map((g) => (
        <fieldset key={g.title} disabled={!canEdit}>
          <legend>{g.title}</legend>
          <div className="form-grid">
            {g.fields.map((x) => {
              const v = f[x.k];
              if (x.type === 'bool') return <label key={x.k} className="sf-check"><input type="checkbox" checked={!!v} onChange={(e) => set(x.k, e.target.checked)} />{x.label}</label>;
              if (x.multi) {
                const arr: string[] = Array.isArray(v) ? v : [];
                return (
                  <div key={x.k} className="sf-multi">
                    <span>{x.label}{x.hint && <small className="muted"> · {x.hint}</small>}</span>
                    <div>{x.options?.map((o) => <label key={o.value} className="sf-check"><input type="checkbox" checked={arr.includes(o.value)} onChange={(e) => set(x.k, e.target.checked ? [...arr, o.value] : arr.filter((a) => a !== o.value))} />{o.label}</label>)}</div>
                  </div>
                );
              }
              const common = { value: v ?? '', onChange: (e: any) => set(x.k, e.target.value) };
              return (
                <label key={x.k} className={x.wide || x.type === 'textarea' ? 'sf-wide' : ''}>{x.label}
                  {x.options ? <select {...common}><option value="">–</option>{x.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                    : x.type === 'textarea' ? <textarea rows={2} {...common} />
                    : <input type={x.type === 'number' ? 'number' : x.type === 'time' ? 'time' : 'text'} step={x.type === 'number' ? 'any' : undefined} {...common} />}
                  {x.hint && <small className="muted">{x.hint}</small>}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      <ErrorBox error={act.error} />
      {canEdit && <div className="row"><div className="spacer" />{saved && <span className="ok">Saved</span>}<button className="primary" disabled={act.busy}>Save</button></div>}
    </form>
  );
}
