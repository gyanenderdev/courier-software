import { describe, expect, it } from 'vitest';
import { csvCell, csvObjects, parseCsv } from './csv';

describe('csv', () => {
  it('handles quotes, commas, escaped quotes, CRLF and BOM', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
  });
  it('keeps multi-line quoted cells', () => expect(parseCsv('a\n"l1\nl2"\n')).toEqual([['a'], ['l1\nl2']]));
  it('maps headers case-insensitively and skips blank lines', () => {
    expect(csvObjects('AWB,Weight\n\nX1,2.5\n')).toEqual([{ awb: 'X1', weight: '2.5' }]);
  });
  it('neutralises formulas on export', () => expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`));
  it('keeps negative numbers as numbers', () => {
    expect(csvCell(-100.5)).toBe('"-100.5"');
    expect(csvCell('-1+2')).toBe(`"'-1+2"`);
  });
});
