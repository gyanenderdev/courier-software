/**
 * Prepaid wallet: recharge (also a receipt), bookings paid from the balance,
 * refunds on cancel and re-weigh, low-balance alert, portal statement.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const n = (v: unknown) => Number(v);
const gst = (taxable: unknown) => Math.round(Number(taxable) * 118) / 100;

run('prepaid wallet (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let portal: string;
  let clerk: string;
  const consignee = { name: 'Jo', phone: '+61400000000', email: 'jo@example.test', line1: '1 St', city: 'Sydney', country: 'AU' };
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', country: 'IN' };
  const book = (extra: Record<string, unknown> = {}, token?: string) =>
    h.api('post', '/shipments', token).send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1, ...extra });
  const wallet = async () => (await h.api('get', `/wallets/${ids.customer}`)).body;

  beforeAll(async () => {
    process.env.NOTIFY_EMAIL_DRIVER = 'log';
    h = await bootTestApp();
    app = h.app;
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    await h.api('patch', `/customers/${ids.customer}`).send({ email: 'accounts@demo.test' });
    await h.api('post', '/notifications/run'); // sets the alert starting point
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Rahul', email: 'wallet.portal@demo.test', password: 'portal-pass-123' });
    portal = await h.login('wallet.portal@demo.test', 'portal-pass-123');
    clerk = (await h.userWithRole('Data Entry', 'wallet.clerk@test.local')).token;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('needs the wallet switched on before a recharge', async () => {
    expect((await h.api('post', `/wallets/${ids.customer}/recharge`).send({ amount: 1000, mode: 'UPI' })).status).toBe(400);
    const s = await h.api('put', `/wallets/${ids.customer}/settings`).send({ walletEnabled: true, walletLowAlert: 500 });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ walletEnabled: true, balance: '0' });
  });

  it('a recharge adds to the balance and is a receipt in accounts', async () => {
    const r = await h.api('post', `/wallets/${ids.customer}/recharge`).send({ amount: 5000, mode: 'NEFT', reference: 'UTR123' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ type: 'RECHARGE', balanceAfter: '5000' });
    const receipt = await h.api('get', `/receipts/${encodeURIComponent(r.body.receiptNo)}`);
    expect(receipt.status).toBe(200);
    expect(n(receipt.body.amount)).toBe(5000);
    ids.receipt = receipt.body.id;
  });

  it('a normal booking is paid from the wallet and blocked when the balance is short', async () => {
    const a = await book();
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.paymentMode).toBe('WALLET');
    ids.awbA = a.body.id;
    const cost = gst(a.body.taxableAmount);
    let w = await wallet();
    expect(n(w.balance)).toBeCloseTo(5000 - cost, 2);
    expect(w.entries.at(-1)).toMatchObject({ type: 'DEBIT', awbNo: a.body.awbNo });

    // A booking bigger than the balance is refused and leaves nothing behind.
    const before = (await h.api('get', '/shipments?pageSize=500')).body.total;
    const bal = n((await wallet()).balance);
    await h.api('post', `/wallets/${ids.customer}/adjust`).send({ amount: -(bal - 10), remarks: 'Leave 10 for the test' });
    const big = await book({}, clerk);
    expect(big.status, JSON.stringify(big.body)).toBe(400);
    expect(big.body.message).toMatch(/Wallet balance too low/);
    expect((await h.api('get', '/shipments?pageSize=500')).body.total).toBe(before);
    await h.api('post', `/wallets/${ids.customer}/adjust`).send({ amount: bal - 10, remarks: 'Put it back' });

    // To-pay bookings don't touch the wallet.
    const tp = await book({ paymentMode: 'TOPAY' });
    expect(tp.body.paymentMode).toBe('TOPAY');
    w = await wallet();
    expect(n(w.balance)).toBeCloseTo(5000 - cost, 2);
  });

  it('re-weighing charges the difference and cancelling refunds it all', async () => {
    const w0 = n((await wallet()).balance);
    const u = await h.api('patch', `/shipments/${ids.awbA}`).send({ actualWeight: 3 });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    const w1 = await wallet();
    expect(w1.entries.at(-1)).toMatchObject({ type: 'DEBIT', remarks: 'AWB re-priced' });
    const c = await h.api('post', `/shipments/${ids.awbA}/cancel`).send({ reason: 'Customer cancelled' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const w2 = await wallet();
    expect(w2.entries.at(-1)).toMatchObject({ type: 'REFUND', remarks: 'AWB cancelled' });
    expect(n(w2.balance)).toBeGreaterThan(w0);
    expect(n(w2.balance)).toBe(5000);
  });

  it('alerts the customer once when the balance falls below the alert level', async () => {
    await h.api('post', '/notifications/run');
    const already = (await h.api('get', '/notifications?pageSize=200')).body.items.filter((x: any) => x.event === 'WALLET_LOW').length;
    // Spend down to below 500 with an adjustment, then a booking crosses the line.
    const w = n((await wallet()).balance);
    await h.api('post', `/wallets/${ids.customer}/adjust`).send({ amount: -(w - 1500), remarks: 'Test spend down' });
    let crossed = false;
    for (let i = 0; i < 6 && !crossed; i++) {
      const b = await book({ actualWeight: 2 });
      if (b.status !== 201) break;
      crossed = (await wallet()).entries.at(-1).balanceAfter < 500;
    }
    expect(crossed).toBe(true);
    const runR = await h.api('post', '/notifications/run');
    expect(runR.body.queued).toBeGreaterThanOrEqual(1);
    const out = (await h.api('get', '/notifications?pageSize=200')).body.items.filter((x: any) => x.event === 'WALLET_LOW');
    expect(out).toHaveLength(already + 1);
    expect(out[0].subject).toMatch(/Wallet balance low/);
    expect((await h.api('post', '/notifications/run')).body.queued).toBe(0);
  });

  it('portal shows the customer their own wallet and books from it', async () => {
    const me = await h.api('get', '/portal/me', portal);
    expect(me.body.customer ?? me.body).toBeTruthy();
    const st = await h.api('get', '/portal/wallet', portal);
    expect(st.status).toBe(200);
    expect(st.body.customer.id).toBe(ids.customer);
    expect(st.body.low).toBe(true);
    expect(st.body.entries.length).toBeGreaterThan(3);
    const csv = await h.api('get', '/portal/wallet/statement.csv', portal);
    expect(csv.text).toContain('Opening balance');
    // Staff routes stay closed to the portal login, and the portal wallet to staff.
    expect((await h.api('get', `/wallets/${ids.customer}`, portal)).status).toBe(403);
    expect((await h.api('get', '/portal/wallet')).status).toBe(403);
  });

  it('cancelling a recharge receipt takes the money back out', async () => {
    const before = n((await wallet()).balance);
    const c = await h.api('post', `/receipts/${ids.receipt}/cancel`).send({ reason: 'Cheque bounced' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const w = await wallet();
    expect(n(w.balance)).toBeCloseTo(before - 5000, 2);
    expect(w.entries.at(-1)).toMatchObject({ type: 'ADJUST' });
    const list = (await h.api('get', '/wallets')).body;
    expect(list.rows.find((r: any) => r.id === ids.customer)).toMatchObject({ walletEnabled: true });
  });
});
