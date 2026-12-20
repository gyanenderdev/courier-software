/**
 * Online wallet recharge from the portal: test gateway end to end, and the
 * Razorpay path against a local stand-in for its Orders API (signature checks,
 * webhook, money added once).
 */
import { INestApplication } from '@nestjs/common';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';
import { hmac, RazorpayGateway } from '../src/wallet/gateway';
import { OnlinePaymentsService } from '../src/wallet/online';

const run = TEST_DB ? describe : describe.skip;
const n = (v: unknown) => Number(v);

run('online wallet recharge (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let portal: string;
  let fake: Server;
  let orders = 0;
  const ids: Record<string, string> = {};
  const balance = async () => n((await h.api('get', `/wallets/${ids.customer}`)).body.balance);

  beforeAll(async () => {
    process.env.PAYMENT_TEST_MODE = 'true';
    delete process.env.RAZORPAY_KEY_ID;
    h = await bootTestApp();
    app = h.app;
    ids.customer = (await h.api('get', '/customers')).body.items[0].id;
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Rahul', email: 'pay.portal@demo.test', password: 'portal-pass-123' });
    portal = await h.login('pay.portal@demo.test', 'portal-pass-123');
    fake = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const ok = req.headers.authorization === 'Basic ' + Buffer.from('rzp_test_key:rzp_secret').toString('base64');
        res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(ok ? { id: `order_${++orders}`, amount: JSON.parse(body).amount } : { error: { description: 'Authentication failed' } }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  }, 120_000);

  afterAll(async () => {
    delete process.env.PAYMENT_TEST_MODE;
    fake?.close();
    await app?.close();
  });

  it('needs the wallet switched on', async () => {
    expect((await h.api('get', '/portal/wallet/topup', portal)).body).toMatchObject({ enabled: true, testMode: true, gateway: 'test' });
    expect((await h.api('post', '/portal/wallet/topup', portal).send({ amount: 500 })).status).toBe(400);
    await h.api('put', `/wallets/${ids.customer}/settings`).send({ walletEnabled: true, walletLowAlert: 0 });
    expect((await h.api('post', '/portal/wallet/topup', portal).send({ amount: 50 })).status).toBe(400); // below minimum
  });

  it('test gateway: pay, verify, money added once, receipt made', async () => {
    const o = await h.api('post', '/portal/wallet/topup', portal).send({ amount: 2500 });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect(o.body).toMatchObject({ gateway: 'test', keyId: null, amountPaise: 250000 });
    // A wrong signature is refused and marks the payment failed.
    const bad = await h.api('post', '/portal/wallet/topup/verify', portal).send({ orderId: o.body.orderId, paymentId: 'test_pay_x1', signature: 'f'.repeat(64) });
    expect(bad.status).toBe(400);
    const pay = (await h.api('post', `/portal/wallet/topup/${o.body.orderId}/test-pay`, portal)).body;
    const v = await h.api('post', '/portal/wallet/topup/verify', portal).send(pay);
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    expect(v.body).toMatchObject({ status: 'PAID', alreadyAdded: false });
    expect(n(v.body.balance)).toBe(2500);
    const again = await h.api('post', '/portal/wallet/topup/verify', portal).send(pay);
    expect(again.body).toMatchObject({ status: 'PAID', alreadyAdded: true });
    expect(await balance()).toBe(2500);
    const st = (await h.api('get', `/wallets/${ids.customer}`)).body;
    expect(st.entries.at(-1)).toMatchObject({ type: 'RECHARGE' });
    expect(st.entries.at(-1).remarks).toMatch(/Online \(test\)/);
    const receipts = (await h.api('get', '/receipts')).body;
    expect((receipts.items ?? receipts).some((r: any) => r.reference === pay.paymentId)).toBe(true);
    const hist = (await h.api('get', '/portal/wallet/topup/history', portal)).body;
    expect(hist[0]).toMatchObject({ status: 'PAID', orderId: o.body.orderId });
  });

  it('only the owner can pay or verify an order; staff see the list', async () => {
    const o = await h.api('post', '/portal/wallet/topup', portal).send({ amount: 300 });
    expect((await h.api('post', `/portal/wallet/topup/${o.body.orderId}/test-pay`)).status).toBe(403); // staff login
    expect((await h.api('post', '/portal/wallet/topup/failed', portal).send({ orderId: o.body.orderId, reason: 'Closed the payment screen' })).body.updated).toBe(1);
    const list = (await h.api('get', `/online-payments?customerId=${ids.customer}`)).body;
    expect(list.map((x: any) => x.status)).toEqual(expect.arrayContaining(['PAID', 'FAILED']));
    expect((await h.api('get', '/online-payments', portal)).status).toBe(403);
  });

  it('Razorpay: order with key auth, checkout signature, webhook adds money once', async () => {
    const svc = app.get(OnlinePaymentsService);
    const port = (fake.address() as AddressInfo).port;
    svc.gateway = new RazorpayGateway('rzp_test_key', 'rzp_secret', 'whsec_1', `http://127.0.0.1:${port}`);
    const start = await balance();

    const o = await h.api('post', '/portal/wallet/topup', portal).send({ amount: 1000 });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect(o.body).toMatchObject({ gateway: 'razorpay', keyId: 'rzp_test_key', amountPaise: 100000 });
    expect(JSON.stringify(o.body)).not.toContain('rzp_secret');
    expect((await h.api('post', `/portal/wallet/topup/${o.body.orderId}/test-pay`, portal)).status).toBe(403);
    const sig = hmac('rzp_secret', `${o.body.orderId}|pay_A1`);
    expect((await h.api('post', '/portal/wallet/topup/verify', portal).send({ orderId: o.body.orderId, paymentId: 'pay_A1', signature: sig })).body.status).toBe('PAID');
    expect(await balance()).toBe(start + 1000);

    // Webhook for the same payment: no double credit.
    const event = (orderId: string, payId: string, paise: number, name = 'payment.captured') => JSON.stringify({ event: name, payload: { payment: { entity: { id: payId, order_id: orderId, amount: paise, status: 'captured' } } } });
    const send = (raw: string, secret = 'whsec_1') => h.http.post('/api/payments/razorpay/webhook').set('Content-Type', 'application/json').set('X-Razorpay-Signature', hmac(secret, raw)).send(raw);
    expect((await send(event(o.body.orderId, 'pay_A1', 100000))).status).toBe(200);
    expect(await balance()).toBe(start + 1000);

    // Customer closed the browser before the checkout answered: the webhook alone adds the money.
    const o2 = await h.api('post', '/portal/wallet/topup', portal).send({ amount: 750 });
    expect((await send(event(o2.body.orderId, 'pay_B2', 75000), 'wrong')).status).toBe(400);
    expect((await send(event(o2.body.orderId, 'pay_B2', 1))).status).toBe(400); // amount mismatch
    expect((await send(event(o2.body.orderId, 'pay_B2', 75000))).status).toBe(200);
    expect(await balance()).toBe(start + 1750);
  });
});
