import { describe, expect, it } from 'vitest';
import { normalize } from '../audit/audit.module';
import { diff, plain } from './audit';

describe('audit diff', () => {
  it('reports only changed fields, old and new', () => {
    expect(diff({ name: 'A', city: 'Delhi', gstin: null }, { name: 'B', city: 'Delhi', gstin: '' })).toEqual({ name: { from: 'A', to: 'B' } });
  });
  it('goes into nested objects with dotted names', () => {
    expect(diff({ settings: { gstNo: '1', tds: 2 } }, { settings: { gstNo: '2', tds: 2 } })).toEqual({ 'settings.gstNo': { from: '1', to: '2' } });
  });
  it('turns dates and decimals into plain values', () => {
    const dec = { toNumber: () => 1.5, toFixed: () => '1.5' };
    expect(plain({ d: new Date('2026-01-01T00:00:00Z'), n: dec })).toEqual({ d: '2026-01-01T00:00:00.000Z', n: 1.5 });
    expect(diff({ w: dec }, { w: 2 })).toEqual({ w: { from: 1.5, to: 2 } });
  });
  it('never stores secrets or timestamps', () => {
    expect(diff({ passwordHash: 'a', updatedAt: 1 }, { passwordHash: 'b', updatedAt: 2 })).toEqual({});
  });
  it('reads old { before, after } rows', () => {
    const n = normalize({ id: '1', userId: null, entity: 'master:product', entityId: 'x', action: 'update', createdAt: new Date(), data: { before: { name: 'A' }, after: { name: 'B' } } });
    expect(n.changes).toEqual([{ field: 'name', from: 'A', to: 'B' }]);
  });
});
