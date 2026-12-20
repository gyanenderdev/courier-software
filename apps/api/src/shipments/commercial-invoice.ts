/** Printable commercial / proforma invoice of an AWB (HTML, print to PDF from the browser). */
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const num = (v: unknown, d = 2) => Number(v ?? 0).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const TYPE: Record<string, string> = { COMMERCIAL: 'Commercial', SAMPLE: 'Sample (no commercial value)', GIFT: 'Gift', PERSONAL: 'Personal effects', ECOMMERCE: 'E-commerce sale', DOCUMENT: 'Documents' };

type Addr = { name?: string; company?: string; phone?: string; email?: string; line1?: string; line2?: string; city?: string; state?: string; pincode?: string; country?: string; taxId?: string };
const addr = (a: Addr) =>
  [a.company ? `<b>${esc(a.company)}</b><br>${esc(a.name)}` : `<b>${esc(a.name)}</b>`, esc(a.line1), a.line2 ? esc(a.line2) : '', `${esc(a.city)} ${esc(a.state ?? '')} ${esc(a.pincode ?? '')}`, esc(a.country), a.phone ? `Ph: ${esc(a.phone)}` : '', a.email ? esc(a.email) : '', a.taxId ? `Tax ID: ${esc(a.taxId)}` : '']
    .filter(Boolean)
    .join('<br>');

export function commercialInvoiceHtml(s: any, customer: { name: string; iec: string | null; gstin: string | null; adCode: string | null; lutNo: string | null }) {
  const items: any[] = s.items ?? [];
  const total = items.reduce((t, i) => t + i.quantity * Number(i.unitValue), 0);
  const igst = items.reduce((t, i) => t + Number(i.igstAmount ?? 0), 0);
  const weight = items.reduce((t, i) => t + Number(i.weight ?? 0), 0);
  const rows = items
    .map((i, k) => `<tr><td>${k + 1}</td><td>${esc(i.description)}</td><td>${esc(i.hsCode ?? '')}</td><td>${esc(i.countryOfOrigin ?? 'IN')}</td><td class=r>${i.quantity} ${esc(i.unit ?? 'PCS')}</td><td class=r>${i.weight ? num(i.weight, 3) : ''}</td><td class=r>${num(i.unitValue)}</td><td class=r>${num(i.quantity * Number(i.unitValue))}</td>${igst ? `<td class=r>${i.igstAmount ? num(i.igstAmount) : ''}</td>` : ''}</tr>`)
    .join('');
  const kv = (k: string, v: unknown) => (v ? `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>` : '');
  const day = (d: unknown) => (d ? new Date(String(d)).toISOString().slice(0, 10) : '');
  return `<!doctype html><html><head><meta charset=utf-8><title>Invoice ${esc(s.awbNo)}</title><style>
body{font:12px/1.4 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 8px;text-align:center;letter-spacing:.05em}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;vertical-align:top;text-align:left}th{background:#f0f0f0}.r{text-align:right}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:0}.grid>div{border:1px solid #999;padding:6px}.meta td:first-child{width:45%;color:#555}
@media print{body{margin:8mm}}</style></head><body>
<h1>${s.exportType === 'SAMPLE' || s.exportType === 'GIFT' ? 'PROFORMA INVOICE' : 'COMMERCIAL INVOICE'}</h1>
<div class=grid>
<div><b>Exporter / shipper</b><br>${addr(s.shipper)}${customer.iec ? `<br>IEC: ${esc(customer.iec)}` : ''}${customer.gstin ? `<br>GSTIN: ${esc(customer.gstin)}` : ''}</div>
<div><table class=meta>
${kv('Invoice no.', s.commercialInvoiceNo ?? s.referenceNo ?? s.awbNo)}${kv('Invoice date', day(s.commercialInvoiceDate ?? s.bookingDate))}
${kv('AWB no.', s.awbNo)}${kv('Export type', TYPE[s.exportType] ?? s.exportType)}${kv('Terms of delivery', s.incoterm)}${kv('Reason for export', s.exportReason)}
${kv('Currency', s.currency)}${kv('Pieces / gross weight', `${s.pieces} / ${num(s.actualWeight, 3)} kg`)}${kv('Country of destination', s.destCountry)}
</table></div>
<div><b>Consignee</b><br>${addr(s.consignee)}</div>
<div>${s.csbForm === 'CSB_V' ? (s.igstPaid ? `<b>IGST paid</b> on the goods: ${s.currency === 'INR' ? '₹' : ''} ${num(igst)}` : customer.lutNo ? `Supply meant for export under LUT without payment of IGST.<br>LUT no.: ${esc(customer.lutNo)}` : '') : ''}${customer.adCode ? `<br>AD code: ${esc(customer.adCode)}` : ''}</div>
</div>
<table style="margin-top:10px"><thead><tr><th>#</th><th>Description of goods</th><th>HS code</th><th>Origin</th><th class=r>Qty</th><th class=r>Net kg</th><th class=r>Unit value</th><th class=r>Amount (${esc(s.currency)})</th>${igst ? '<th class=r>IGST</th>' : ''}</tr></thead>
<tbody>${rows || '<tr><td colspan=8>No items entered</td></tr>'}</tbody>
<tfoot><tr><th colspan=5>Total${weight ? ` · net weight ${num(weight, 3)} kg` : ''}</th><th></th><th></th><th class=r>${num(total)}</th>${igst ? `<th class=r>${num(igst)}</th>` : ''}</tr></tfoot></table>
<p>We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.</p>
<p style="margin-top:40px;text-align:right">For ${esc(customer.name)}<br><br>Authorised signatory</p>
</body></html>`;
}
