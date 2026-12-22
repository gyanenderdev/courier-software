'use client';

import { Fragment, useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

type F = { group: string; key: string; label: string; type: 'text' | 'textarea' | 'date' | 'time' | 'number' | 'bool' | 'select'; options: string[] | string | null };
export type Catalog = { fields: F[]; carriers: Record<string, { label: string; fields: F[] }>; sections: string[]; hidden: string[] };

/** Is a section shown? Hidden in the layout = no, unless it already has data. */
export function sectionShown(cat: Pick<Catalog, 'hidden'> | null | undefined, name: string, hasData: boolean) {
  return hasData || !cat?.hidden.includes(name);
}

/** Carrier API blocks that fit the chosen service: its code, name or vendor names the carrier (FedEx, DHL, UPS...). */
export function carriersFor(carriers: Catalog['carriers'], serviceText: string): string[] {
  const words = serviceText.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const pairs = words.slice(1).map((w, i) => words[i] + w);
  const has = (w: string) => words.includes(w) || pairs.includes(w);
  const alias: Record<string, string[]> = { fedex: ['FDX'] };
  return Object.entries(carriers)
    .filter(([k, c]) => [k.toUpperCase(), c.label.toUpperCase().replace(/[^A-Z0-9]/g, ''), ...(alias[k] ?? [])].some(has))
    .map(([k]) => k);
}

/** Pick which booking sections show for everyone (needs masters:update). */
export function SectionPicker({ cat, onSaved }: { cat: Catalog; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState<string[]>(cat.hidden);
  const act = useAction();
  if (!can('masters:update')) return null;
  if (!open) return <button type="button" className="link" onClick={() => { setHidden(cat.hidden); setOpen(true); }}>Choose sections</button>;
  const save = async () => { if (await act.run(() => api('/shipments/booking-fields/layout', { method: 'PUT', body: { hidden } }))) { setOpen(false); onSaved(); } };
  return (
    <div className="sub-block">
      <b>Sections on the booking form</b> <span className="muted">Untick a section to hide it for everyone. A hidden section still shows on an AWB that has data in it. Carrier API details (FedEx, DHL, UPS...) show only for that carrier's services.</span>
      <div className="addr-grid dense-grid">
        {cat.sections.map((s) => <label key={s} className="inline-check"><input type="checkbox" checked={!hidden.includes(s)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((x) => x !== s) : [...hidden, s])} /> {s}</label>)}
      </div>
      <ErrorBox error={act.error} />
      <div className="row"><button type="button" className="primary" disabled={act.busy} onClick={save}>Save sections</button><button type="button" onClick={() => setOpen(false)}>Cancel</button></div>
    </div>
  );
}
export type Extra = Record<string, any>;

const SIDE = [['code', 'Code'], ['company', 'Company'], ['name', 'Name'], ['line1', 'Address 1'], ['line2', 'Address 2'], ['line3', 'Address 3'], ['city', 'City'], ['state', 'State'], ['pincode', 'Pincode'], ['country', 'Country (2 letters)'], ['phone', 'Contact no.'], ['email', 'Email'], ['gstinType', 'GSTIN type'], ['gstin', 'GSTIN no.']] as const;
const PICKUP = [['date', 'Pickup date', 'date'], ['slot', 'Pickup slot'], ['name', 'Name'], ['line1', 'Address 1'], ['line2', 'Address 2'], ['line3', 'Address 3'], ['city', 'City'], ['state', 'State'], ['pincode', 'Pincode'], ['phone', 'Contact no.'], ['email', 'Email'], ['remarks', 'Remarks']] as const;
const CSBV = [['iec', 'IEC no.'], ['gstinType', 'GSTIN type'], ['gstin', 'GST no.'], ['lutNo', 'LUT no.'], ['lutFrom', 'LUT from', 'date'], ['lutTill', 'LUT till', 'date'], ['bankAdCode', 'Bank AD code'], ['bankAccount', 'Bank account'], ['bankIfsc', 'Bank IFSC'], ['igstAmount', 'IGST amount', 'number'], ['freightAmount', 'Freight amount', 'number'], ['insuranceAmount', 'Insurance amount', 'number']] as const;

/** One input for a catalog field; `src:` selects take their options from a list. */
function Input({ f, value, onChange, lists }: { f: F; value: any; onChange: (v: any) => void; lists: Record<string, { id: string; label: string }[]> }) {
  if (f.type === 'bool') return <label className="inline-check"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked || undefined)} /> {f.label}</label>;
  if (f.type === 'select') {
    const opts = typeof f.options === 'string' ? (lists[f.options.slice(4)] ?? []) : (f.options ?? []).map((o) => ({ id: o, label: o.replace(/_/g, ' ') }));
    return <label>{f.label}<select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}><option value="">–</option>{opts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>;
  }
  if (f.type === 'textarea') return <label className="span2">{f.label}<textarea rows={2} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} /></label>;
  return <label>{f.label}<input type={f.type === 'number' ? 'number' : f.type} min={f.type === 'number' ? 0 : undefined} step={f.type === 'number' ? 'any' : undefined} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} /></label>;
}

const filled = (o: Extra | undefined, keys: string[]) => keys.filter((k) => o?.[k] !== undefined && o?.[k] !== '').length;

/**
 * The rest of the ITD New Booking form: customs, transport, insurance, references, AWB charges,
 * invoice remarks, pickup request, pickup / billing addresses, CSB V, carrier API blocks and the
 * shipment invoice header. Everything is saved in the AWB's bookingExtra.
 */
export default function BookingExtras({ value, onChange, exporting, serviceText = '', catalog }: { value: Extra; onChange: (v: Extra) => void; exporting: boolean; serviceText?: string; catalog?: { data: Catalog | null; reload: () => unknown } }) {
  const own = useApi<Catalog>(catalog ? null : '/shipments/booking-fields');
  const cat = catalog ?? own;
  const staff = useApi<any[]>('/staff');
  const hubs = useApi<any[]>('/hubs');
  const vendors = useApi<any[]>('/vendors');
  const lists = {
    staff: (staff.data ?? []).map((u) => ({ id: u.id, label: u.name })),
    hubs: (hubs.data ?? []).map((x) => ({ id: x.id, label: `${x.code} · ${x.name}` })),
    vendors: (vendors.data ?? []).map((x) => ({ id: x.id, label: `${x.code} · ${x.name}` })),
  };
  const set = (k: string, v: any) => onChange({ ...value, [k]: v });
  const setIn = (sec: string, k: string, v: any) => onChange({ ...value, [sec]: { ...(value[sec] ?? {}), [k]: v } });
  const sub = (sec: string, rows: readonly (readonly string[])[]) => rows.map(([k, label, type]) => (
    <label key={k}>{label}<input type={type ?? 'text'} value={value[sec]?.[k] ?? ''} onChange={(e) => setIn(sec, k, e.target.value || undefined)} /></label>
  ));
  if (!cat.data) return null;
  const groups = [...new Set(cat.data.fields.map((f) => f.group))];
  // Only the carriers of the chosen service (plus one already filled); the only fit is picked by itself.
  const fits = carriersFor(cat.data.carriers, serviceText);
  const saved = Object.keys(value.carrier ?? {})[0];
  const carrier: string = value._carrier ?? saved ?? (fits.length === 1 ? fits[0] : '');
  const cf = carrier ? cat.data.carriers[carrier] : null;
  const carrierOpts = [...new Set([...fits, ...(saved ? [saved] : []), ...(value._carrier ? [value._carrier] : [])])];
  const shown = (name: string, has: boolean) => sectionShown(cat.data, name, has);

  return (
    <div className="panel sec tone-blue itd-extras">
      <div className="row"><h2 style={{ margin: 0 }}>More booking details</h2><div className="spacer" /><SectionPicker cat={cat.data} onSaved={() => void cat.reload()} /></div>
      {groups.map((g) => {
        const fs = cat.data!.fields.filter((f) => f.group === g);
        const n = filled(value, fs.map((f) => f.key));
        if (!sectionShown(cat.data, g, n > 0 || (g === 'Pickup & dispatch' && !!value.pickupRequest))) return null;
        return (
          <details key={g} open={g === 'Pickup & dispatch' || n > 0}>
            <summary>{g}{n > 0 && <span className="pill">{n}</span>}</summary>
            <div className="addr-grid dense-grid">{fs.map((f) => <Input key={f.key} f={f} value={value[f.key]} onChange={(v) => set(f.key, v)} lists={lists} />)}</div>
            {g === 'Pickup & dispatch' && value.pickupRequest && (
              <div className="sub-block">
                <b>Pickup request</b> <span className="muted">A pickup is raised for this AWB on save. Leave the address empty to pick up from the shipper.</span>
                <div className="addr-grid dense-grid">
                  <label>Pickup from<select value={value.pickup?.fromType ?? ''} onChange={(e) => setIn('pickup', 'fromType', e.target.value || undefined)}><option value="">Shipper / below</option><option value="PICKUP_ADDRESS">Pickup address</option><option value="OTHER">Other</option></select></label>
                  {sub('pickup', PICKUP)}
                </div>
              </div>
            )}
          </details>
        );
      })}
      {shown('Pickup address', !!value.pickupAddress) && <details open={!!value.pickupAddress}>
        <summary>Pickup address (seller and pickup location are different){value.pickupAddress && <span className="pill">on</span>}</summary>
        <div className="addr-grid dense-grid">{sub('pickupAddress', SIDE)}</div>
      </details>}
      {shown('Billing address', !!value.billingAddress) && <details open={!!value.billingAddress}>
        <summary>Billing address (bill to){value.billingAddress && <span className="pill">on</span>}</summary>
        <div className="addr-grid dense-grid">
          {sub('billingAddress', SIDE)}
          {sub('billingAddress', [['billingChargeableWeight', 'Billing chargeable wt', 'number'], ['billingActualWeight', 'Billing actual wt', 'number']])}
        </div>
      </details>}
      {exporting && shown('CSB V', !!value.csbv) && (
        <details open={!!value.csbv}>
          <summary>CSB V shipment details{value.csbv && <span className="pill">on</span>}</summary>
          <p className="muted small">Filled values are used instead of the customer's IEC, GST, LUT and bank details for this AWB.</p>
          <div className="addr-grid dense-grid">
            <label className="inline-check"><input type="checkbox" checked={!!value.csbv?.isEcommerce} onChange={(e) => setIn('csbv', 'isEcommerce', e.target.checked || undefined)} /> E-commerce</label>
            <label className="inline-check"><input type="checkbox" checked={!!value.csbv?.isScheme} onChange={(e) => setIn('csbv', 'isScheme', e.target.checked || undefined)} /> Under scheme</label>
            <label>Bond / UT<select value={value.csbv?.bondUt ?? ''} onChange={(e) => setIn('csbv', 'bondUt', e.target.value || undefined)}><option value="">–</option><option value="BOND_UT">Bond / UT (LUT)</option><option value="IGST_PAID">IGST paid</option></select></label>
            <label>Gov / non-gov<select value={value.csbv?.govType ?? ''} onChange={(e) => setIn('csbv', 'govType', e.target.value || undefined)}><option value="">–</option><option value="GOVERNMENT">Government</option><option value="NON_GOVERNMENT">Non-government</option></select></label>
            {sub('csbv', CSBV)}
          </div>
        </details>
      )}
      {(carrierOpts.length > 0 || !!saved) && shown('Carrier API details', !!saved) && <details open={!!saved}>
        <summary>Carrier API details{cf && <span className="pill">{cf.label}</span>}</summary>
        <div className="addr-grid dense-grid">
          <label>Carrier<select value={carrier} onChange={(e) => onChange({ ...value, _carrier: e.target.value || undefined })}><option value="">–</option>{carrierOpts.map((k) => <option key={k} value={k}>{cat.data!.carriers[k]?.label ?? k}</option>)}</select></label>
          {cf?.fields.map((f) => <Input key={f.key} f={f} value={value.carrier?.[carrier]?.[f.key]} onChange={(v) => onChange({ ...value, carrier: { ...(value.carrier ?? {}), [carrier]: { ...(value.carrier?.[carrier] ?? {}), [f.key]: v } } })} lists={lists} />)}
        </div>
      </details>}
      {shown('Shipment invoice', !!value.invoice) && <details open={!!value.invoice}>
        <summary>Shipment invoice{value.invoice?.create && <span className="pill">create</span>}</summary>
        <div className="addr-grid dense-grid">
          <label className="inline-check"><input type="checkbox" checked={!!value.invoice?.create} onChange={(e) => setIn('invoice', 'create', e.target.checked || undefined)} /> Create shipment invoice</label>
          <label className="inline-check"><input type="checkbox" checked={!!value.invoice?.useOwnInvoice} onChange={(e) => setIn('invoice', 'useOwnInvoice', e.target.checked || undefined)} /> Use own invoice</label>
          {sub('invoice', [['invoiceType', 'Invoice type'], ['currency', 'Currency (3 letters)'], ['note', 'Note'], ['noteDescription', 'Note description'], ['discount', 'Discount', 'number'], ['totalWeight', 'Total weight', 'number']])}
        </div>
      </details>}
    </div>
  );
}

/** bookingExtra to send: drops the UI-only keys and empty sub-objects. */
export function extraBody(v: Extra) {
  const out: Extra = {};
  for (const [k, x] of Object.entries(v)) {
    if (k.startsWith('_') || x === undefined || x === '') continue;
    if (x && typeof x === 'object' && !Array.isArray(x)) {
      const inner = k === 'carrier' ? Object.fromEntries(Object.entries(x).map(([c, o]) => [c, Object.fromEntries(Object.entries(o as Extra).filter(([, y]) => y !== undefined && y !== ''))]).filter(([, o]) => Object.keys(o as Extra).length)) : Object.fromEntries(Object.entries(x).filter(([, y]) => y !== undefined && y !== ''));
      if (Object.keys(inner).length) out[k] = inner;
    } else out[k] = x;
  }
  return out;
}

const NESTED: Record<string, string> = { pickupAddress: 'Pickup address', billingAddress: 'Billing address', csbv: 'CSB V', invoice: 'Shipment invoice', pickup: 'Pickup request' };
const show = (v: unknown) => (v === true ? 'Yes' : v === false ? 'No' : String(v));

/** Read-only view of the ITD booking extras on the AWB page. */
export function ExtrasView({ extra }: { extra: Extra }) {
  const cat = useApi<Catalog>('/shipments/booking-fields');
  const hubs = useApi<any[]>(extra.destHubId ? '/hubs' : null);
  const vendors = useApi<any[]>(extra.coVendorId ? '/vendors' : null);
  const staff = useApi<any[]>(extra.pickupBoyId ? '/staff' : null);
  if (!cat.data) return null;
  const name = (f: F, v: unknown) => {
    if (f.options === 'src:hubs') return hubs.data?.find((x) => x.id === v)?.code ?? v;
    if (f.options === 'src:vendors') return vendors.data?.find((x) => x.id === v)?.code ?? v;
    if (f.options === 'src:staff') return staff.data?.find((x) => x.id === v)?.name ?? v;
    return v;
  };
  const rows: [string, string][] = [];
  for (const g of [...new Set(cat.data.fields.map((f) => f.group))]) {
    const parts = cat.data.fields.filter((f) => f.group === g && extra[f.key] !== undefined && extra[f.key] !== '').map((f) => `${f.label}: ${show(name(f, extra[f.key]))}`);
    if (parts.length) rows.push([g, parts.join(' · ')]);
  }
  for (const [k, label] of Object.entries(NESTED)) if (extra[k]) rows.push([label, Object.entries(extra[k]).map(([a, b]) => `${a}: ${show(b)}`).join(' · ')]);
  for (const [c, o] of Object.entries((extra.carrier ?? {}) as Record<string, Extra>)) {
    const fs = cat.data.carriers[c]?.fields ?? [];
    rows.push([`${cat.data.carriers[c]?.label ?? c} API`, Object.entries(o).map(([a, b]) => `${fs.find((f) => f.key === a)?.label ?? a}: ${show(b)}`).join(' · ')]);
  }
  return <>{rows.map(([l, v]) => <Fragment key={l}><div>{l}</div><div>{v}</div></Fragment>)}</>;
}
