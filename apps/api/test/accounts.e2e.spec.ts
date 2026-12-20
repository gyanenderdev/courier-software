/**
 * Phase 3 flows: receipts with TDS and allocation, credit/debit notes,
 * customer ledger + outstanding, credit limit at booking, vendor bill
 * reconciliation and vendor ledger.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // IST date
const n = (v: unknown) => Number(v);

run('accounts (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const ships: any[] = [];
  let invoice: any;

  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (token?: string, weight = 1) =>
    h.api('post', '/shipments', token).send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: weight });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, vendors, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/vendors'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.vendor = vendors.body.find((v: any) => v.code === 'MOCK').id;
    ids.company = companies.body[0].id;
    ids.series = companies.body[0].series[0].id;
    for (let i = 0; i < 4; i++) {
      const r = await book();
      expect(r.status).toBe(201);
      ships.push(r.body);
    }
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today(), to: today(), seriesId: ids.series, shipmentIds: ships.slice(0, 2).map((s) => s.id) });
    expect(inv.status).toBe(201);
    invoice = inv.body;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('takes a receipt with TDS against an invoice and refuses over-allocation', async () => {
    const total = n(invoice.total);
    const over = await h.api('post', '/receipts').send({
      customerId: ids.customer, receiptDate: today(), amount: total, tdsAmount: 10, mode: 'NEFT',
      allocations: [{ invoiceId: invoice.id, amount: total + 10 }],
    });
    expect(over.status).toBe(400);
    expect(over.body.message).toContain('outstanding');

    const r = await h.api('post', '/receipts').send({
      customerId: ids.customer, receiptDate: today(), amount: 900, tdsAmount: 100, mode: 'NEFT', reference: 'UTR123',
      allocations: [{ invoiceId: invoice.id, amount: 1000 }],
    });
    expect(r.status).toBe(201);
    expect(r.body.receiptNo).toMatch(/^RC\/DEMO\/\d{5}$/);
    ids.receipt = r.body.id;

    const o = await h.api('get', `/accounts/customers/${ids.customer}/outstanding`);
    const row = o.body.rows[0];
    expect(n(row.invoices[0].outstanding)).toBeCloseTo(total - 1000, 2);
  });

  it('issues a credit note against the invoice with the same GST treatment, capped at outstanding', async () => {
    const big = await h.api('post', '/notes').send({ kind: 'CREDIT', customerId: ids.customer, invoiceId: invoice.id, noteDate: today(), taxableAmount: 1_000_000, reason: 'test cap' });
    expect(big.status).toBe(400);

    const cn = await h.api('post', '/notes').send({ kind: 'CREDIT', customerId: ids.customer, invoiceId: invoice.id, noteDate: today(), taxableAmount: 100, reason: 'Weight correction' });
    expect(cn.status).toBe(201);
    expect(cn.body.noteNo).toMatch(/^CN\/DEMO\//);
    // Demo customer and company are both in Delhi -> CGST + SGST.
    expect(n(cn.body.cgst)).toBe(9);
    expect(n(cn.body.sgst)).toBe(9);
    expect(n(cn.body.total)).toBe(118);
    ids.cn = cn.body.id;

    const dn = await h.api('post', '/notes').send({ kind: 'DEBIT', customerId: ids.customer, noteDate: today(), taxableAmount: 50, reason: 'Extra handling' });
    expect(dn.status).toBe(201);
    expect(dn.body.noteNo).toMatch(/^DN\/DEMO\//);
  });

  it('shows the ledger with a running balance and blocks invoice cancel while it has receipts', async () => {
    const l = await h.api('get', `/accounts/customers/${ids.customer}/ledger`);
    expect(l.status).toBe(200);
    expect(l.body.rows.map((r: any) => r.type)).toEqual(['INVOICE', 'DEBIT_NOTE', 'CREDIT_NOTE', 'RECEIPT']);
    expect(n(l.body.closing)).toBeCloseTo(n(invoice.total) + 59 - 118 - 1000, 2);

    const csv = await h.api('get', `/accounts/customers/${ids.customer}/ledger.csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('CLOSING');

    expect((await h.api('post', `/invoices/${invoice.id}/cancel`).send({ reason: 'wrong period' })).status).toBe(400);

    const all = await h.api('get', '/accounts/outstanding');
    const row = all.body.rows.find((r: any) => r.customer.id === ids.customer);
    expect(n(row.balance)).toBeCloseTo(n(l.body.closing), 2);
    expect(n(row.unbilled)).toBeGreaterThan(0); // two AWBs not invoiced yet
    expect(n(row.ageing['0-30'])).toBeGreaterThan(0);
  });

  it('cancelling a receipt puts the amount back on the invoice', async () => {
    const before = await h.api('get', `/accounts/customers/${ids.customer}/ledger`);
    const c = await h.api('post', `/receipts/${ids.receipt}/cancel`).send({ reason: 'cheque bounced' });
    expect(c.body.status).toBe('CANCELLED');
    const after = await h.api('get', `/accounts/customers/${ids.customer}/ledger`);
    expect(n(after.body.closing) - n(before.body.closing)).toBeCloseTo(1000, 2);
  });

  it('enforces the credit limit for normal users; managers can override', async () => {
    const entry = await h.userWithRole('Data Entry', 'entry-acc@test.local');
    expect((await h.api('patch', `/customers/${ids.customer}`).send({ creditLimit: 100 })).status).toBe(200);
    const blocked = await book(entry.token);
    expect(blocked.status).toBe(400);
    expect(blocked.body.message).toContain('Credit limit');
    const mgr = await h.userWithRole('Manager', 'mgr-acc@test.local');
    expect((await book(mgr.token)).status).toBe(201);
    expect((await h.api('patch', `/customers/${ids.customer}`).send({ creditLimit: 0 })).status).toBe(200);
    expect((await book(entry.token)).status).toBe(201);
  });

  it('reconciles a vendor bill AWB by AWB', async () => {
    const [a, b] = [ships[0], ships[1]];
    const sa = await h.api('get', `/shipments/${a.id}`);
    const cost = n(sa.body.purchaseAmount);
    expect(cost).toBeGreaterThan(0);
    const csv = ['awb,weight,amount', `${a.awbNo},1,${cost}`, `${b.awbNo},1,${cost + 250}`, 'ZZ999,1,500'].join('\n');
    const bill = await h.api('post', '/purchase-bills').send({
      vendorId: ids.vendor, companyId: ids.company, billNo: 'MOCK/123', billDate: today(), periodFrom: today(), periodTo: today(),
      taxableAmount: cost * 2 + 750, gstAmount: 0, linesCsv: csv,
    });
    expect(bill.status).toBe(201);
    expect(bill.body.lineCount).toBe(3);

    const reco = await h.api('get', `/purchase-bills/${bill.body.id}/reco`);
    expect(reco.status).toBe(200);
    const byRef = Object.fromEntries(reco.body.rows.map((r: any) => [r.ref, r]));
    expect(byRef[a.awbNo].status).toBe('MATCHED');
    expect(byRef[b.awbNo].status).toBe('HIGHER');
    expect(n(byRef[b.awbNo].diff)).toBe(250);
    expect(byRef.ZZ999.status).toBe('NOT_FOUND');
    expect(n(reco.body.overBilled)).toBe(250);
    // The other MOCK AWBs booked today were not on this bill.
    expect(reco.body.notBilled.map((s: any) => s.awbNo)).toContain(ships[2].awbNo);

    // Same AWB on a second bill shows as duplicate.
    const dup = await h.api('post', '/purchase-bills').send({
      vendorId: ids.vendor, companyId: ids.company, billNo: 'MOCK/124', billDate: today(), taxableAmount: cost, lines: [{ ref: a.awbNo, billedAmount: cost }],
    });
    const reco2 = await h.api('get', `/purchase-bills/${dup.body.id}/reco`);
    expect(reco2.body.rows[0]).toMatchObject({ status: 'DUPLICATE', alsoOnBill: 'MOCK/123' });
    expect((await h.api('post', `/purchase-bills/${dup.body.id}/cancel`).send({ reason: 'entered twice' })).body.status).toBe('CANCELLED');

    const pay = await h.api('post', '/vendor-payments').send({ vendorId: ids.vendor, companyId: ids.company, paymentDate: today(), amount: 1000, mode: 'NEFT' });
    expect(pay.status).toBe(201);
    expect(pay.body.paymentNo).toMatch(/^VP\/DEMO\//);
    const vl = await h.api('get', `/vendors/${ids.vendor}/ledger`);
    expect(n(vl.body.payable)).toBeCloseTo(cost * 2 + 750 - 1000, 2);
  });

  it('keeps accounts behind permissions', async () => {
    const ops = await h.userWithRole('Operation', 'ops-acc@test.local');
    expect((await h.api('get', '/receipts', ops.token)).status).toBe(403);
    expect((await h.api('get', '/purchase-bills', ops.token)).status).toBe(403);
    const billing = await h.userWithRole('Billing', 'billing-acc@test.local');
    expect((await h.api('get', '/accounts/outstanding', billing.token)).status).toBe(200);
    expect((await h.api('post', `/notes/${ids.cn}/cancel`, billing.token).send({ reason: 'x-test' })).status).toBe(403); // delete not granted
  });
});
