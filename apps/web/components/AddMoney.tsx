'use client';

import { useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, fmt } from '@/lib/api';

declare global {
  interface Window { Razorpay?: new (opts: Record<string, unknown>) => { open: () => void; on: (ev: string, fn: (r: any) => void) => void } }
}

const QUICK = [1000, 2000, 5000, 10000];

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((ok, bad) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => ok();
    s.onerror = () => bad(new Error('Could not open the payment screen. Check the internet and try again.'));
    document.body.appendChild(s);
  });
}

/** Portal: customer adds money to their wallet online (Razorpay, or the test gateway). */
export default function AddMoney({ onPaid }: { onPaid: () => void }) {
  const info = useApi<any>('/portal/wallet/topup');
  const [amount, setAmount] = useState('');
  const [test, setTest] = useState<any | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const act = useAction();
  const i = info.data;
  if (!i) return null;
  if (!i.enabled) return <div className="panel add-money off"><h2>Add money</h2><p className="muted">Pay us by UPI / NEFT and share the UTR with our office; we add it to your wallet the same day.</p></div>;

  const finish = async (body: { orderId: string; paymentId: string; signature: string }) => {
    const r = await api('/portal/wallet/topup/verify', { body });
    setDone(`₹ ${fmt.money(r.amount)} added. New balance ₹ ${fmt.money(r.balance)}.`);
    setAmount('');
    onPaid();
  };

  const pay = () => act.run(async () => {
    setDone(null);
    const o = await api('/portal/wallet/topup', { body: { amount: Number(amount) } });
    if (o.gateway === 'test') return setTest(o);
    await loadCheckout();
    const rzp = new window.Razorpay!({
      key: o.keyId, order_id: o.orderId, amount: o.amountPaise, currency: o.currency, name: o.name, description: o.description, prefill: o.prefill,
      theme: { color: '#0f5c8c' },
      handler: (r: any) => void act.run(() => finish({ orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature })),
      modal: { ondismiss: () => void api('/portal/wallet/topup/failed', { body: { orderId: o.orderId, reason: 'Closed the payment screen' } }).catch(() => undefined) },
    });
    rzp.on('payment.failed', (r: any) => act.setError(r?.error?.description ?? 'Payment failed. No money was added.'));
    rzp.open();
  });

  const testPay = (ok: boolean) => act.run(async () => {
    const o = test;
    setTest(null);
    if (!ok) {
      await api('/portal/wallet/topup/failed', { body: { orderId: o.orderId, reason: 'Test payment failed' } });
      throw new Error('Payment failed. No money was added.');
    }
    await finish(await api(`/portal/wallet/topup/${o.orderId}/test-pay`, { method: 'POST' }));
  });

  const n = Number(amount);
  const valid = n >= i.min && n <= i.max;
  return (
    <div className="panel add-money">
      <div className="row" style={{ marginBottom: 6 }}><h2 style={{ margin: 0 }}>Add money</h2>{i.testMode && <span className="badge ON_HOLD">TEST MODE · no real money</span>}</div>
      <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label>Amount (₹)<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} placeholder={`${i.min} – ${i.max}`} style={{ width: 160 }} /></label>
        {QUICK.map((q) => <button key={q} type="button" className={`amt-chip ${n === q ? "on" : ""}`} onClick={() => setAmount(String(q))}>₹ {q.toLocaleString('en-IN')}</button>)}
        <div className="spacer" />
        <button className="primary" disabled={act.busy || !valid} onClick={pay}>{act.busy ? 'Please wait…' : `Pay ₹ ${valid ? n.toLocaleString('en-IN') : '…'} online`}</button>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>UPI, cards, net banking and wallets. Money is added to your balance as soon as the payment goes through, and a receipt is made.</p>
      <ErrorBox error={act.error} />
      {done && <div className="notice" style={{ marginTop: 8 }}>{done}</div>}
      {test && (
        <div className="modal-back">
          <div className="modal">
            <h2>Test payment</h2>
            <p>₹ {fmt.money(test.amount)} · {test.description}</p>
            <p className="muted" style={{ fontSize: 12 }}>This is the test gateway. When Razorpay keys are added, the real payment screen opens here.</p>
            <div className="row" style={{ gap: 8 }}><button className="primary" onClick={() => testPay(true)}>Pay (test)</button><button onClick={() => testPay(false)}>Fail payment</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
