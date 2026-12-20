/**
 * ITD Accounts gaps: opening balances, refunds, bank accounts / transfer / ledger,
 * vendor credit & debit notes, vendor outstanding.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('Finance: opening, refund, bank, vendor notes (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let co: any;
  let cust: any;
  let vendor: any;
  const bank: Record<string, string> = {};

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    co = (await h.api('get', '/companies')).body[0];
    cust = (await h.api('get', '/customers')).body.items[0];
    vendor = (await h.api('get', '/vendors')).body[0];
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('opening balances go into customer and vendor ledgers', async () => {
    const o = await h.api('post', '/opening-balances').send({ party: 'CUSTOMER', customerId: cust.id, companyId: co.id, amount: 5000, asOf: '2026-04-01', notes: 'From ITD' });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect((await h.api('post', '/opening-balances').send({ party: 'CUSTOMER', customerId: cust.id, companyId: co.id, amount: 10, asOf: '2026-04-01' })).status).toBe(400);
    const led = await h.api('get', `/accounts/customers/${cust.id}/ledger`);
    expect(led.status).toBe(200);
    expect(led.body.rows[0]).toMatchObject({ type: 'OPENING' });
    expect(Number(led.body.closing)).toBeGreaterThanOrEqual(5000);

    const imp = await h.api('post', '/opening-balances/import').send({ csv: `party,code,amount,date,company\nvendor,${vendor.code},12000,2026-04-01,${co.code}\ncustomer,NOPE,1,2026-04-01,${co.code}` });
    expect(imp.body).toMatchObject({ rows: 2, saved: 1 });
    expect(imp.body.errors[0].error).toMatch(/NOPE not found/);
    const vled = await h.api('get', `/vendors/${vendor.id}/ledger`);
    expect(Number(vled.body.payable)).toBe(12000);
    const list = await h.api('get', '/opening-balances?party=VENDOR');
    expect(list.body[0].party_.code).toBe(vendor.code);
  });

  it('vendor debit / credit notes change what we owe', async () => {
    const dn = await h.api('post', '/vendor-notes').send({ kind: 'DEBIT', vendorId: vendor.id, companyId: co.id, noteDate: '2026-12-01', reason: 'Weight difference', taxableAmount: 1000, gstRate: 18 });
    expect(dn.status, JSON.stringify(dn.body)).toBe(201);
    expect(dn.body).toMatchObject({ total: '1180', igst: '180' });
    const cn = await h.api('post', '/vendor-notes').send({ kind: 'CREDIT', vendorId: vendor.id, companyId: co.id, noteDate: '2026-12-02', reason: 'Extra charge', taxableAmount: 100, gstRate: 18, taxType: 'CGST_SGST' });
    expect(cn.body).toMatchObject({ cgst: '9', sgst: '9', total: '118' });
    const vled = await h.api('get', `/vendors/${vendor.id}/ledger`);
    expect(Number(vled.body.payable)).toBe(12000 - 1180 + 118);
    const out = await h.api('get', '/vendor-outstanding');
    expect(Number(out.body.rows.find((r: any) => r.vendor.id === vendor.id).payable)).toBe(12000 - 1180 + 118);
    await h.api('post', `/vendor-notes/${cn.body.id}/cancel`).send({ reason: 'Wrong entry' });
    expect(Number((await h.api('get', `/vendors/${vendor.id}/ledger`)).body.payable)).toBe(12000 - 1180);
  });

  it('bank accounts, receipts into a bank, transfer, refund and bank ledger', async () => {
    const a = await h.api('post', '/bank-accounts').send({ companyId: co.id, name: 'HDFC current', accountNo: '50200011112222', ifsc: 'HDFC0000001', openingBalance: 100000, openingDate: '2026-04-01' });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    bank.hdfc = a.body.id;
    bank.cash = (await h.api('post', '/bank-accounts').send({ companyId: co.id, name: 'Cash in hand', accountNo: 'CASH', openingBalance: 0, openingDate: '2026-04-01' })).body.id;

    const r = await h.api('post', '/receipts').send({ customerId: cust.id, companyId: co.id, receiptDate: '2026-12-05', amount: 2000, mode: 'NEFT', bankAccountId: bank.hdfc, allocations: [] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const t = await h.api('post', '/bank-transfers').send({ companyId: co.id, fromAccountId: bank.hdfc, toAccountId: bank.cash, amount: 500, transferDate: '2026-12-06' });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    expect((await h.api('post', '/bank-transfers').send({ companyId: co.id, fromAccountId: bank.cash, toAccountId: bank.cash, amount: 1, transferDate: '2026-12-06' })).status).toBe(400);
    const rf = await h.api('post', '/refunds').send({ customerId: cust.id, companyId: co.id, bankAccountId: bank.hdfc, amount: 300, refundDate: '2026-12-07', mode: 'NEFT' });
    expect(rf.status, JSON.stringify(rf.body)).toBe(201);

    const led = await h.api('get', `/bank-accounts/${bank.hdfc}/ledger`);
    expect(led.body.rows.map((x: any) => x.type)).toEqual(['OPENING', 'RECEIPT', 'TRANSFER_OUT', 'REFUND']);
    expect(Number(led.body.closing)).toBe(100000 + 2000 - 500 - 300);
    const accounts = await h.api('get', '/bank-accounts');
    expect(Number(accounts.body.find((x: any) => x.id === bank.cash).balance)).toBe(500);

    // The refund is a debit in the customer ledger.
    const cled = await h.api('get', `/accounts/customers/${cust.id}/ledger`);
    expect(cled.body.rows.some((x: any) => x.type === 'REFUND' && Number(x.debit) === 300)).toBe(true);
  });

  it('keeps vendor and finance pages behind permissions', async () => {
    const clerk = await h.userWithRole('Data Entry', 'fin.clerk@test.local');
    expect((await h.api('get', '/bank-accounts', clerk.token)).status).toBe(403);
    expect((await h.api('post', '/refunds', clerk.token).send({})).status).toBe(403);
  });
});
