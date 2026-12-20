import { describe, expect, it } from 'vitest';
import { isEmail, normalizePhone, orderedParams, placeholders, render } from './render';

describe('alert text', () => {
  it('fills placeholders and lists them in order', () => {
    const t = 'Hi {{name}}, AWB {{ awbNo }} is {{status}}. Ref {{awbNo}} {{missing}}.';
    expect(placeholders(t)).toEqual(['name', 'awbNo', 'status', 'missing']);
    expect(render(t, { name: 'Ravi', awbNo: 'CC1', status: 'DELIVERED', x: 1 })).toBe('Hi Ravi, AWB CC1 is DELIVERED. Ref CC1 .');
    expect(orderedParams(t, { name: 'Ravi', awbNo: 'CC1', status: 0 })).toEqual(['Ravi', 'CC1', '0', '']);
  });

  it('checks emails', () => {
    expect(isEmail('a@b.co')).toBe(true);
    expect(isEmail('a@b')).toBe(false);
    expect(isEmail('')).toBe(false);
  });

  it('normalises phones', () => {
    expect(normalizePhone('98100 12345')).toBe('919810012345');
    expect(normalizePhone('09810012345')).toBe('919810012345');
    expect(normalizePhone('+91-98100-12345')).toBe('919810012345');
    expect(normalizePhone('+61 412 555 019', 'AU')).toBe('61412555019');
    expect(normalizePhone('0061412555019', 'AU')).toBe('61412555019');
    expect(normalizePhone('0412 555 019', 'AU')).toBeNull(); // no country code: can't be sure
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('5810012345')).toBeNull(); // not a mobile
    expect(normalizePhone(null)).toBeNull();
  });
});
