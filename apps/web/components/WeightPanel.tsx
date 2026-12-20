'use client';

import { useState } from 'react';
import { ErrorBox, useAction } from '@/components/ui';
import { api, can } from '@/lib/api';

const BASIS: Record<string, string> = { ACTUAL: 'actual weight', VOLUMETRIC: 'volumetric weight', HALF: 'half weight rule', CONSIGNER: 'consigner weight', ADD: 'ADD / minimum weight', MANUAL: 'typed by hand' };
const v = (x: unknown) => (x === null || x === undefined ? '' : String(Number(x)));

/** Weights of an AWB (ITD weight block): actual, volumetric, chargeable and why; consigner / ADD weight; weights by hand. */
export default function WeightPanel({ s, onSaved }: { s: any; onSaved: (s: any) => void }) {
  const locked = !!s.invoice || s.status === 'CANCELLED';
  const canEdit = can('awb:update') && !locked;
  const canManual = can('awb.weight:manual') && !locked;
  const [open, setOpen] = useState(false);
  const o = s.weightOverride ?? {};
  const [f, setF] = useState({ consignerWeight: v(s.consignerWeight), addWeight: v(s.addWeight), manual: !!s.weightOverride, actualWeight: v(o.actualWeight), volumetricWeight: v(o.volumetricWeight), chargeableWeight: v(o.chargeableWeight) });
  const act = useAction();
  const volHigher = Number(s.volumetricWeight) > Number(s.actualWeight);
  const num = (x: string) => (x.trim() === '' ? undefined : Number(x));

  async function save() {
    const body: Record<string, unknown> = { consignerWeight: num(f.consignerWeight) ?? null, addWeight: num(f.addWeight) ?? null };
    if (canManual) {
      body.weightOverride = f.manual ? Object.fromEntries(Object.entries({ actualWeight: num(f.actualWeight), volumetricWeight: num(f.volumetricWeight), chargeableWeight: num(f.chargeableWeight) }).filter(([, x]) => x !== undefined)) : null;
    }
    const r = await act.run(() => api(`/shipments/${s.id}`, { method: 'PATCH', body }));
    if (r) {
      setOpen(false);
      onSaved(r);
    }
  }
  const inp = (k: keyof typeof f, label: string, disabled = false) => (
    <label>{label}<input type="number" min={0} step="0.001" disabled={disabled} value={f[k] as string} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  );

  return (
    <div className="weight-panel">
      <div className="dim-summary">
        <span>Actual <b>{Number(s.actualWeight)} kg</b></span>
        <span className={volHigher ? 'vol-high' : ''}>Volumetric <b>{Number(s.volumetricWeight)} kg</b></span>
        <span>Chargeable <b>{Number(s.chargeableWeight)} kg</b></span>
        {s.consignerWeight && <span>Consigner <b>{Number(s.consignerWeight)} kg</b></span>}
        {s.addWeight && <span>ADD <b>{Number(s.addWeight)} kg</b></span>}
      </div>
      {s.weightBasis && <p className="chg-hint">Charged on {BASIS[s.weightBasis] ?? s.weightBasis}{volHigher && s.weightBasis === 'VOLUMETRIC' ? ' (volumetric is higher than actual)' : ''}.</p>}
      <ErrorBox error={act.error} />
      {open && (
        <div className="bill-edit">
          {inp('consignerWeight', 'Consigner weight')}
          {inp('addWeight', 'ADD weight')}
          <div />
          {canManual && (
            <>
              <label style={{ gridColumn: '1 / -1', flexDirection: 'row', gap: 6, alignItems: 'center', textTransform: 'none' }}>
                <input type="checkbox" checked={f.manual} onChange={(e) => setF({ ...f, manual: e.target.checked })} />Type weights by hand (keeps them when boxes change)
              </label>
              {inp('actualWeight', 'Actual', !f.manual)}
              {inp('volumetricWeight', 'Volumetric', !f.manual)}
              {inp('chargeableWeight', 'Chargeable', !f.manual)}
            </>
          )}
        </div>
      )}
      {canEdit && (
        <div className="row" style={{ marginBottom: 8 }}>
          {!open && <button type="button" onClick={() => setOpen(true)}>Edit weights</button>}
          {open && <button type="button" className="primary" disabled={act.busy} onClick={save}>Save and re-price</button>}
          {open && <button type="button" onClick={() => setOpen(false)}>Cancel</button>}
        </div>
      )}
    </div>
  );
}
