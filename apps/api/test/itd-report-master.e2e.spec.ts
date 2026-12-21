/** ITD Report Master extras: more columns, charge columns, parcel / item rows, fixed columns, new switches. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TestHarness } from './harness';

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

describe('ITD report master (e2e)', () => {
  let h: TestHarness;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const save = (b: Record<string, unknown>) => h.api('post', '/report-builder/reports').send(b);
  const run = (id: string, extra = '') => h.api('get', `/report-builder/reports/${id}/run?from=${today()}&to=${today()}${extra}`);

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    ids.customer = (await h.api('get', '/customers')).body.items[0].id;
    const svc = (await h.api('get', '/services')).body.find((s: any) => s.code === 'MOCK-EXP');
    const r = await h.api('post', '/shipments').send({
      customerId: ids.customer, serviceId: svc.id, contents: 'Shirts', referenceNo: 'RM-REF-1',
      shipper: { name: 'Ravi', phone: '9999999999', line1: 'Okhla', line3: 'Phase 2', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN', iec: 'ABCDE12345' },
      consignee: { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU', eori: 'EO1' },
      boxes: [{ length: 30, breadth: 20, height: 10, weight: 2 }, { length: 40, breadth: 30, height: 20, weight: 3, count: 2 }],
      items: [{ description: 'Shirt', hsCode: '61091000', quantity: 2, unitValue: 10 }, { description: 'Cap', quantity: 1, unitValue: 5 }],
      bookingExtra: { beSbNo: 'SB-77', flightNo: 'AI-9', invoiceRemark1: 'Urgent' },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids.awb = r.body.awbNo;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('catalog has the ITD sections, charge columns and new switches', async () => {
    const c = await h.api('get', '/report-builder/catalog');
    expect(c.body.columns.length).toBeGreaterThan(250);
    const keys = c.body.columns.map((x: any) => x.key);
    expect(keys).toEqual(expect.arrayContaining(['x_beSbNo', 'shipper_iec', 'consignee_eori', 'runSheetNo', 'tatBookingToInscan', 'blank15', 'createdBy']));
    expect(keys.some((k: string) => k.startsWith('chg:'))).toBe(true);
    expect(keys.some((k: string) => k.startsWith('vchg:'))).toBe(true);
    expect(c.body.filters.map((f: any) => f.key)).toEqual(expect.arrayContaining(['parcelWise', 'itemWise', 'hideRto', 'voidOnly', 'salesScope']));
  });

  it('runs ITD columns with Sr. No., booking extras, address extras and fixed columns', async () => {
    const r = await save({ name: 'ITD cols', columns: ['srNo', 'awbNo', 'x_beSbNo', 'x_flightNo', 'x_invoiceRemark1', 'shipper_line3', 'shipper_iec', 'consignee_eori', 'createdBy', 'ctn', 'blank1'], settings: { fixedColumns: [{ name: 'Branch', value: 'DEL' }] } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const out = await run(r.body.id, `&awb=${ids.awb}`);
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.columns.at(-1).label).toBe('Branch');
    expect(out.body.rows[0]).toEqual([1, ids.awb, 'SB-77', 'AI-9', 'Urgent', 'Phase 2', 'ABCDE12345', 'EO1', expect.any(String), 3, '', 'DEL']);
    expect(out.body.rows[0][8]).not.toBe('');
  });

  it('parcel wise and item wise rows', async () => {
    const p = await save({ name: 'Parcels', columns: ['awbNo', 'chargeableWeight'], filters: { parcelWise: true } });
    const out = await run(p.body.id, `&awb=${ids.awb}`);
    expect(out.body.rows.length).toBe(2);
    expect(out.body.columns.map((c: any) => c.label)).toContain('L (cm)');
    expect(out.body.rows[1].slice(2, 8)).toEqual(['2', 40, 30, 20, 3, 2]);
    // AWB-level number counted once in totals
    expect(out.body.totals[1]).toBe(out.body.rows[0][1]);
    const i = await save({ name: 'Items', columns: ['awbNo'], filters: { itemWise: true } });
    const items = await run(i.body.id, `&awb=${ids.awb}`);
    expect(items.body.rows.map((x: any[]) => x[2])).toEqual(['Shirt', 'Cap']);
  });

  it('void only, hide RTO and unknown columns', async () => {
    const v = await save({ name: 'Void', columns: ['awbNo'], filters: { voidOnly: true } });
    expect((await run(v.body.id, `&awb=${ids.awb}`)).body.total).toBe(0);
    const n = await save({ name: 'No RTO', columns: ['awbNo'], filters: { hideRto: true } });
    expect((await run(n.body.id, `&awb=${ids.awb}`)).body.total).toBe(1);
    expect((await save({ name: 'Bad', columns: ['chg:NOPE_NOT_A_CHARGE'] })).status).toBe(400);
  });
});
