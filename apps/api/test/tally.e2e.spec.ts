/**
 * Tally export: ledger settings, party ledger names, preview, export marks
 * entries so "only new" skips them, re-download, masters file and permissions.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { istDay } from '../src/reports/aggregate';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('tally (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const today = istDay(new Date());
  const day = today; // invoice periods are IST dates
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, vendors, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/vendors'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.vendor = vendors.body.find((v: any) => v.code === 'MOCK').id;
    ids.company = companies.body[0].id;
    const ships = [];
    for (let i = 0; i < 2; i++) ships.push((await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 2 })).body);
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: day, to: day, seriesId: companies.body[0].series[0].id, shipmentIds: ships.map((s) => s.id) });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    ids.invoice = inv.body.id;
    ids.invoiceNo = inv.body.invoiceNo;
    expect((await h.api('post', '/receipts').send({ customerId: ids.customer, receiptDate: day, amount: 900, tdsAmount: 100, mode: 'NEFT', reference: 'UTR9', allocations: [{ invoiceId: ids.invoice, amount: 1000 }] })).status).toBe(201);
    expect((await h.api('post', '/notes').send({ kind: 'CREDIT', customerId: ids.customer, invoiceId: ids.invoice, noteDate: day, taxableAmount: 100, reason: 'Weight correction' })).status).toBe(201);
    expect((await h.api('post', '/purchase-bills').send({ vendorId: ids.vendor, companyId: ids.company, billNo: 'MOCK/T1', billDate: day, taxableAmount: 1000, gstAmount: 180, lines: [] })).status).toBe(201);
    expect((await h.api('post', '/vendor-payments').send({ vendorId: ids.vendor, companyId: ids.company, paymentDate: day, amount: 500, mode: 'CASH' })).status).toBe(201);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('saves ledger settings and party ledger names', async () => {
    const s = await h.api('get', `/tally/settings/${ids.company}`);
    expect(s.status).toBe(200);
    expect(s.body.saved).toBe(false);
    const body = { ...s.body.settings, tallyCompany: 'Demo Cargo (2026-27)', salesLedger: 'Courier Income' };
    const put = await h.api('put', `/tally/settings/${ids.company}`).send(body);
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body).toMatchObject({ saved: true, settings: { salesLedger: 'Courier Income', tallyCompany: 'Demo Cargo (2026-27)' } });
    const parties = await h.api('patch', '/tally/parties').send({ customers: [{ id: ids.customer, tallyLedger: 'Demo Exports (Delhi)' }] });
    expect(parties.status).toBe(200);
    expect(parties.body.customers.find((c: any) => c.id === ids.customer).tallyLedger).toBe('Demo Exports (Delhi)');
  });

  it('previews every voucher kind, balanced', async () => {
    const p = await h.api('get', `/tally/preview?companyId=${ids.company}&from=${today}&to=${today}`);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(Object.fromEntries(Object.entries(p.body.counts).map(([k, v]: any) => [k, v.count]))).toEqual({ invoices: 1, notes: 1, receipts: 1, bills: 1, payments: 1 });
    expect(p.body.issues).toEqual([]);
    const sale = p.body.vouchers.find((v: any) => v.number === ids.invoiceNo);
    expect(sale.party).toBe('Demo Exports (Delhi)');
    expect(sale.lines.map((l: any) => l.ledger)).toContain('Courier Income');
    for (const v of p.body.vouchers) {
      const dr = v.lines.reduce((t: number, l: any) => t + Number(l.debit || 0), 0);
      const cr = v.lines.reduce((t: number, l: any) => t + Number(l.credit || 0), 0);
      expect(dr).toBeCloseTo(cr, 2);
    }
  });

  it('exports once, then only-new is empty; file can be downloaded again', async () => {
    const e = await h.api('post', '/tally/exports').send({ companyId: ids.company, from: today, to: today });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    expect(e.body.vouchers).toBe(5);
    const again = await h.api('post', '/tally/exports').send({ companyId: ids.company, from: today, to: today });
    expect(again.status).toBe(400);
    const all = await h.api('get', `/tally/preview?companyId=${ids.company}&from=${today}&to=${today}&onlyNew=false&kinds=invoices`);
    expect(all.body.counts.invoices.count).toBe(1);
    expect(all.body.counts.receipts.count).toBe(0);

    const list = await h.api('get', '/tally/exports');
    expect(list.body[0]).toMatchObject({ id: e.body.id, company: 'DEMO' });
    const xml = await h.api('get', `/tally/exports/${e.body.id}/download`);
    expect(xml.status).toBe(200);
    expect(xml.headers['content-type']).toContain('application/xml');
    expect(xml.text).toContain('<SVCURRENTCOMPANY>Demo Cargo (2026-27)</SVCURRENTCOMPANY>');
    expect(xml.text).toContain(`<VOUCHERNUMBER>${ids.invoiceNo}</VOUCHERNUMBER>`);
    expect(xml.text).toContain('Demo Exports (Delhi)');

    const masters = await h.api('get', `/tally/masters/${ids.company}`);
    expect(masters.text).toContain('Sundry Debtors');
    expect(masters.text).toContain('Sundry Creditors');
  });

  it('respects permissions', async () => {
    const sales = await h.userWithRole('Sales', 'sales.tally@test.local');
    expect((await h.api('get', `/tally/preview?companyId=${ids.company}&from=${today}&to=${today}`, sales.token)).status).toBe(403);
    expect((await h.api('put', `/tally/settings/${ids.company}`, sales.token).send({})).status).toBe(403);
  });
});
