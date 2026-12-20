'use client';

import { useState } from 'react';
import FieldShell, { useField } from '@/components/FieldShell';
import { queue } from '@/lib/field';

export default function FieldSync() {
  const f = useField();
  const [, force] = useState(0);
  const items = typeof window === 'undefined' ? [] : queue.all();
  return (
    <FieldShell title="Saved on phone" back="/field">
      {items.map((x) => (
        <div key={x.id} className="f-card static">
          <div className="f-row"><b>{x.label}</b><span className="f-small">{new Date(x.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span></div>
          {x.error ? <div className="f-err">Office refused it: {x.error}</div> : <div className="f-muted">Waiting for network</div>}
          {x.error && (
            <div className="f-actions">
              <button className="f-btn bad" onClick={() => { if (confirm('Discard this saved result?')) { queue.remove(x.id); force((n) => n + 1); void f.refresh(); } }}>Discard</button>
            </div>
          )}
        </div>
      ))}
      {!items.length && <p className="f-empty">Everything is sent.</p>}
      {items.some((x) => !x.error) && <button className="f-btn ok big" style={{ width: '100%' }} onClick={() => void f.refresh()}>Send now</button>}
    </FieldShell>
  );
}
