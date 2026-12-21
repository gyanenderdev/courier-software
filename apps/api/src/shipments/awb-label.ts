/**
 * Own AWB label (ITD "Create AWB and Print Label" / bulk label print): 4 x 6 inch,
 * one page per AWB, Code 128 barcode of the AWB no. HTML, printed from the browser.
 */
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Code 128 bar patterns (widths of bar/space/bar/space/bar/space), values 0..106.
const P = '212222,222122,222221,121223,121322,131222,122213,122312,132212,221213,221312,231212,112232,122132,122231,113222,123122,123221,223211,221132,221231,213212,223112,312131,311222,321122,321221,312212,322112,322211,212123,212321,232121,111323,131123,131321,112313,132113,132311,211313,231113,231311,112133,112331,132131,113123,113321,133121,313121,211331,231131,213113,213311,213131,311123,311321,331121,312113,312311,332111,314111,221411,431111,111224,111422,121124,121421,141122,141221,112214,112412,122114,122411,142112,142211,241211,221114,413111,241112,134111,111242,121142,121241,114212,124112,124211,411212,421112,421211,212141,214121,412121,111143,111341,131141,114113,114311,411113,411311,113141,114131,311141,411131,211412,211214,211232,2331112'.split(',');

/** Code 128 B: returns the module widths (bars and spaces) of the text. Printable ASCII only. */
export function code128(text: string): number[] {
  const codes = [104];
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) throw new Error('Code 128 B takes printable ASCII only');
    codes.push(c - 32);
  }
  const check = codes.reduce((t, v, i) => t + v * (i === 0 ? 1 : i), 0) % 103;
  codes.push(check, 106);
  return codes.flatMap((v) => P[v].split('').map(Number));
}

/** Barcode as inline SVG. */
export function barcodeSvg(text: string, height = 60) {
  const w = code128(text);
  const quiet = 10;
  let x = quiet;
  const bars: string[] = [];
  w.forEach((m, i) => {
    if (i % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${m}" height="${height}"/>`);
    x += m;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + quiet} ${height}" preserveAspectRatio="none" class="bc">${bars.join('')}</svg>`;
}

type Addr = { name?: string; company?: string; phone?: string; line1?: string; line2?: string; city?: string; state?: string; pincode?: string; country?: string };
const block = (a: Addr) =>
  [a.company ? `<b>${esc(a.company)}</b>` : '', `<b>${esc(a.name)}</b>`, esc(a.line1), esc(a.line2 ?? ''), `${esc(a.city)} ${esc(a.state ?? '')} ${esc(a.pincode ?? '')}`, `<b>${esc(a.country)}</b>`, a.phone ? `Ph: ${esc(a.phone)}` : '']
    .filter(Boolean)
    .join('<br>');

const amountRow = (s: any) => {
  const n = (v: unknown) => Number(v ?? 0).toFixed(2);
  const total = Number(s.taxableAmount ?? 0) + Number(s.nonTaxableAmount ?? 0);
  return `<table><tr><td>Freight<br><b>${n(s.freight)}</b></td><td>FSC<br><b>${n(s.fuelSurcharge)}</b></td><td>Other<br><b>${n(s.otherCharges)}</b></td><td>Taxable<br><b>${n(s.taxableAmount)}</b></td><td>Total (before GST)<br><b>${n(total)}</b></td></tr></table>`;
};

export function awbLabelHtml(list: any[], companyName = '', opts: { amounts?: boolean } = {}) {
  const page = (s: any) => {
    const shipper = (s.shipper ?? {}) as Addr;
    const consignee = (s.consignee ?? {}) as Addr;
    return `<section class="lbl">
  <div class="top"><div><b>${esc(companyName || 'AWB')}</b><br><span>${esc(s.service?.code ?? '')} ${esc(s.service?.name ?? '')}</span></div><div class="dest">${esc(s.destCountry)}<small>${esc(s.destPincode ?? '')}</small></div></div>
  <div class="bcw">${barcodeSvg(s.awbNo)}<div class="awb">${esc(s.awbNo)}</div></div>
  <div class="grid"><div><i>From</i>${block(shipper)}</div><div><i>To</i>${block(consignee)}</div></div>
  <table><tr><td>Date<br><b>${esc(new Date(s.bookingDate).toISOString().slice(0, 10))}</b></td><td>PCS<br><b>${esc(s.pieces)}</b></td><td>Act. wt<br><b>${Number(s.actualWeight)} kg</b></td><td>Chg. wt<br><b>${Number(s.chargeableWeight)} kg</b></td><td>Type<br><b>${esc(s.docType)}</b></td></tr>
  <tr><td colspan="2">Ref<br><b>${esc(s.referenceNo ?? '')}</b></td><td colspan="2">Payment<br><b>${esc(s.paymentMode)}${Number(s.codAmount) > 0 ? ` COD ${Number(s.codAmount)}` : ''}</b></td><td>Hub<br><b>${esc(s.hub?.code ?? '')}</b></td></tr></table>
  ${opts.amounts ? amountRow(s) : ''}
  <div class="cont"><i>Contents</i> ${esc(s.contents ?? '')}${s.forwardingNo ? ` &middot; Fwd: ${esc(s.forwardingNo)}` : ''}</div>
</section>`;
  };
  return `<!doctype html><html><head><meta charset="utf-8"><title>AWB label</title><style>
@page { size: 4in 6in; margin: 0 }
body { margin: 0; font: 11px Arial, sans-serif; color: #000 }
.lbl { width: 4in; height: 6in; box-sizing: border-box; padding: .15in; page-break-after: always; display: flex; flex-direction: column; gap: 6px }
.top { display: flex; justify-content: space-between; border-bottom: 2px solid #000; padding-bottom: 4px }
.dest { font-size: 28px; font-weight: 700; text-align: right; line-height: 1 } .dest small { display: block; font-size: 12px }
.bcw { text-align: center } .bc { width: 100%; height: 0.8in } .awb { font-size: 18px; font-weight: 700; letter-spacing: 2px }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; border: 1px solid #000; padding: 4px } .grid i, .cont i { display: block; font-size: 9px; text-transform: uppercase; color: #333 }
table { border-collapse: collapse; width: 100% } td { border: 1px solid #000; padding: 2px 4px; font-size: 10px }
.cont { border: 1px solid #000; padding: 4px; flex: 1 }
</style></head><body>${list.map(page).join('')}<script>window.onload=()=>window.print()</script></body></html>`;
}
