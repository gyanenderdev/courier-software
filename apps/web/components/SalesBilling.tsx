'use client';

import { useEffect, useMemo, useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

type Line = { code: string; name: string; amount: string; applyFsc: boolean; taxable: boolean };
type Master = { id: string; code: string; name: string; basis: string; defaultAmount: string; applyFsc: boolean; taxable: boolean; active: boolean };
type Form = { freight: string; freightPerKg: string; fscPercent: string; discountPercent: string; discountAmount: string; grandTotal: string; charges: Line[] };

const num = (v: string) => (v.trim() === '' ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** Contract price of the AWB, the starting point of every change. */
export function salesBase(s: any) {
  const sale = s.rateBreakup?.sale;
  return sale
    ? { chargeableWeight: Number(sale.chargeableWeight), freight: Number(sale.freight), fscPercent: Number(sale.fscPercent), charges: (sale.charges ?? []).map((c: any) => ({ code: c.code, name: c.name, amount: Number(c.amount), applyFsc: !!c.applyFsc, taxable: true })) }
    : { chargeableWeight: Number(s.chargeableWeight), freight: Number(s.freight), fscPercent: Number(s.freight) > 0 ? (Number(s.fuelSurcharge) / Number(s.freight)) * 100 : 0, charges: [] };
}

/** Amount of a master charge for this AWB, by its basis. */
export function masterAmount(m: Master, freight: number, weight: number) {
  const a = Number(m.defaultAmount);
  if (m.basis === 'PER_KG') return Math.round(a * weight * 100) / 100;
  if (m.basis === 'PERCENT') return Math.round(freight * a) / 100;
  return a;
}

function toForm(s: any): Form {
  const o = s.salesOverride ?? {};
  const base = salesBase(s);
  const charges: Line[] = (o.charges ?? base.charges).map((c: any) => ({ code: c.code, name: c.name, amount: str(c.amount), applyFsc: !!c.applyFsc, taxable: c.taxable !== false }));
  return { freight: str(o.freight), freightPerKg: str(o.freightPerKg), fscPercent: str(o.fscPercent), discountPercent: str(o.discountPercent), discountAmount: str(o.discountAmount), grandTotal: str(o.grandTotal), charges };
}

export function toOverride(f: Form) {
  return {
    freight: num(f.freight),
    freightPerKg: num(f.freightPerKg),
    fscPercent: num(f.fscPercent),
    discountPercent: num(f.discountPercent),
    discountAmount: num(f.discountAmount),
    grandTotal: num(f.grandTotal),
    charges: f.charges.map((c) => ({ code: c.code, name: c.name, amount: Number(c.amount || 0), applyFsc: c.applyFsc, taxable: c.taxable })),
  };
}

/**
 * Sales Billing tab of an AWB (ITD style): freight by hand or per kg, FSC %
 * (0 = off), extra charges from the charge master, discount, charges outside
 * GST and grand total worked back to freight. The server does the sums.
 */
export default function SalesBilling({ s, onSaved }: { s: any; onSaved: (s: any) => void }) {
  const editable = can('awb.sales:edit') && !s.invoice && s.status !== 'CANCELLED';
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState<Form>(() => toForm(s));
  const [calc, setCalc] = useState<any>(s.rateBreakup?.billing ?? null);
  const masters = useApi<Master[]>(editing ? '/charge-master' : null);
  const act = useAction();
  const preview = useAction();
  const base = useMemo(() => salesBase(s), [s]);
  const gstRate = 18;

  useEffect(() => setF(toForm(s)), [s]);

  // Live total while editing (server preview, same code as saving)
  useEffect(() => {
    if (!editing) return;
    const t = setTimeout(() => {
      void preview.run(async () => setCalc(await api('/rates/sales-billing/preview', { body: { base, override: toOverride(f) } })));
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, editing]);

  const shown = editing && calc ? calc : null;
  const v = (k: string) => (shown ? shown[k] : s[k]);
  const grand = shown ? shown.grandTotal : Number(s.taxableAmount) * (1 + gstRate / 100) + Number(s.nonTaxableAmount ?? 0);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const setLine = (i: number, patch: Partial<Line>) => setF({ ...f, charges: f.charges.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  function addCharge(code: string) {
    const m = masters.data?.find((x) => x.code === code);
    if (!m) return;
    const freight = Number(v('freight') ?? base.freight);
    setF({ ...f, charges: [...f.charges, { code: m.code, name: m.name, amount: String(masterAmount(m, freight, base.chargeableWeight)), applyFsc: m.applyFsc, taxable: m.taxable }] });
  }

  async function save() {
    const r = await act.run(() => api(`/shipments/${s.id}/sales-billing`, { method: 'PUT', body: toOverride(f) }));
    if (r) {
      setEditing(false);
      onSaved(r);
    }
  }
  async function reset() {
    const r = await act.run(() => api(`/shipments/${s.id}/sales-billing`, { method: 'DELETE' }));
    if (r) {
      setEditing(false);
      onSaved(r);
    }
  }

  const lines: any[] = shown ? shown.charges : s.rateBreakup?.billing?.charges ?? s.rateBreakup?.sale?.charges ?? [];
  const sale = s.rateBreakup?.sale;

  return (
    <div className="billing-tab">
      <ErrorBox error={act.error || (editing ? preview.error : null)} />
      {s.salesOverride && !editing && <p className="chg-hint">Sales billing changed by hand{s.salesEditedAt ? ` on ${fmt.dateTime(s.salesEditedAt)}` : ''}. Contract freight was ₹ {fmt.money(base.freight)}.</p>}
      {editing && (
        <div className="bill-edit">
          <label>Freight (manual)<input type="number" min={0} step="0.01" value={f.freight} placeholder={fmt.money(base.freight)} onChange={set('freight')} disabled={!!f.grandTotal} /></label>
          <label>Freight per kg<input type="number" min={0} step="0.01" value={f.freightPerKg} placeholder="–" onChange={set('freightPerKg')} disabled={!!f.freight || !!f.grandTotal} /></label>
          <label>FSC %<input type="number" min={0} max={100} step="0.01" value={f.fscPercent} placeholder={String(base.fscPercent)} onChange={set('fscPercent')} /></label>
          <label>Discount %<input type="number" min={0} max={100} step="0.01" value={f.discountPercent} placeholder="0" onChange={set('discountPercent')} /></label>
          <label>Discount ₹<input type="number" min={0} step="0.01" value={f.discountAmount} placeholder="0" onChange={set('discountAmount')} /></label>
          <label>Grand total (reverse)<input type="number" min={0} step="0.01" value={f.grandTotal} placeholder="–" onChange={set('grandTotal')} title="Total incl. GST the customer should pay; freight is worked back from it" /></label>
        </div>
      )}

      <table className="bill">
        <tbody>
          <tr><td>Chargeable weight</td><td className="r">{fmt.kg(s.chargeableWeight)}</td></tr>
          <tr><td>Freight{sale?.minFreightApplied && !s.salesOverride ? ' (minimum)' : ''}</td><td className="r">{fmt.money(v('freight'))}</td></tr>
          <tr><td>Fuel surcharge ({Number(shown ? shown.fscPercent : s.rateBreakup?.billing?.fscPercent ?? sale?.fscPercent ?? 0)}%)</td><td className="r">{fmt.money(v('fuelSurcharge'))}</td></tr>
          {!editing && lines.map((c: any, i: number) => (
            <tr key={i}><td>{c.name}{c.taxable === false ? <span className="muted"> · outside GST</span> : ''}</td><td className="r">{fmt.money(c.amount)}</td></tr>
          ))}
          {editing && Number(v('otherCharges') ?? 0) > 0 && <tr><td>Charges (below)</td><td className="r">{fmt.money(v('otherCharges'))}</td></tr>}
          {Number(v('discount') ?? 0) > 0 && <tr><td>Discount</td><td className="r">– {fmt.money(v('discount'))}</td></tr>}
          <tr className="b"><td>Taxable value</td><td className="r">{fmt.money(v('taxableAmount'))}</td></tr>
          <tr><td>GST {gstRate}%</td><td className="r">{fmt.money(shown ? shown.gst : Number(s.taxableAmount) * gstRate / 100)}</td></tr>
          {Number(v('nonTaxableAmount') ?? 0) > 0 && <tr><td>Charges outside GST</td><td className="r">{fmt.money(v('nonTaxableAmount'))}</td></tr>}
          <tr className="b total"><td>Grand total</td><td className="r">₹ {fmt.money(grand)}</td></tr>
        </tbody>
      </table>

      {editing && (
        <>
          <h3 className="sub">Charges</h3>
          <table className="dims bill-lines">
            <thead><tr><th>Charge</th><th>Amount</th><th>FSC</th><th>GST</th><th /></tr></thead>
            <tbody>
              {f.charges.map((c, i) => (
                <tr key={i}>
                  <td>{c.name} <span className="muted">{c.code}</span></td>
                  <td><input type="number" min={0} step="0.01" value={c.amount} onChange={(e) => setLine(i, { amount: e.target.value })} /></td>
                  <td><input type="checkbox" checked={c.applyFsc} onChange={(e) => setLine(i, { applyFsc: e.target.checked })} /></td>
                  <td><input type="checkbox" checked={c.taxable} onChange={(e) => setLine(i, { taxable: e.target.checked })} /></td>
                  <td><button type="button" className="link" onClick={() => setF({ ...f, charges: f.charges.filter((_, j) => j !== i) })}>Remove</button></td>
                </tr>
              ))}
              {!f.charges.length && <tr><td colSpan={5} className="muted">No extra charges</td></tr>}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 6 }}>
            <select value="" onChange={(e) => addCharge(e.target.value)} aria-label="Add charge">
              <option value="">+ Add charge…</option>
              {masters.data?.filter((m) => m.active).map((m) => <option key={m.code} value={m.code}>{m.name} ({m.code})</option>)}
            </select>
          </div>
        </>
      )}

      {editable && (
        <div className="row" style={{ marginTop: 10 }}>
          {!editing && <button type="button" onClick={() => setEditing(true)}>Edit sales billing</button>}
          {editing && <button type="button" className="primary" disabled={act.busy} onClick={save}>Save</button>}
          {editing && <button type="button" onClick={() => { setEditing(false); setF(toForm(s)); }}>Cancel</button>}
          {s.salesOverride && <button type="button" disabled={act.busy} onClick={reset}>Back to contract rate</button>}
        </div>
      )}
      {s.invoice && <p className="muted">Invoiced: change the amount with a credit / debit note.</p>}
    </div>
  );
}

export const emptySalesForm = (): Form => ({ freight: '', freightPerKg: '', fscPercent: '', discountPercent: '', discountAmount: '', grandTotal: '', charges: [] });
export type SalesForm = Form;
/** True when the user changed anything (otherwise the booking uses the contract price). */
export const salesFormUsed = (f: Form) => !!(f.freight || f.freightPerKg || f.fscPercent || f.discountPercent || f.discountAmount || f.grandTotal || f.charges.length);

/** Sales billing on the new booking form, on top of the quote of the chosen service. */
export function BookingSalesBilling({ sale, value: f, onChange: setF }: { sale: any; value: Form; onChange: (f: Form) => void }) {
  const masters = useApi<Master[]>('/charge-master');
  const preview = useAction();
  const [calc, setCalc] = useState<any>(null);
  const base = useMemo(
    () => ({ chargeableWeight: Number(sale.chargeableWeight), freight: Number(sale.freight), fscPercent: Number(sale.fscPercent), charges: (sale.charges ?? []).map((c: any) => ({ code: c.code, name: c.name, amount: Number(c.amount), applyFsc: !!c.applyFsc, taxable: true })) }),
    [sale],
  );
  const used = salesFormUsed(f);
  useEffect(() => {
    const t = setTimeout(() => {
      void preview.run(async () => setCalc(await api('/rates/sales-billing/preview', { body: { base, override: used ? { ...toOverride(f), charges: f.charges.length ? toOverride(f).charges : null } : null } })));
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, base]);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const setLine = (i: number, patch: Partial<Line>) => setF({ ...f, charges: f.charges.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  function addCharge(code: string) {
    const m = masters.data?.find((x) => x.code === code);
    if (!m) return;
    const start = f.charges.length ? f.charges : base.charges.map((c: any) => ({ ...c, amount: String(c.amount) }));
    setF({ ...f, charges: [...start, { code: m.code, name: m.name, amount: String(masterAmount(m, Number(calc?.freight ?? base.freight), base.chargeableWeight)), applyFsc: m.applyFsc, taxable: m.taxable }] });
  }

  return (
    <div className="billing-tab">
      <ErrorBox error={preview.error} />
      <div className="bill-edit">
        <label>Freight (manual)<input type="number" min={0} step="0.01" value={f.freight} placeholder={fmt.money(base.freight)} onChange={set('freight')} disabled={!!f.grandTotal} /></label>
        <label>Freight per kg<input type="number" min={0} step="0.01" value={f.freightPerKg} placeholder="–" onChange={set('freightPerKg')} disabled={!!f.freight || !!f.grandTotal} /></label>
        <label>FSC %<input type="number" min={0} max={100} step="0.01" value={f.fscPercent} placeholder={String(base.fscPercent)} onChange={set('fscPercent')} /></label>
        <label>Discount %<input type="number" min={0} max={100} step="0.01" value={f.discountPercent} placeholder="0" onChange={set('discountPercent')} /></label>
        <label>Discount ₹<input type="number" min={0} step="0.01" value={f.discountAmount} placeholder="0" onChange={set('discountAmount')} /></label>
        <label>Grand total (reverse)<input type="number" min={0} step="0.01" value={f.grandTotal} placeholder="–" onChange={set('grandTotal')} /></label>
      </div>
      {f.charges.length > 0 && (
        <table className="dims bill-lines">
          <thead><tr><th>Charge</th><th>Amount</th><th>FSC</th><th>GST</th><th /></tr></thead>
          <tbody>
            {f.charges.map((c, i) => (
              <tr key={i}>
                <td>{c.name}</td>
                <td><input type="number" min={0} step="0.01" value={c.amount} onChange={(e) => setLine(i, { amount: e.target.value })} /></td>
                <td><input type="checkbox" checked={c.applyFsc} onChange={(e) => setLine(i, { applyFsc: e.target.checked })} /></td>
                <td><input type="checkbox" checked={c.taxable} onChange={(e) => setLine(i, { taxable: e.target.checked })} /></td>
                <td><button type="button" className="link" onClick={() => setF({ ...f, charges: f.charges.filter((_, j) => j !== i) })}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row" style={{ margin: '6px 0' }}>
        <select value="" onChange={(e) => addCharge(e.target.value)} aria-label="Add charge">
          <option value="">+ Add charge…</option>
          {masters.data?.filter((m) => m.active).map((m) => <option key={m.code} value={m.code}>{m.name} ({m.code})</option>)}
        </select>
        {used && <button type="button" className="link" onClick={() => setF(emptySalesForm())}>Back to contract rate</button>}
      </div>
      {calc && (
        <table className="bill">
          <tbody>
            <tr><td>Freight</td><td className="r">{fmt.money(calc.freight)}</td></tr>
            <tr><td>Fuel surcharge ({Number(calc.fscPercent)}%)</td><td className="r">{fmt.money(calc.fuelSurcharge)}</td></tr>
            {Number(calc.otherCharges) > 0 && <tr><td>Other charges</td><td className="r">{fmt.money(calc.otherCharges)}</td></tr>}
            {Number(calc.discount) > 0 && <tr><td>Discount</td><td className="r">– {fmt.money(calc.discount)}</td></tr>}
            <tr className="b"><td>Taxable value</td><td className="r">{fmt.money(calc.taxableAmount)}</td></tr>
            <tr><td>GST</td><td className="r">{fmt.money(calc.gst)}</td></tr>
            {Number(calc.nonTaxableAmount) > 0 && <tr><td>Charges outside GST</td><td className="r">{fmt.money(calc.nonTaxableAmount)}</td></tr>}
            <tr className="b total"><td>Grand total</td><td className="r">₹ {fmt.money(calc.grandTotal)}</td></tr>
          </tbody>
        </table>
      )}
    </div>
  );
}
