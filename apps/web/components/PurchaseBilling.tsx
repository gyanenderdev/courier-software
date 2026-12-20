'use client';

import { useEffect, useState } from 'react';
import { ErrorBox, useAction } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

type Line = { name: string; amount: string };
const SOURCE: Record<string, string> = { MANUAL: 'entered by hand', IMPORT: 'CSV import', BILL: 'vendor bill' };

/**
 * Purchase Billing tab (ITD style): rate-card cost, the vendor's actual weight
 * and charges (by hand, CSV import or vendor bill) and the profit on this AWB.
 */
export default function PurchaseBilling({ s, onSaved }: { s: any; onSaved: () => void }) {
  const editable = can('awb.vendor:edit') && s.status !== 'CANCELLED';
  const [editing, setEditing] = useState(false);
  const [weight, setWeight] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const act = useAction();
  const purchase = s.rateBreakup?.purchase;

  useEffect(() => {
    setWeight(s.vendorWeight ?? '');
    const v = (s.vendorCharges as { name: string; amount: number }[] | null) ?? [];
    setLines(v.length ? v.map((c) => ({ name: c.name, amount: String(c.amount) })) : [{ name: 'Freight', amount: '' }, { name: 'Fuel surcharge', amount: '' }]);
  }, [s]);

  const actual = s.vendorCost !== null && s.vendorCost !== undefined ? Number(s.vendorCost) : null;
  const cost = actual ?? (s.purchaseAmount ? Number(s.purchaseAmount) : null);
  const profit = cost === null ? null : Number(s.taxableAmount) - cost;
  const wDiff = s.vendorWeight ? Number(s.vendorWeight) - Number(s.chargeableWeight) : null;
  const total = lines.reduce((t, l) => t + Number(l.amount || 0), 0);

  async function save(clear = false) {
    const charges = clear ? [] : lines.filter((l) => l.name.trim() && l.amount !== '').map((l) => ({ name: l.name.trim(), amount: Number(l.amount) }));
    const r = await act.run(() => api(`/shipments/${s.id}/vendor-cost`, { method: 'PUT', body: { vendorWeight: clear || weight === '' ? null : Number(weight), charges } }));
    if (r) {
      setEditing(false);
      onSaved();
    }
  }

  return (
    <div className="billing-tab">
      <ErrorBox error={act.error} />
      <table className="bill">
        <tbody>
          <tr><td>Vendor / service</td><td className="r">{s.service?.vendor?.name ?? '–'} · {s.service?.code}</td></tr>
          <tr><td>Rate card cost</td><td className="r">{s.purchaseAmount ? fmt.money(s.purchaseAmount) : '–'}{purchase ? ` (FSC ${Number(purchase.fscPercent)}%)` : ''}</td></tr>
          <tr><td>Vendor weight</td><td className="r">{s.vendorWeight ? <>{fmt.kg(s.vendorWeight)} {wDiff ? <span className={wDiff > 0 ? 'neg' : 'muted'}>({wDiff > 0 ? '+' : ''}{wDiff.toFixed(3)} kg)</span> : null}</> : '–'}</td></tr>
          {!editing && ((s.vendorCharges as any[]) ?? []).map((c, i) => <tr key={i}><td>{c.name}</td><td className="r">{fmt.money(c.amount)}</td></tr>)}
          <tr className="b"><td>Actual cost</td><td className="r">{actual !== null ? `${fmt.money(actual)} · ${SOURCE[s.vendorCostSource] ?? ''}` : 'Not entered (using rate card)'}</td></tr>
          <tr><td>Sale (taxable)</td><td className="r">{fmt.money(s.taxableAmount)}</td></tr>
          <tr className="b total"><td>Profit</td><td className={`r ${profit !== null && profit < 0 ? 'neg' : ''}`}>{profit === null ? '–' : `₹ ${fmt.money(profit)}`}{profit !== null && Number(s.taxableAmount) > 0 ? ` (${((profit / Number(s.taxableAmount)) * 100).toFixed(1)}%)` : ''}</td></tr>
        </tbody>
      </table>
      {purchase === null && <p className="muted">No vendor rate contract found for this service and destination.</p>}

      {editing && (
        <>
          <div className="bill-edit"><label>Vendor weight (kg)<input type="number" min={0} step="0.001" value={weight} onChange={(e) => setWeight(e.target.value)} /></label></div>
          <table className="dims bill-lines">
            <thead><tr><th>Charge</th><th>Amount</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td><input value={l.name} maxLength={40} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></td>
                  <td><input type="number" step="0.01" value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} /></td>
                  <td><button type="button" className="link" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button></td>
                </tr>
              ))}
              <tr className="b"><td>Total</td><td className="r">{fmt.money(total)}</td><td /></tr>
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 6 }}>
            <button type="button" onClick={() => setLines([...lines, { name: '', amount: '' }])}>+ Add line</button>
          </div>
        </>
      )}
      {editable && (
        <div className="row" style={{ marginTop: 10 }}>
          {!editing && <button type="button" onClick={() => setEditing(true)}>Enter vendor cost</button>}
          {editing && <button type="button" className="primary" disabled={act.busy} onClick={() => save()}>Save</button>}
          {editing && <button type="button" onClick={() => setEditing(false)}>Cancel</button>}
          {!editing && actual !== null && s.vendorCostSource !== 'BILL' && <button type="button" disabled={act.busy} onClick={() => save(true)}>Clear actual cost</button>}
        </div>
      )}
    </div>
  );
}
