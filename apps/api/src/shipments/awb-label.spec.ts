import { describe, expect, it } from 'vitest';
import { awbLabelHtml, code128 } from './awb-label';

describe('own AWB label', () => {
  it('Code 128 B has start, data, check and stop symbols (11 modules each, stop 13)', () => {
    const w = code128('AB12');
    expect(w.reduce((t, x) => t + x, 0)).toBe(11 * 6 + 13);
    // start B = 211214
    expect(w.slice(0, 6)).toEqual([2, 1, 1, 2, 1, 4]);
  });
  it('one page per AWB, escaped text', () => {
    const s = { awbNo: 'CC1', bookingDate: new Date('2026-12-01'), pieces: 1, actualWeight: 1, chargeableWeight: 1, docType: 'NDOX', paymentMode: 'CREDIT', destCountry: 'AU', shipper: { name: '<x>' }, consignee: { name: 'B' } };
    const html = awbLabelHtml([s, { ...s, awbNo: 'CC2' }]);
    expect(html.match(/class="lbl"/g)).toHaveLength(2);
    expect(html).toContain('&lt;x&gt;');
  });
});
