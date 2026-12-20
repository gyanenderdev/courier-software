import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Online payment gateway for wallet top-ups. Razorpay when its keys are in
 * the environment; otherwise a built-in test gateway so the whole flow can be
 * tried without real money. Keys come only from env, never from the database.
 */
export interface GatewayOrder {
  gateway: 'razorpay' | 'test';
  orderId: string;
  /** public key for the checkout screen (Razorpay key id); never the secret */
  keyId: string | null;
  amountPaise: number;
  currency: 'INR';
}

export interface Gateway {
  name: 'razorpay' | 'test';
  createOrder(amountPaise: number, receipt: string, notes: Record<string, string>): Promise<GatewayOrder>;
  /** Checks the signature the checkout returns after payment. */
  verifyPayment(orderId: string, paymentId: string, signature: string): boolean;
  /** Checks a webhook call: signature over the raw request body. */
  verifyWebhook(rawBody: Buffer, signature: string): boolean;
}

export const hmac = (secret: string, data: string | Buffer) => createHmac('sha256', secret).update(data).digest('hex');

function sameHex(a: string, b: string) {
  const x = Buffer.from(a ?? '', 'utf8');
  const y = Buffer.from(b ?? '', 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

export class RazorpayGateway implements Gateway {
  name = 'razorpay' as const;
  constructor(
    private readonly keyId: string,
    private readonly keySecret: string,
    private readonly webhookSecret: string | undefined,
    private readonly base = process.env.RAZORPAY_API_URL ?? 'https://api.razorpay.com/v1',
  ) {}

  async createOrder(amountPaise: number, receipt: string, notes: Record<string, string>): Promise<GatewayOrder> {
    const res = await fetch(`${this.base}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64') },
      body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; error?: { description?: string } };
    if (!res.ok || !body.id) throw new Error(`Razorpay: ${body.error?.description ?? `order failed (${res.status})`}`);
    return { gateway: 'razorpay', orderId: body.id, keyId: this.keyId, amountPaise, currency: 'INR' };
  }

  verifyPayment(orderId: string, paymentId: string, signature: string) {
    return sameHex(hmac(this.keySecret, `${orderId}|${paymentId}`), signature);
  }

  verifyWebhook(rawBody: Buffer, signature: string) {
    return !!this.webhookSecret && sameHex(hmac(this.webhookSecret, rawBody), signature);
  }
}

/** Test gateway: no money moves. Signatures use a per-process secret so the flow is still checked end to end. */
export class TestGateway implements Gateway {
  name = 'test' as const;
  constructor(readonly secret = process.env.PAYMENT_TEST_SECRET ?? randomBytes(16).toString('hex')) {}

  async createOrder(amountPaise: number): Promise<GatewayOrder> {
    return { gateway: 'test', orderId: `test_order_${randomBytes(8).toString('hex')}`, keyId: null, amountPaise, currency: 'INR' };
  }

  /** What the test checkout screen gets back from the server to "pay". */
  sign(orderId: string, paymentId: string) {
    return hmac(this.secret, `${orderId}|${paymentId}`);
  }

  verifyPayment(orderId: string, paymentId: string, signature: string) {
    return sameHex(this.sign(orderId, paymentId), signature);
  }

  verifyWebhook() {
    return false;
  }
}

/**
 * Razorpay when its keys are set. The test gateway only when PAYMENT_TEST_MODE=true,
 * so a live server without keys never hands out free wallet money; otherwise null (online recharge off).
 */
export function gatewayFromEnv(env: NodeJS.ProcessEnv = process.env): Gateway | null {
  if (env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) return new RazorpayGateway(env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET, env.RAZORPAY_WEBHOOK_SECRET || undefined);
  if (env.PAYMENT_TEST_MODE === 'true') return new TestGateway();
  return null;
}
