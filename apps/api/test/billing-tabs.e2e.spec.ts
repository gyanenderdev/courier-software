/**
 * Sales billing (charge master, manual freight, FSC off, discount, charges
 * outside GST, reverse total) and purchase billing (actual vendor cost from
 * manual entry, CSV import and vendor bills; AWB-wise profit, weight
 * difference and purchase unbilled reports).
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // IST date
const n = (v: unknown) => Number(v);

run('sales and purchase billing (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let clerk: string;
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown> = {}, token?: string) =>
    h.api('post', '/shipments', token).send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1, ...extra });
  const sales = (id: string, b: Record<string, unknown>, token?: string) => h.api('put', `/shipments/${id}/sales-billing`, token).send(b);

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.vendor = svc.vendorId;
    ids.company = companies.body[0].id;
    ids.series = companies.body[0].series[0].id;
    clerk = (await h.userWithRole('Data Entry', 'billtabs.clerk@test.local')).token;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('seeds the charge master and lets staff add charges', async () => {
    const list = await h.api('get', '/charge-master', clerk);
    expect(list.status).toBe(200);
    const duty = list.body.find((c: any) => c.code === 'DUTY');
    expect(duty).toMatchObject({ taxable: false });
    expect(list.body.find((c: any) => c.code === 'ODA')).toMatchObject({ applyFsc: true, taxable: true });

    expect((await h.api('post', '/charge-master', clerk).send({ code: 'xyz', name: 'X' })).status).toBe(403);
    const c = await h.api('post', '/charge-master').send({ code: 'gift', name: 'Gift wrap', defaultAmount: 40 });
    expect(c.status).toBe(201);
    expect(c.body.code).toBe('GIFT');
    expect((await h.api('post', '/charge-master').send({ code: 'GIFT', name: 'again' })).status).toBe(400);
    expect((await h.api('patch', `/charge-master/${c.body.id}`).send({ active: false })).body.active).toBe(false);
    expect((await h.api('post', '/charge-master/load-defaults')).body.added).toBe(0);
  });

  it('changes freight, FSC, charges and discount; only with awb.sales:edit', async () => {
    const s = (await book()).body;
    ids.awb = s.id;
    const contractFreight = n(s.freight);
    expect(contractFreight).toBeGreaterThan(0);
    expect(n(s.discount)).toBe(0);

    expect((await sales(s.id, { freight: 100 }, clerk)).status).toBe(403);

    let r = await sales(s.id, { freight: 1000, fscPercent: 0 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ freight: '1000', fuelSurcharge: '0', taxableAmount: '1000' });
    expect(r.body.salesOverride).toMatchObject({ freight: 1000, fscPercent: 0 });

    r = await sales(s.id, {
      freight: 1000, fscPercent: 10, discountPercent: 10,
      charges: [{ code: 'ODA', name: 'ODA', amount: 200, applyFsc: true }, { code: 'DUTY', name: 'Duty', amount: 500, taxable: false }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // FSC on freight + ODA = 120; discount 10% of freight = 100; duty outside GST
    expect(n(r.body.fuelSurcharge)).toBe(120);
    expect(n(r.body.discount)).toBe(100);
    expect(n(r.body.taxableAmount)).toBe(1000 + 120 + 200 - 100);
    expect(n(r.body.nonTaxableAmount)).toBe(500);
    expect(n(r.body.otherCharges)).toBe(700);

    expect((await sales(s.id, { discountAmount: 99999 })).status).toBe(400);
  });

  it('works freight back from the grand total and refuses a total below the charges', async () => {
    const r = await sales(ids.awb, { grandTotal: 2000, charges: [{ code: 'DUTY', name: 'Duty', amount: 200, taxable: false }], fscPercent: 0 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(n(r.body.taxableAmount)).toBeCloseTo((2000 - 200) / 1.18, 1);
    expect(n(r.body.rateBreakup.billing.grandTotal)).toBeCloseTo(2000, 2);

    const low = await sales(ids.awb, { grandTotal: 100, charges: [{ code: 'DUTY', name: 'Duty', amount: 200, taxable: false }] });
    expect(low.status).toBe(400);
    expect(low.body.message).toMatch(/too low/);
  });

  it('keeps manual billing when the weight changes, and resets to the contract', async () => {
    await sales(ids.awb, { freight: 750 });
    const u = await h.api('patch', `/shipments/${ids.awb}`).send({ actualWeight: 3 });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    expect(n(u.body.freight)).toBe(750);
    expect(n(u.body.chargeableWeight)).toBe(3);

    const reset = await h.api('delete', `/shipments/${ids.awb}/sales-billing`);
    expect(reset.status).toBe(200);
    expect(reset.body.salesOverride).toBeNull();
    expect(n(reset.body.freight)).not.toBe(750);
  });

  it('sales billing at booking time needs the permission', async () => {
    expect((await book({ salesBilling: { freight: 10 } }, clerk)).status).toBe(403);
    const s = await book({ salesBilling: { freight: 500, fscPercent: 0, charges: [{ code: 'DUTY', name: 'Duty', amount: 50, taxable: false }] } });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body).toMatchObject({ freight: '500', taxableAmount: '500', nonTaxableAmount: '50' });
    ids.awb2 = s.body.id;
  });

  it('invoice adds charges outside GST after tax and locks sales billing', async () => {
    const pv = await h.api('post', '/invoices/preview').send({ customerId: ids.customer, from: today(), to: today() });
    expect(pv.status).toBe(201);
    const taxable = n(pv.body.taxableAmount);
    const nonTax = n(pv.body.nonTaxableAmount);
    expect(nonTax).toBe(50);
    const gst = n(pv.body.cgst) + n(pv.body.sgst) + n(pv.body.igst);
    expect(n(pv.body.total)).toBeCloseTo(taxable + gst + nonTax, 2);

    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, seriesId: ids.series, from: today(), to: today() });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    expect(n(inv.body.nonTaxableAmount)).toBe(50);
    const locked = await sales(ids.awb2, { freight: 1 });
    expect(locked.status).toBe(400);
    expect(locked.body.message).toMatch(/invoiced/);
    await h.api('post', `/invoices/${inv.body.id}/cancel`).send({ reason: 'test re-run' });
  });

  it('stores actual vendor cost by hand and hides it from staff without vendor rights', async () => {
    const s = (await book()).body;
    ids.cost1 = s.id;
    ids.cost1No = s.awbNo;
    const r = await h.api('put', `/shipments/${s.id}/vendor-cost`).send({ vendorWeight: 1.5, charges: [{ name: 'Freight', amount: 900 }, { name: 'FSC', amount: 100 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ vendorCost: '1000', vendorCostSource: 'MANUAL' });
    const asClerk = await h.api('get', `/shipments/${s.id}`, clerk);
    expect(asClerk.body.vendorCost).toBeUndefined();
    expect(asClerk.body.purchaseAmount).toBeUndefined();
  });

  it('imports vendor costs from CSV (dry run first)', async () => {
    const s = (await book()).body;
    ids.cost2 = s.id;
    ids.cost2No = s.awbNo;
    const csv = ['awb,weight,freight,fsc,other', `${s.awbNo},2,800,80,20`, 'NOPE1,1,10,0,0'].join('\n');
    const dry = await h.api('post', '/purchase/vendor-costs/import').send({ csv, dryRun: true });
    expect(dry.status, JSON.stringify(dry.body)).toBe(201);
    expect(dry.body).toMatchObject({ ok: 1, failed: 1 });
    expect((await h.api('get', `/shipments/${s.id}`)).body.vendorCost).toBeNull();
    await h.api('post', '/purchase/vendor-costs/import').send({ csv });
    expect((await h.api('get', `/shipments/${s.id}`)).body).toMatchObject({ vendorCost: '900', vendorCostSource: 'IMPORT', vendorWeight: '2' });
  });

  it('a vendor bill sets the actual cost; cancelling it puts it back', async () => {
    const s = (await book()).body;
    ids.cost3 = s.id;
    const unbilledBefore = await h.api('get', '/reports/purchase-unbilled');
    expect(unbilledBefore.body.rows.map((r: any) => r.awbNo)).toContain(s.awbNo);

    const bill = await h.api('post', '/purchase-bills').send({
      vendorId: ids.vendor, companyId: ids.company, billNo: 'BT/1', billDate: today(), taxableAmount: 5000, gstAmount: 0,
      linesCsv: ['awb,weight,amount', `${s.awbNo},4,5000`].join('\n'),
    });
    expect(bill.status, JSON.stringify(bill.body)).toBe(201);
    expect((await h.api('get', `/shipments/${s.id}`)).body).toMatchObject({ vendorCost: '5000', vendorCostSource: 'BILL', vendorWeight: '4' });

    const unbilled = await h.api('get', '/reports/purchase-unbilled');
    expect(unbilled.body.rows.map((r: any) => r.awbNo)).not.toContain(s.awbNo);

    const wd = await h.api('get', '/reports/weight-difference');
    expect(wd.status).toBe(200);
    const row = wd.body.rows.find((r: any) => r.awbNo === s.awbNo);
    expect(n(row.diff)).toBeGreaterThan(0);
    expect(wd.body.total.heavier).toBeGreaterThanOrEqual(1);

    const profit = await h.api('get', '/reports/awb-profit?lossOnly=true');
    expect(profit.status).toBe(200);
    expect(profit.body.rows.find((r: any) => r.awbNo === s.awbNo)).toMatchObject({ costFrom: 'BILL' });

    await h.api('post', `/purchase-bills/${bill.body.id}/cancel`).send({ reason: 'wrong bill' });
    expect((await h.api('get', `/shipments/${s.id}`)).body).toMatchObject({ vendorCost: null, vendorCostSource: null });
  });

  it('AWB-wise profit uses actual cost before the rate card, and needs profitability rights', async () => {
    const r = await h.api('get', '/reports/awb-profit');
    expect(r.status).toBe(200);
    const byAwb = Object.fromEntries(r.body.rows.map((x: any) => [x.awbNo, x]));
    expect(byAwb[ids.cost1No]).toMatchObject({ cost: '1000', costFrom: 'MANUAL' });
    expect(byAwb[ids.cost2No]).toMatchObject({ cost: '900', costFrom: 'IMPORT' });
    expect(r.body.total.actual).toBeGreaterThanOrEqual(2);
    expect((await h.api('get', '/reports/awb-profit', clerk)).status).toBe(403);
    const csv = await h.api('get', '/reports/awb-profit.csv');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(ids.cost1No);
  });
});
