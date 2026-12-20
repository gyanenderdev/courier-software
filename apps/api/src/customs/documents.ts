import type { CustomsSettings } from './customs.module';
import { FORM_LABEL, CustomsForm, direction } from './rules';

type Addr = { name?: string; company?: string; phone?: string; line1?: string; line2?: string; city?: string; state?: string; pincode?: string; country?: string; taxId?: string };
type Item = { description: string; hsCode: string | null; quantity: number; unit: string; unitValue: unknown };
type Entry = {
  form: CustomsForm; status: string; invoiceNo: string | null; invoiceDate: Date | null; currency: string; exchangeRate: unknown; invoiceValueFc: unknown; valueInr: unknown;
  iec: string | null; adCode: string | null; gstin: string | null; kycType: string | null; kycNo: string | null; taxStatus: string; lutNo: string | null; igstAmount: unknown;
  stateOfOrigin: string | null; districtOfOrigin: string | null; ecommerce: boolean; dutyAmount: unknown; filedRef: string | null; remarks: string | null;
};
type Ship = {
  awbNo: string; bookingDate: Date; pieces: number; actualWeight: unknown; chargeableWeight: unknown; originCountry: string; destCountry: string;
  shipper: unknown; consignee: unknown; forwardingNo: string | null; items: Item[];
};
type BatchHead = { batchNo: string; direction: string; port: string | null; mawbNo: string | null; flightNo: string | null; flightDate: Date | null } | null;

const d = (v: Date | null | undefined) => (v ? v.toISOString().slice(0, 10) : '');
const num = (v: unknown) => Number(v ?? 0);
const addrLine = (a: Addr) => [a.line1, a.line2, a.city, a.state, a.pincode, a.country].filter(Boolean).join(', ');

export const ECCS_HEADER = [
  'Courier Reg No', 'Port', 'Batch No', 'MAWB No', 'Flight No', 'Flight Date', 'Form', 'HAWB / AWB No', 'Forwarding No',
  'Consignor Name', 'Consignor Address', 'Consignee Name', 'Consignee Address', 'Consignee Country',
  'IEC', 'AD Code', 'GSTIN', 'KYC Type', 'KYC No', 'Invoice No', 'Invoice Date', 'Currency', 'Exchange Rate', 'Invoice Value (FC)', 'Value (INR)',
  'Tax Status', 'LUT No', 'IGST Amount', 'State of Origin', 'District of Origin', 'E-commerce', 'Pieces', 'Gross Weight (kg)',
  'Item No', 'Description', 'HS Code (CTH)', 'Quantity', 'Unit', 'Unit Value (FC)', 'Item Value (FC)',
];

/**
 * ECCS-style flat file: one row per item, the AWB details repeated on each row.
 * Column order is our own until we match it to the exact upload template.
 */
export function eccsRows(b: NonNullable<BatchHead> & { entries: (Entry & { shipment: Ship })[] }, s: CustomsSettings): unknown[][] {
  const rows: unknown[][] = [ECCS_HEADER];
  for (const e of b.entries) {
    const sh = e.shipment;
    const from = (sh.shipper ?? {}) as Addr;
    const to = (sh.consignee ?? {}) as Addr;
    const head = [
      s.courierRegNo ?? '', b.port ?? '', b.batchNo, b.mawbNo ?? '', b.flightNo ?? '', d(b.flightDate), e.form.replace('_', '-'), sh.awbNo, sh.forwardingNo ?? '',
      from.company || from.name || '', addrLine(from), to.company || to.name || '', addrLine(to), to.country ?? sh.destCountry,
      e.iec ?? '', e.adCode ?? '', e.gstin ?? '', e.kycType ?? '', e.kycNo ?? '', e.invoiceNo ?? '', d(e.invoiceDate), e.currency, num(e.exchangeRate), num(e.invoiceValueFc), num(e.valueInr),
      e.taxStatus, e.lutNo ?? '', num(e.igstAmount), e.stateOfOrigin ?? '', e.districtOfOrigin ?? '', e.ecommerce ? 'Y' : 'N', sh.pieces, num(sh.actualWeight),
    ];
    const items = sh.items.length ? sh.items : [null];
    items.forEach((it, i) =>
      rows.push([...head, it ? i + 1 : '', it?.description ?? 'Documents', it?.hsCode ?? '', it?.quantity ?? '', it?.unit ?? '', it ? num(it.unitValue) : '', it ? Math.round(num(it.unitValue) * it.quantity * 100) / 100 : '']),
    );
  }
  return rows;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (v: unknown) => num(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const TITLE: Record<CustomsForm, string> = {
  CSB_III: 'Courier Shipping Bill – III (Documents)',
  CSB_IV: 'Courier Shipping Bill – IV (Gifts / Samples)',
  CSB_V: 'Courier Shipping Bill – V (Commercial)',
  CBE_XI: 'Courier Bill of Entry – XI (Documents)',
  CBE_XII: 'Courier Bill of Entry – XII (Gifts / Samples)',
  CBE_XIII: 'Courier Bill of Entry – XIII (Dutiable)',
};

/** Printable CSB / CBE, one page per AWB. Browser "Save as PDF" gives the PDF. */
export function customsHtml(list: { entry: Entry; shipment: Ship }[], s: CustomsSettings & { companyName?: string }, batch: BatchHead) {
  const pages = list
    .map(({ entry: e, shipment: sh }) => {
      const exp = direction(e.form) === 'EXPORT';
      const from = (sh.shipper ?? {}) as Addr;
      const to = (sh.consignee ?? {}) as Addr;
      const party = (label: string, a: Addr) =>
        `<td><div class=l>${label}</div><b>${esc(a.company || a.name)}</b>${a.company && a.name ? `<br>${esc(a.name)}` : ''}<br>${esc(addrLine(a))}${a.phone ? `<br>Ph: ${esc(a.phone)}` : ''}</td>`;
      const items = sh.items.length
        ? sh.items
            .map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.description)}</td><td class=mono>${esc(it.hsCode)}</td><td class=r>${it.quantity} ${esc(it.unit)}</td><td class=r>${fmt(it.unitValue)}</td><td class=r>${fmt(num(it.unitValue) * it.quantity)}</td></tr>`)
            .join('')
        : '<tr><td colspan=6>Documents</td></tr>';
      const kv = (k: string, v: unknown) => `<tr><th>${k}</th><td>${esc(v) || '–'}</td></tr>`;
      return `<section class=page>
<div class=top><div><div class=co>${esc(s.courierName || s.companyName)}</div><div>Authorised courier · Reg. no. ${esc(s.courierRegNo) || '–'}${s.airportName ? ` · ${esc(s.airportName)}` : ''}</div></div>
<div class=tr><div class=form>${esc(TITLE[e.form])}</div><div>${esc(FORM_LABEL[e.form])}</div>${e.filedRef ? `<div>ECCS ref: <b>${esc(e.filedRef)}</b></div>` : ''}${e.status === 'DRAFT' ? '<div class=draft>DRAFT – checks pending</div>' : ''}</div></div>
<table class=grid><tr>
${kvCell('HAWB / AWB', sh.awbNo)}${kvCell('Booking date', d(sh.bookingDate))}${kvCell('Port', batch?.port)}${kvCell('MAWB', batch?.mawbNo)}${kvCell('Flight', [batch?.flightNo, d(batch?.flightDate)].filter(Boolean).join(' / '))}${kvCell('Batch', batch?.batchNo)}
</tr></table>
<table class=grid><tr>${party(exp ? 'Exporter / consignor' : 'Consignor (abroad)', from)}${party(exp ? 'Consignee (abroad)' : 'Importer / consignee', to)}</tr></table>
<div class=cols><table class=kv>
${exp ? kv('IEC', e.iec) + kv('AD code', e.adCode) + kv('GSTIN', e.gstin) : kv('IEC', e.iec) + kv('GSTIN', e.gstin)}
${kv('KYC', [e.kycType, e.kycNo].filter(Boolean).join(' '))}
${exp ? kv('State / district of origin', [e.stateOfOrigin, e.districtOfOrigin].filter(Boolean).join(' / ')) : ''}
${kv('E-commerce', e.ecommerce ? 'Yes' : 'No')}
</table><table class=kv>
${kv('Invoice no. / date', [e.invoiceNo, d(e.invoiceDate)].filter(Boolean).join(' / '))}
${kv('Invoice value', `${e.currency} ${fmt(e.invoiceValueFc)}`)}
${kv('Exchange rate', num(e.exchangeRate))}
${kv(exp ? 'FOB value (₹)' : 'Assessable value (₹)', fmt(e.valueInr))}
${exp ? kv('GST', e.taxStatus === 'LUT' ? `Under LUT ${e.lutNo ?? ''}` : e.taxStatus === 'IGST_PAID' ? `IGST paid ₹${fmt(e.igstAmount)}` : 'Not applicable') : kv('Duty (₹)', fmt(e.dutyAmount))}
${kv('Pieces / gross weight', `${sh.pieces} / ${num(sh.actualWeight)} kg`)}
</table></div>
<table class=items><thead><tr><th>#</th><th>Description</th><th>HS code</th><th class=r>Qty</th><th class=r>Unit value (${esc(e.currency)})</th><th class=r>Value (${esc(e.currency)})</th></tr></thead><tbody>${items}</tbody></table>
${e.remarks ? `<p>Remarks: ${esc(e.remarks)}</p>` : ''}
<p class=decl>${exp ? 'We declare that the particulars given above are true and correct and the goods are not prohibited for export.' : 'We declare that the particulars given above are true and correct to the best of our knowledge.'}</p>
<div class=sign><div>Signature of ${exp ? 'exporter' : 'importer'}</div><div>For ${esc(s.courierName || s.companyName)}<br>Authorised courier</div><div>Customs officer</div></div>
</section>`;
    })
    .join('');
  return `<!doctype html><html><head><meta charset=utf-8><title>${esc(batch?.batchNo ?? list[0]?.shipment.awbNo ?? 'Customs')}</title><style>
body{font:11.5px/1.4 system-ui,sans-serif;margin:0;color:#111;background:#eef1f5}.page{background:#fff;max-width:820px;margin:16px auto;padding:20px 24px;box-shadow:0 1px 4px #0002}
.top{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #1b3a6b;padding-bottom:8px}.co{font-size:16px;font-weight:700;color:#1b3a6b}.tr{text-align:right}.form{font-size:14px;font-weight:700}
.draft{color:#b00;font-weight:700}table{border-collapse:collapse;width:100%;margin-top:8px}td,th{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}
.grid td{width:50%}.grid .k{width:auto}.l{font-size:10px;color:#555;text-transform:uppercase}.cols{display:flex;gap:8px}.kv th{width:42%;background:#f4f6f9;font-weight:600}
.items th{background:#f4f6f9}.r{text-align:right}.mono{font-family:ui-monospace,monospace}.decl{margin-top:12px;font-size:10.5px}
.sign{display:flex;justify-content:space-between;margin-top:40px;text-align:center}.sign div{width:30%;border-top:1px solid #555;padding-top:4px}
@media print{body{background:#fff}.page{box-shadow:none;margin:0;max-width:none;padding:8mm;page-break-after:always}.page:last-child{page-break-after:auto}}
</style></head><body>${pages || '<p style="padding:24px">No AWBs.</p>'}</body></html>`;
}

const kvCell = (k: string, v: unknown) => `<td class=k><div class=l>${k}</div><b>${esc(v) || '–'}</b></td>`;
