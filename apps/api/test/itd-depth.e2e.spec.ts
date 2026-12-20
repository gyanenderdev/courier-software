/** ITD form depth: service per-piece limits, charge master switches and default charges, partial updates keep fields. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('ITD form depth (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown> = {}) =>
    h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, contents: 'Shirts', ...extra });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('service limits per piece, max pieces, max box side, and the skip switch', async () => {
    const r = await h.api('put', `/services/${ids.service}/settings`).send({ maxActualWtPerPcs: 20, maxPiecesPerAwb: 3, maxDimPerLine: 120 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const heavy = await book({ boxes: [{ length: 30, breadth: 30, height: 30, weight: 25 }] });
    expect(heavy.status).toBe(400);
    expect(heavy.body.message).toContain('at most 20 kg');
    const long = await book({ boxes: [{ length: 150, breadth: 30, height: 30, weight: 5 }] });
    expect(long.body.message).toContain('120 cm');
    expect((await book({ boxes: [{ length: 10, breadth: 10, height: 10, weight: 2, count: 4 }] })).body.message).toContain('at most 3 pieces');
    await h.api('put', `/services/${ids.service}/settings`).send({ maxActualWtPerPcs: 20, skipLimitChecks: true });
    expect((await book({ boxes: [{ length: 30, breadth: 30, height: 30, weight: 25 }] })).status).toBe(201);
    await h.api('put', `/services/${ids.service}/settings`).send({});
  });

  it('charge master keeps every ITD switch, a PATCH of one field leaves the rest, default charges go on new AWBs', async () => {
    const c = await h.api('post', '/charge-master').send({ code: 'DEFDOC', name: 'Documentation', basis: 'FIXED', defaultAmount: 75, sac: '996812', isDefault: true, hideInInvoice: true, applyFscPurchase: true });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const off = await h.api('patch', `/charge-master/${c.body.id}`).send({ active: false });
    expect(off.body).toMatchObject({ active: false, isDefault: true, hideInInvoice: true, applyFscPurchase: true, sac: '996812' });
    await h.api('patch', `/charge-master/${c.body.id}`).send({ active: true });
    const s = await book({ actualWeight: 2 });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const full = (await h.api('get', `/shipments/${s.body.id}`)).body;
    const lines = (full.rateBreakup?.sale?.charges ?? full.rateBreakup?.charges ?? []) as any[];
    expect(JSON.stringify(full.rateBreakup)).toContain('DEFDOC');
    expect(lines.length === 0 || lines.some((x) => x.code === 'DEFDOC')).toBe(true);
    await h.api('patch', `/charge-master/${c.body.id}`).send({ active: false });
  });

  it('purchase invoice: ITD header fields and item grid set the amounts', async () => {
    const [vendors, companies] = await Promise.all([h.api('get', '/vendors'), h.api('get', '/companies')]);
    const r = await h.api('post', '/purchase-bills').send({
      vendorId: vendors.body[0].id, companyId: companies.body[0].id, billNo: 'AIR-INV-9', billDate: '2026-12-10', taxableAmount: 0,
      mawbNo: '176-11112222', portOfDeparture: 'DEL', portOfArrival: 'SYD', jobNo: 'JOB-77', grossWeight: 120.5, subAgent: 'Atlas',
      items: [
        { mawb: '176-11112222', description: 'Air freight', weight: 100, unitRate: 85, gstType: 'IGST', taxPercent: 18 },
        { description: 'Terminal handling', rate: 1000, gstType: 'CGST_SGST', taxPercent: 18 },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const bill = (await h.api('get', `/purchase-bills/${r.body.id}`)).body;
    expect(Number(bill.taxableAmount)).toBe(9500);
    expect(Number(bill.gstAmount)).toBe(1710);
    expect(bill.items[1]).toMatchObject({ cgst: 90, sgst: 90, total: 1180 });
    expect(bill).toMatchObject({ mawbNo: '176-11112222', portOfArrival: 'SYD', jobNo: 'JOB-77' });
    expect((await h.api('get', '/purchase-bills?q=job-77')).body.map((b: any) => b.billNo)).toEqual(['AIR-INV-9']);
  });

  it('pincode master keeps district, zones and branding', async () => {
    const r = await h.api('put', '/pincodes').send({ pincode: '110099', city: 'Delhi', district: 'South', zoneCodes: 'N1', brandingPickup: true });
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    const list = await h.api('get', '/pincodes?q=110099');
    const row = (list.body.items ?? list.body).find((p: any) => p.pincode === '110099');
    expect(row).toMatchObject({ district: 'South', zoneCodes: 'N1', brandingPickup: true, brandingDelivery: false });
  });
  it('receipt deduction and round off count in the ledger; a note can be against one AWB with a category', async () => {
    const companies = await h.api('get', '/companies');
    const r = await h.api('post', '/receipts').send({
      customerId: ids.customer, companyId: companies.body[0].id, receiptDate: '2026-12-11', amount: 1000, tdsAmount: 20,
      deductionAmount: 15, roundOff: 0.5, mode: 'CHEQUE', reference: '000123', chequeDate: '2026-12-10', against: 'OPENING_BALANCE', allocations: [],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const led = await h.api('get', `/accounts/customers/${ids.customer}/ledger`);
    const row = led.body.rows.find((x: any) => x.type === 'RECEIPT' && x.narration?.includes('deduction'));
    expect(Number(row.credit)).toBe(1035.5);
    const s = await book({ actualWeight: 1 });
    const n = await h.api('post', '/notes').send({ kind: 'CREDIT', customerId: ids.customer, companyId: companies.body[0].id, noteDate: '2026-12-12', reason: 'Rate diff', category: 'Rate difference', awbNo: s.body.awbNo, taxableAmount: 100, gstRate: 18 });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    const bad = await h.api('post', '/notes').send({ kind: 'CREDIT', customerId: ids.customer, companyId: companies.body[0].id, noteDate: '2026-12-12', reason: 'x', awbNo: 'NOPE999', taxableAmount: 10, gstRate: 18 });
    expect(bad.status).toBe(400);
  });
});
