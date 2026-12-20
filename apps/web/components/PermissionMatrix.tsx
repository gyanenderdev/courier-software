'use client';

export type Catalog = { modules: string[]; actions: string[]; special: Record<string, string> };

const has = (granted: string[], key: string) => {
  if (granted.includes('*') || granted.includes(key)) return true;
  return granted.includes(`${key.split(':')[0]}:*`);
};
const label = (s: string) => s.replace(/[._]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/**
 * ITD permission matrix: one row per module, Create / Update / View / Delete / History / Export / Import,
 * plus the special rights. `base` = what the role gives (wildcards allowed). In "user" mode the
 * ticks change `extra` / `denied` on top of the role; in "role" mode they change the list itself.
 */
export default function PermissionMatrix({ catalog, base, extra = [], denied = [], mode, disabled, onChange }: {
  catalog: Catalog;
  base: string[];
  extra?: string[];
  denied?: string[];
  mode: 'user' | 'role';
  disabled?: boolean;
  onChange: (v: { list?: string[]; extra?: string[]; denied?: string[] }) => void;
}) {
  if (base.includes('*')) return <div className="muted">This role has every right (Superadmin).</div>;
  const fromRole = (k: string) => has(base, k);
  const on = (k: string) => (mode === 'role' ? fromRole(k) : fromRole(k) ? !denied.includes(k) : extra.includes(k));
  const changed = (k: string) => mode === 'user' && (extra.includes(k) || denied.includes(k));
  const expandRole = () => [...catalog.modules.flatMap((m) => catalog.actions.map((a) => `${m}:${a}`)), ...Object.keys(catalog.special)].filter(fromRole);

  const setMany = (keys: string[], value: boolean) => {
    if (mode === 'role') {
      const cur = new Set(expandRole());
      for (const k of keys) value ? cur.add(k) : cur.delete(k);
      onChange({ list: [...cur] });
      return;
    }
    const e = new Set(extra);
    const d = new Set(denied);
    for (const k of keys) {
      if (fromRole(k)) { e.delete(k); value ? d.delete(k) : d.add(k); }
      else { d.delete(k); value ? e.add(k) : e.delete(k); }
    }
    onChange({ extra: [...e], denied: [...d] });
  };
  const all = [...catalog.modules.flatMap((m) => catalog.actions.map((a) => `${m}:${a}`)), ...Object.keys(catalog.special)];

  return (
    <div className="pm">
      <div className="row" style={{ marginBottom: 6 }}>
        <label className="check-inline"><input type="checkbox" disabled={disabled} checked={all.every(on)} onChange={(e) => setMany(all, e.target.checked)} />Select all</label>
        {mode === 'user' && <span className="muted" style={{ fontSize: 12 }}>Ticks come from the role. A cell with a dot is changed for this user only.</span>}
      </div>
      <div className="table-scroll">
        <table className="dense pm-table">
          <thead><tr><th>Module</th><th>All</th>{catalog.actions.map((a) => <th key={a}>{label(a)}</th>)}</tr></thead>
          <tbody>
            {catalog.modules.map((m) => {
              const keys = catalog.actions.map((a) => `${m}:${a}`);
              return (
                <tr key={m}>
                  <td>{label(m)}</td>
                  <td><input type="checkbox" disabled={disabled} checked={keys.every(on)} onChange={(e) => setMany(keys, e.target.checked)} /></td>
                  {keys.map((k) => (
                    <td key={k} className={changed(k) ? 'pm-changed' : ''}><input type="checkbox" disabled={disabled} checked={on(k)} onChange={(e) => setMany([k], e.target.checked)} title={k} /></td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <h3 style={{ fontSize: 13, margin: '12px 0 6px' }}>Special rights</h3>
      <div className="pm-special">
        {Object.entries(catalog.special).map(([k, d]) => (
          <label key={k} className={`check-inline ${changed(k) ? 'pm-changed' : ''}`} title={k}><input type="checkbox" disabled={disabled} checked={on(k)} onChange={(e) => setMany([k], e.target.checked)} />{d}</label>
        ))}
      </div>
    </div>
  );
}
