'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';
import { EXPORT_FORMS, FORM_LABEL, IMPORT_FORMS, KYC_TYPES, TAX_LABEL } from '@/lib/customs';

type Item = { description: string; hsCode: string; quantity: string; unit: string; unitValue: string };
const blankItem: Item = { description: '', hsCode: '', quantity: '1', unit: 'PCS', unitValue: '0' };
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

export default function CustomsEntryPage() {
  const { awb } = useParams<{ awb: string }>();
  const { data, error, setData } = useApi<any>(`/customs/shipments/${awb}`);
  const [f, setF] = useState<Record<string, any> | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const act = useAction();
  const status = useAction();

  useEffect(() => {
    if (!data) return;
    const e = data.entry;
    setF(Object.fromEntries(Object.entries(e).map(([k, v]) => [k, typeof v === 'boolean' ? v : str(v)])));
    setItems(data.items.map((i: any) => ({ description: i.description, hsCode: str(i.hsCode), quantity: str(i.quantity), unit: i.unit, unitValue: str(i.unitValue) })));
  }, [data]);

  if (!data || !f) return <Shell title="Customs"><ErrorBox error={error} /></Shell>;
  const s = data.shipment;
  const exp = data.direction === 'EXPORT';
  const locked = data.locked || !can('customs:update');
  const docs = f.form === 'CSB_III' || f.form === 'CBE_XI';
  const bad = (field: string) => data.checks.some((c: any) => c.level === 'error' && (c.field === field || c.field.startsWith(field + '.')));
  const input = (k: string, label: string, props: Record<string, unknown> = {}) => (
    <label>{label}<input value={f[k] ?? ''} disabled={locked} className={bad(k) ? 'bad' : ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></label>
  );
  const itemsTotal = items.reduce((t, i) => t + Number(i.quantity || 0) * Number(i.unitValue || 0), 0);
  const valueInr = Number(f.invoiceValueFc || 0) * Number(f.exchangeRate || 0);
  const errors = data.checks.filter((c: any) => c.level === 'error');
  const warnings = data.checks.filter((c: any) => c.level === 'warning');

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      form: f!.form, invoiceNo: f!.invoiceNo, invoiceDate: f!.invoiceDate || null, currency: f!.currency, exchangeRate: Number(f!.exchangeRate), invoiceValueFc: Number(f!.invoiceValueFc || 0),
      iec: f!.iec, adCode: f!.adCode, gstin: f!.gstin, kycType: f!.kycType || null, kycNo: f!.kycNo, taxStatus: f!.taxStatus, lutNo: f!.lutNo, igstAmount: Number(f!.igstAmount || 0),
      stateOfOrigin: f!.stateOfOrigin, districtOfOrigin: f!.districtOfOrigin, ecommerce: !!f!.ecommerce, dutyAmount: Number(f!.dutyAmount || 0), remarks: f!.remarks,
      items: docs ? [] : items.filter((i) => i.description.trim()).map((i) => ({ ...i, quantity: Number(i.quantity), unitValue: Number(i.unitValue) })),
    };
    const r = await act.run(() => api(`/customs/shipments/${s.awbNo}`, { method: 'PUT', body }));
    if (r) setData(r);
  }

  async function outcome(next: 'CLEARED' | 'HELD' | 'FILED') {
    const reason = next === 'HELD' ? window.prompt('What did customs ask for?') : undefined;
    if (next === 'HELD' && !reason) return;
    const r = await status.run(async () => {
      await api(`/customs/entries/${data.entry.id}/status`, { body: { status: next, reason } });
      return api(`/customs/shipments/${s.awbNo}`);
    });
    if (r) setData(r);
  }

  return (
    <Shell title={`Customs ${s.awbNo}`}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Customs · {s.awbNo}</h1>
        <Badge value={data.saved ? data.entry.status : 'NEW'} />
        {data.entry.batch && <Link href={`/customs/batches/${data.entry.batch.id}`}>Batch {data.entry.batch.batchNo}</Link>}
        <div className="spacer" />
        <Link href={`/shipments/${s.awbNo}`} className="button">Open AWB</Link>
        {data.saved && <button onClick={() => act.run(() => openFile(`/customs/shipments/${s.awbNo}/print`))}>Print {exp ? 'CSB' : 'CBE'}</button>}
        {can('customs:update') && ['FILED', 'HELD'].includes(data.entry.status) && <button className="primary" disabled={status.busy} onClick={() => outcome('CLEARED')}>Mark cleared</button>}
        {can('customs:update') && data.entry.status === 'FILED' && <button disabled={status.busy} onClick={() => outcome('HELD')}>Put on hold</button>}
      </div>
      <ErrorBox error={act.error || status.error} />
      {data.entry.status === 'HELD' && <div className="panel" style={{ background: '#fff7e8', borderColor: '#f5d9a8' }}><b>On hold by customs:</b> {data.entry.holdReason}</div>}

      <div className="grid4" style={{ marginBottom: 16 }}>
        <div className="panel kpi"><span className="muted">{exp ? 'Export' : 'Import'} · {s.originCountry} → {s.destCountry}</span><b style={{ fontSize: 16 }}>{s.customer.name}</b></div>
        <div className="panel kpi"><span className="muted">Booked</span><b style={{ fontSize: 16 }}>{fmt.date(s.bookingDate)} · {s.docType}</b></div>
        <div className="panel kpi"><span className="muted">Pieces / weight</span><b style={{ fontSize: 16 }}>{s.pieces} pcs · {Number(s.actualWeight)} kg</b></div>
        <div className="panel kpi"><span className="muted">{exp ? 'FOB value' : 'Assessable value'}</span><b style={{ fontSize: 16 }}>₹ {fmt.money(valueInr)}</b></div>
      </div>

      <form onSubmit={save}>
        <div className="grid2" style={{ alignItems: 'start' }}>
          <div>
            <div className="panel">
              <h3 className="sec-title">Form and invoice</h3>
              <div className="grid3">
                <label style={{ gridColumn: 'span 3' }}>Form
                  <select value={f.form} disabled={locked} className={bad('form') ? 'bad' : ''} onChange={(e) => setF({ ...f, form: e.target.value })}>
                    {(exp ? EXPORT_FORMS : IMPORT_FORMS).map((k) => <option key={k} value={k}>{FORM_LABEL[k]}</option>)}
                  </select>
                </label>
                {input('invoiceNo', 'Invoice no.')}
                {input('invoiceDate', 'Invoice date', { type: 'date' })}
                <label>E-commerce<select value={f.ecommerce ? 'Y' : 'N'} disabled={locked} onChange={(e) => setF({ ...f, ecommerce: e.target.value === 'Y' })}><option value="N">No</option><option value="Y">Yes</option></select></label>
                {input('currency', 'Currency', { maxLength: 3, style: { textTransform: 'uppercase' } })}
                {input('exchangeRate', 'Exchange rate (₹)', { type: 'number', step: '0.0001', min: 0 })}
                {input('invoiceValueFc', `Invoice value (${f.currency || 'FC'})`, { type: 'number', step: '0.01', min: 0 })}
              </div>
            </div>
            <div className="panel">
              <h3 className="sec-title">{exp ? 'Exporter KYC' : 'Importer KYC'}</h3>
              <div className="grid3">
                {input('iec', 'IEC', { maxLength: 10, style: { textTransform: 'uppercase' } })}
                {exp && input('adCode', 'AD code', { style: { textTransform: 'uppercase' } })}
                {input('gstin', 'GSTIN', { maxLength: 15, style: { textTransform: 'uppercase' } })}
                <label>KYC document<select value={f.kycType ?? ''} disabled={locked} className={bad('kycNo') ? 'bad' : ''} onChange={(e) => setF({ ...f, kycType: e.target.value })}><option value="">–</option>{KYC_TYPES.map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}</select></label>
                {input('kycNo', 'KYC number')}
              </div>
            </div>
            <div className="panel">
              <h3 className="sec-title">{exp ? 'GST and origin' : 'Duty'}</h3>
              <div className="grid3">
                {exp ? (
                  <>
                    <label>GST on export<select value={f.taxStatus} disabled={locked} className={bad('taxStatus') ? 'bad' : ''} onChange={(e) => setF({ ...f, taxStatus: e.target.value })}>{Object.entries(TAX_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                    {f.taxStatus === 'LUT' && input('lutNo', 'LUT no.', { style: { textTransform: 'uppercase' } })}
                    {f.taxStatus === 'IGST_PAID' && input('igstAmount', 'IGST paid (₹)', { type: 'number', step: '0.01', min: 0 })}
                    {input('stateOfOrigin', 'State of origin')}
                    {input('districtOfOrigin', 'District of origin')}
                  </>
                ) : (
                  input('dutyAmount', 'Duty assessed (₹)', { type: 'number', step: '0.01', min: 0 })
                )}
              </div>
              <label style={{ marginTop: 10 }}>Remarks<input value={f.remarks ?? ''} disabled={locked} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></label>
            </div>
          </div>

          <div>
            <div className="panel">
              <h3 className="sec-title">Checks before filing</h3>
              <ul className="checks">
                {errors.map((c: any, i: number) => <li key={'e' + i} className="error">{c.message}</li>)}
                {warnings.map((c: any, i: number) => <li key={'w' + i} className="warning">{c.message}</li>)}
                {!data.checks.length && <li className="ok">All checks pass. {data.saved ? 'Ready to add to a filing batch.' : 'Save to mark it ready.'}</li>}
              </ul>
              {!data.saved && <p className="muted" style={{ marginBottom: 0 }}>Filled in from the AWB and customer master. Check and save.</p>}
            </div>
            <div className="panel">
              <h3 className="sec-title">Parties</h3>
              <div className="grid2">
                <div><div className="muted" style={{ fontSize: 12 }}>{exp ? 'Exporter / shipper' : 'Shipper (abroad)'}</div><b>{s.shipper.company || s.shipper.name}</b><div>{[s.shipper.city, s.shipper.state, s.shipper.country].filter(Boolean).join(', ')}</div></div>
                <div><div className="muted" style={{ fontSize: 12 }}>{exp ? 'Consignee (abroad)' : 'Importer / consignee'}</div><b>{s.consignee.company || s.consignee.name}</b><div>{[s.consignee.city, s.consignee.state, s.consignee.country].filter(Boolean).join(', ')}</div></div>
              </div>
            </div>
          </div>
        </div>

        {!docs && (
          <div className="panel">
            <div className="row" style={{ marginBottom: 8 }}>
              <h3 className="sec-title" style={{ margin: 0 }}>Items</h3>
              <div className="spacer" />
              <span className={Math.abs(itemsTotal - Number(f.invoiceValueFc || 0)) > 0.5 ? 'neg' : 'muted'}>Items total {f.currency} {fmt.money(itemsTotal)}</span>
            </div>
            <table>
              <thead><tr><th>#</th><th style={{ width: '38%' }}>Description</th><th>HS code (8 digits)</th><th className="r">Qty</th><th>Unit</th><th className="r">Unit value ({f.currency})</th><th className="r">Value</th><th></th></tr></thead>
              <tbody>
                {items.map((it, i) => {
                  const upd = (k: keyof Item) => (e: { target: { value: string } }) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)));
                  return (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      <td><input value={it.description} disabled={locked} onChange={upd('description')} style={{ width: '100%' }} /></td>
                      <td><input value={it.hsCode} disabled={locked} className={bad(`items.${i}`) ? 'bad' : ''} onChange={upd('hsCode')} style={{ width: 110 }} /></td>
                      <td className="r"><input type="number" min={1} value={it.quantity} disabled={locked} onChange={upd('quantity')} style={{ width: 70 }} /></td>
                      <td><input value={it.unit} disabled={locked} onChange={upd('unit')} style={{ width: 60 }} /></td>
                      <td className="r"><input type="number" min={0} step="0.01" value={it.unitValue} disabled={locked} onChange={upd('unitValue')} style={{ width: 100 }} /></td>
                      <td className="r">{fmt.money(Number(it.quantity || 0) * Number(it.unitValue || 0))}</td>
                      <td>{!locked && <button type="button" className="link" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button>}</td>
                    </tr>
                  );
                })}
                {!items.length && <tr><td colSpan={8} className="muted">No items yet.</td></tr>}
              </tbody>
            </table>
            {!locked && <button type="button" style={{ marginTop: 10 }} onClick={() => setItems([...items, { ...blankItem }])}>Add item</button>}
          </div>
        )}

        {!locked && (
          <div className="row">
            <div className="spacer" />
            <button className="primary" disabled={act.busy}>{act.busy ? 'Saving…' : 'Save customs details'}</button>
          </div>
        )}
        {data.locked && <p className="muted">Filed with customs{data.entry.filedRef ? ` (ref ${data.entry.filedRef})` : ''}. Details are locked.</p>}
      </form>
    </Shell>
  );
}
