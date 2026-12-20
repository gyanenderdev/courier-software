/**
 * Export booking checks from ITD: value confirm by currency, CSB V needs
 * IEC / AD code / GSTIN / LUT or IGST and 8-digit HS codes, e-commerce one
 * piece, declared value from items, CSB form carried into customs, and the
 * commercial invoice print.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('export booking (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const item = { description: 'Cotton shirts', hsCode: '62052000', quantity: 10, unitValue: 40, weight: 2 };
  const book = (extra: Record<string, unknown>) =>
    h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1, currency: 'USD', ...extra });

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

  it('asks to confirm a declared value above the currency limit', async () => {
    const r = await book({ declaredValue: 900 });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'CONFIRM_VALUE' });
    expect((await book({ declaredValue: 800 })).status).toBe(201);
    const ok = await book({ declaredValue: 900, confirmValue: true });
    expect(ok.status).toBe(201);
    // later edits that keep the value do not ask again
    expect((await h.api('patch', `/shipments/${ok.body.id}`).send({ remarks: 'x', actualWeight: 2 })).status).toBe(200);
    expect((await h.api('patch', `/shipments/${ok.body.id}`).send({ declaredValue: 950 })).status).toBe(409);
  });

  it('declared value comes from the items when left empty', async () => {
    const r = await book({ items: [item, { ...item, quantity: 1, unitValue: 5 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(Number(r.body.declaredValue)).toBe(405);
  });

  it('CSB V commercial export needs the customer export KYC', async () => {
    const r = await book({ exportType: 'COMMERCIAL', items: [item] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/IEC/);
    expect(r.body.message).toMatch(/LUT/);
    await h.api('patch', `/customers/${ids.customer}`).send({ iec: 'ABCDE1234F', adCode: '0510005', gstin: '07ABCDE1234F1Z5', lutNo: 'AD070426000001X', lutValidTill: '2099-03-31' });
    expect((await book({ exportType: 'COMMERCIAL', items: [{ ...item, hsCode: '6205' }] })).body.message).toMatch(/8-digit HS/);
    const ok = await book({ exportType: 'COMMERCIAL', incoterm: 'DAP', exportReason: 'Sale', commercialInvoiceNo: 'EXP/1', items: [item] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body).toMatchObject({ csbForm: 'CSB_V', exportType: 'COMMERCIAL', incoterm: 'DAP' });
    ids.exp = ok.body.awbNo;
  });

  it('IGST paid instead of LUT needs IGST on every item', async () => {
    expect((await book({ exportType: 'COMMERCIAL', igstPaid: true, items: [item] })).body.message).toMatch(/IGST amount/);
    const ok = await book({ exportType: 'COMMERCIAL', igstPaid: true, items: [{ ...item, igstRate: 18, igstAmount: 72 }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    ids.igst = ok.body.awbNo;
  });

  it('e-commerce goes as one piece', async () => {
    const r = await book({ exportType: 'ECOMMERCE', items: [item], boxes: [{ length: 10, breadth: 10, height: 10, weight: 1, count: 2 }] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/one piece/);
  });

  it('customs entry starts from the booking (form, invoice no., IGST)', async () => {
    const c = await h.api('get', `/customs/shipments/${ids.exp}`);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.entry).toMatchObject({ form: 'CSB_V', invoiceNo: 'EXP/1', taxStatus: 'LUT' });
    const g = await h.api('get', `/customs/shipments/${ids.igst}`);
    expect(g.body.entry).toMatchObject({ taxStatus: 'IGST_PAID', igstAmount: 72 });
  });

  it('prints the commercial invoice', async () => {
    const r = await h.api('get', `/shipments/${ids.exp}/commercial-invoice`);
    expect(r.status).toBe(200);
    expect(r.text).toContain('COMMERCIAL INVOICE');
    expect(r.text).toContain('62052000');
    expect(r.text).toContain('under LUT');
  });
});
