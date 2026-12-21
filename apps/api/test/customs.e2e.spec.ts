/**
 * Customs CSB / CBE: draft from the AWB, checks, saving, batches (from AWBs and
 * from a manifest), ECCS CSV, print, filing and clearance, and who may do what.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('customs (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const awb: Record<string, string> = {};
  const shipper = { name: 'Ravi', company: 'Ravi Exports', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', country: 'IN' };
  const abroad = { name: 'Jo', phone: '+61400000000', line1: '1 St', city: 'Sydney', country: 'AU' };
  const csbV = {
    form: 'CSB_V', invoiceNo: 'EXP/26/001', invoiceDate: '2026-12-20', currency: 'USD', exchangeRate: 85, invoiceValueFc: 100,
    iec: 'abcde1234f', adCode: '0510005', gstin: '07AAAAA0000A1Z4', taxStatus: 'LUT', lutNo: 'AD0704260000011', igstAmount: 0,
    stateOfOrigin: 'Delhi', districtOfOrigin: 'New Delhi', ecommerce: true,
    items: [{ description: 'Cotton shirts', hsCode: '6205.20.00', quantity: 4, unit: 'pcs', unitValue: 25 }],
  };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    // Customer KYC used to pre-fill CSB-V.
    const c = await h.api('patch', `/customers/${ids.customer}`).send({ iec: 'ABCDE1234F', adCode: '0510005', lutNo: 'AD0704260000011', lutValidTill: '2027-03-31' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const book = async (extra: Record<string, unknown>) => {
      const r = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee: abroad, actualWeight: 2, declaredValue: 100, currency: 'USD', ...extra });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.awbNo as string;
    };
    awb.goods = await book({});
    awb.docs = await book({ docType: 'DOX' });
    awb.domestic = await book({ consignee: { ...abroad, city: 'Mumbai', country: 'IN', pincode: '400001' } }).catch(() => '');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('suggests a draft from the AWB and customer', async () => {
    const r = await h.api('get', `/customs/shipments/${awb.goods}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.saved).toBe(false);
    expect(r.body.direction).toBe('EXPORT');
    expect(r.body.entry).toMatchObject({ form: 'CSB_V', iec: 'ABCDE1234F', adCode: '0510005', taxStatus: 'LUT', lutNo: 'AD0704260000011', stateOfOrigin: 'Delhi', currency: 'USD' });
    expect(r.body.checks.some((c: any) => c.level === 'error')).toBe(true); // no HS codes yet
    const docs = await h.api('get', `/customs/shipments/${awb.docs}`);
    expect(docs.body.entry.form).toBe('CSB_III');
  });

  it('shows up as pending, saves as DRAFT with errors and READY when complete', async () => {
    const pending = await h.api('get', '/customs/entries?tab=pending');
    expect(pending.body.rows.map((r: any) => r.awbNo)).toEqual(expect.arrayContaining([awb.goods, awb.docs]));
    if (awb.domestic) expect(pending.body.rows.map((r: any) => r.awbNo)).not.toContain(awb.domestic);

    const bad = await h.api('put', `/customs/shipments/${awb.goods}`).send({ ...csbV, adCode: '' });
    expect(bad.status, JSON.stringify(bad.body)).toBe(200);
    expect(bad.body.entry.status).toBe('DRAFT');
    expect(bad.body.checks.map((c: any) => c.field)).toContain('adCode');

    const wrongWay = await h.api('put', `/customs/shipments/${awb.goods}`).send({ ...csbV, form: 'CBE_XIII' });
    expect(wrongWay.status).toBe(400);

    const ok = await h.api('put', `/customs/shipments/${awb.goods}`).send(csbV);
    expect(ok.body.entry).toMatchObject({ status: 'READY', valueInr: 8500, iec: 'ABCDE1234F' });
    expect(ok.body.items[0]).toMatchObject({ hsCode: '62052000', unit: 'PCS', quantity: 4 });
    expect(ok.body.checks).toEqual([]);

    const docs = await h.api('put', `/customs/shipments/${awb.docs}`).send({ form: 'CSB_III', currency: 'USD', exchangeRate: 85, invoiceValueFc: 0, taxStatus: 'NOT_APPLICABLE', items: [] });
    expect(docs.body.entry.status).toBe('READY');
    const ready = await h.api('get', '/customs/entries?tab=ready');
    expect(ready.body.counts.ready).toBe(2);
  });

  it('batches ready AWBs, exports ECCS CSV and prints', async () => {
    const notReady = await h.api('post', '/customs/batches').send({ direction: 'IMPORT', awbs: [awb.goods] });
    expect(notReady.status).toBe(400);
    const b = await h.api('post', '/customs/batches').send({ direction: 'EXPORT', awbs: [awb.goods, awb.docs], mawbNo: '176-12345675', flightNo: 'ek511', flightDate: '2026-12-21', port: 'indel4' });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body.batchNo).toMatch(/^CSBB\d{6}$/);
    expect(b.body.entries).toHaveLength(2);
    ids.batch = b.body.id;
    const again = await h.api('post', '/customs/batches').send({ direction: 'EXPORT', awbs: [awb.goods] });
    expect(again.status).toBe(400);

    const csv = await h.api('get', `/customs/batches/${ids.batch}/eccs.csv`);
    expect(csv.status).toBe(200);
    const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines).toHaveLength(3); // header + 1 item + 1 documents row
    expect(lines[0]).toContain('"HS Code (CTH)"');
    const goodsLine = lines.find((l: string) => l.includes(awb.goods))!;
    expect(goodsLine).toContain('"CSB-V"');
    expect(goodsLine).toContain('"62052000"');
    expect(goodsLine).toContain('"EK511"');

    const html = await h.api('get', `/customs/batches/${ids.batch}/print`);
    expect(html.text).toContain('Courier Shipping Bill – V');
    expect(html.text).toContain('Courier Shipping Bill – III');
  });

  it('files, holds and clears; filed entries are locked', async () => {
    const filed = await h.api('post', `/customs/batches/${ids.batch}/filed`).send({ refs: [{ awbNo: awb.goods, filedRef: 'CSB5-0001' }], filedRef: 'CSB3-0001' });
    expect(filed.status, JSON.stringify(filed.body)).toBe(201);
    expect(filed.body.status).toBe('FILED');
    const goods = filed.body.entries.find((e: any) => e.shipment.awbNo === awb.goods);
    expect(goods).toMatchObject({ status: 'FILED', filedRef: 'CSB5-0001' });

    expect((await h.api('put', `/customs/shipments/${awb.goods}`).send(csbV)).status).toBe(400);
    expect((await h.api('delete', `/customs/batches/${ids.batch}/entries/${goods.id}`)).status).toBe(400);

    expect((await h.api('post', `/customs/entries/${goods.id}/status`).send({ status: 'HELD' })).status).toBe(400); // needs reason
    expect((await h.api('post', `/customs/entries/${goods.id}/status`).send({ status: 'HELD', reason: 'Invoice copy needed' })).status).toBe(201);
    expect((await h.api('get', '/customs/entries?tab=held')).body.rows[0].customs.holdReason).toBe('Invoice copy needed');

    for (const e of filed.body.entries) expect((await h.api('post', `/customs/entries/${e.id}/status`).send({ status: 'CLEARED' })).status).toBe(201);
    expect((await h.api('get', `/customs/batches/${ids.batch}`)).body.status).toBe('CLEARED');
    const print = await h.api('get', `/customs/shipments/${awb.goods}/print`);
    expect(print.text).toContain('CSB5-0001');
  });

  it('respects permissions', async () => {
    const billing = await h.userWithRole('Billing', 'billing.customs@test.local');
    expect((await h.api('get', '/customs/entries', billing.token)).status).toBe(403);
    const ops = await h.userWithRole('Operation', 'ops.customs@test.local');
    expect((await h.api('get', '/customs/entries', ops.token)).status).toBe(200);
    expect((await h.api('get', `/customs/batches/${ids.batch}/eccs.csv`, ops.token)).status).toBe(403);
  });
});
