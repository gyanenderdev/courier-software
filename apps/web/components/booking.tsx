'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** ITD shipper / consignee extras (optional, under "More details") */
export const ADDR_EXTRA = [
  ['line3', 'Address line 3'], ['houseNumber', 'House no.'], ['dialCode', 'Dial code'], ['phone2', 'Contact no. 2'], ['whatsapp', 'WhatsApp no.'], ['dob', 'Date of birth'],
  ['partyType', 'Type'], ['gstinType', 'KYC / GSTIN type'], ['taxId2Type', 'KYC 2 type'], ['taxId2', 'KYC 2 no.'], ['iec', 'IEC no.'], ['eori', 'EORI no.'], ['vatNo', 'VAT no.'],
] as const;
export type AddrExtraKey = (typeof ADDR_EXTRA)[number][0];
export type Addr = { name: string; company: string; phone: string; email: string; line1: string; line2: string; city: string; state: string; pincode: string; country: string; taxId: string } & Partial<Record<AddrExtraKey, string>>;
export const emptyAddr = (country = ''): Addr => ({ name: '', company: '', phone: '', email: '', line1: '', line2: '', city: '', state: '', pincode: '', country, taxId: '' });
export type BoxRow = { length: string; breadth: string; height: string; weight: string; pcs?: string; count?: string };
export type ItemRow = { description: string; hsCode: string; quantity: string; unitValue: string; boxNo?: string; commodityCode?: string; countryOfOrigin?: string; weight?: string; gstRate?: string };

/** Shipper / consignee block. With `customerId` it suggests from the customer's address book and fills city/state from the pincode master. */
export function AddressFields({ title, value, onChange, tone, customerId, kind, saveAs, onSaveAs, hideMore }: {
  title: string; value: Addr; onChange: (a: Addr) => void; tone?: string;
  customerId?: string; kind?: 'SHIPPER' | 'CONSIGNEE'; saveAs?: string; onSaveAs?: (code: string) => void;
  /** Booking layout hides "More details" (it still shows when something in it is filled). */
  hideMore?: boolean;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<any[]>([]);
  const [pin, setPin] = useState<{ oda?: boolean; hubCode?: string; found?: boolean } | null>(null);
  useEffect(() => {
    if (!customerId || !kind || q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(() => { api<any[]>(`/customers/${customerId}/address-book?kind=${kind}&q=${encodeURIComponent(q.trim())}`).then(setHits).catch(() => setHits([])); }, 250);
    return () => clearTimeout(t);
  }, [q, customerId, kind]);
  function use(e: any) {
    onChange({ name: e.name ?? '', company: e.company ?? '', phone: e.phone ?? '', email: e.email ?? '', line1: e.line1 ?? '', line2: e.line2 ?? '', city: e.city ?? '', state: e.state ?? '', pincode: e.pincode ?? '', country: e.country ?? value.country, taxId: e.taxId ?? e.kycNumber ?? '' });
    setQ(''); setHits([]);
  }
  async function lookupPin() {
    if (!value.pincode.trim() || value.country.length !== 2) return setPin(null);
    try {
      const p = await api<any>(`/pincodes/${value.country}/${encodeURIComponent(value.pincode.trim())}`);
      if (p.found === false) return setPin({ found: false });
      setPin({ found: true, oda: p.oda, hubCode: p.hubCode });
      onChange({ ...value, city: value.city || p.city || '', state: value.state || p.state || '' });
    } catch { setPin(null); }
  }
  const sec = /shipper|from/i.test(title) ? 'shipper' : 'consignee';
  const f = (k: keyof Addr, label: string, props: Record<string, unknown> = {}) => (
    <label>{label}<input name={`${sec}.${k}`} value={value[k] ?? ''} onChange={(e) => onChange({ ...value, [k]: k === 'country' ? e.target.value.toUpperCase() : e.target.value })} {...props} /></label>
  );
  return (
    <div className={tone ? `panel sec ${tone}` : 'panel'}>
      <h2>{title}</h2>
      {customerId && kind && (
        <div className="ab-search">
          <input placeholder="Search address book: code, name, phone, city" value={q} onChange={(e) => setQ(e.target.value)} />
          {hits.length > 0 && (
            <ul className="ab-hits">
              {hits.map((h) => <li key={h.id}><button type="button" onClick={() => use(h)}><b>{h.code}</b> {h.name}{h.company ? ` · ${h.company}` : ''} <span className="muted">{h.city} {h.country} · {h.phone}</span></button></li>)}
            </ul>
          )}
        </div>
      )}
      <div className="addr-grid">
        {f('name', 'Name *', { required: true })}
        {f('company', 'Company')}
        {f('phone', 'Phone *', { required: true })}
        {f('email', 'Email', { type: 'email' })}
        <div className="span2">{f('line1', 'Address line 1 *', { required: true, maxLength: 60 })}</div>
        <div className="span2">{f('line2', 'Address line 2', { maxLength: 60 })}</div>
        <label>Pincode / ZIP<input name={`${sec}.pincode`} data-rule={value.country === 'IN' ? 'pincodeIN' : 'pincodeAny'} value={value.pincode} onChange={(e) => { onChange({ ...value, pincode: e.target.value }); setPin(null); }} onBlur={lookupPin} />
          {pin?.found && <small className={pin.oda ? 'neg' : 'muted'}>{pin.oda ? 'ODA pincode' : 'Serviceable'}{pin.hubCode ? ` · hub ${pin.hubCode}` : ''}</small>}
        </label>
        {f('city', 'City *', { required: true })}
        {f('state', 'State')}
        {f('country', 'Country *', { required: true, maxLength: 2, minLength: 2, placeholder: '2-letter code', title: '2-letter country code, e.g. AU, US, GB' })}
        <div className="span2">{f('taxId', 'GSTIN / KYC / VAT no.', { 'data-rule': value.country === 'IN' && value.taxId.trim().length === 15 ? 'gstin' : 'none' })}</div>
        {(!hideMore || ADDR_EXTRA.some(([k]) => !!(value as Record<string, unknown>)[k])) && <details className="addr-more span2">
          <summary>More details</summary>
          <div className="addr-grid dense-grid">
            {ADDR_EXTRA.map(([k, label]) =>
              k === 'partyType' ? (
                <label key={k}>{label}<select value={value.partyType ?? ''} onChange={(e) => onChange({ ...value, partyType: e.target.value })}><option value="">–</option><option value="INDIVIDUAL">Individual</option><option value="BUSINESS">Business</option><option value="GOVERNMENT">Government</option></select></label>
              ) : (
                <span key={k}>{f(k, label, k === 'dob' ? { type: 'date' } : k === 'line3' ? { maxLength: 60 } : {})}</span>
              ),
            )}
          </div>
        </details>}
        {onSaveAs && <label title="Saves this address to the customer's address book under this code">Save to address book as<input value={saveAs ?? ''} maxLength={20} placeholder="code, optional" onChange={(e) => onSaveAs(e.target.value.toUpperCase())} /></label>}
      </div>
    </div>
  );
}

export const clean = (a: Addr) => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== '')) as Partial<Addr>;


/** Volumetric weight of one row (cm, service divisor, times the row's box count), for display only. */
export const volKg = (b: BoxRow, divisor = 5000) => {
  const v = ((Number(b.length) || 0) * (Number(b.breadth) || 0) * (Number(b.height) || 0) / (divisor || 5000)) * Math.max(1, Number(b.count) || 1);
  return v ? Math.round(v * 100) / 100 : 0;
};
