import { swOn } from '../notifications/switch-map';
import { BadRequestException, Controller, ForbiddenException, Get, Headers, HttpCode, Injectable, Logger, NotFoundException, Param, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { D, money } from '../common/money';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { Gateway, gatewayFromEnv, TestGateway } from './gateway';
import { rechargeWallet } from './ledger';

const MIN = Number(process.env.ONLINE_TOPUP_MIN ?? 100);
const MAX = Number(process.env.ONLINE_TOPUP_MAX ?? 500_000);

const StartInput = z.object({ amount: z.coerce.number().min(MIN, `Minimum ₹${MIN}`).max(MAX, `Maximum ₹${MAX} at a time`) });
const VerifyInput = z.object({ orderId: z.string().min(5).max(80), paymentId: z.string().min(5).max(80), signature: z.string().min(10).max(200) });
const FailInput = z.object({ orderId: z.string().min(5).max(80), reason: z.string().max(300).optional() });
const ListQuery = z.object({ customerId: z.string().optional(), status: z.enum(['CREATED', 'PAID', 'FAILED']).optional() });

/**
 * Customer pays from the portal; the money lands in the wallet once the
 * gateway's signature checks out (from the checkout screen or the webhook,
 * whichever comes first; the other is then a no-op).
 */
@Injectable()
export class OnlinePaymentsService {
  private readonly logger = new Logger('OnlinePayments');
  gateway: Gateway | null = gatewayFromEnv();
  constructor(private readonly prisma: PrismaService) {}

  status() {
    const g = this.gateway;
    return { enabled: !!g, gateway: g?.name ?? null, testMode: g?.name === 'test', min: MIN, max: MAX };
  }

  async gatewayOff(customerId: string) {
    const c = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { settings: true } });
    return swOn(c?.settings, 'disable_payment_gateway');
  }

  private need() {
    if (!this.gateway) throw new ServiceUnavailableException('Online payment is not set up yet. Please pay by UPI / NEFT and share the UTR with our office.');
    return this.gateway;
  }

  async start(user: AuthUser, amount: number) {
    const g = this.need();
    const c = await this.prisma.customer.findUnique({ where: { id: user.customerId! }, include: { billingCompany: { select: { name: true } } } });
    if (!c || !c.active) throw new NotFoundException('Customer not found');
    if (!c.walletEnabled) throw new BadRequestException('Wallet is not switched on for your account. Please contact our office.');
    if (swOn(c.settings, 'disable_payment_gateway')) throw new BadRequestException('Online payment is not available for your account. Please pay by UPI / NEFT and share the UTR with our office.');
    const paise = Math.round(money(amount).mul(100).toNumber());
    const receipt = `W-${c.code}-${Date.now().toString(36)}`.slice(0, 40);
    let order;
    try {
      order = await g.createOrder(paise, receipt, { customer: c.code, purpose: 'wallet' });
    } catch (e) {
      this.logger.warn(`Order failed for ${c.code}: ${(e as Error).message}`);
      throw new BadRequestException('Could not start the payment. Please try again in a minute.');
    }
    await this.prisma.onlinePayment.create({ data: { customerId: c.id, gateway: g.name, orderId: order.orderId, amount: money(amount), createdById: user.id } });
    return {
      ...order,
      amount: money(amount),
      name: c.billingCompany?.name ?? 'Wallet recharge',
      description: `Wallet recharge for ${c.code}`,
      prefill: { name: c.contactPerson ?? c.name, email: c.email ?? '', contact: c.phone ?? '' },
    };
  }

  /** Test gateway only: what a successful payment would return to the checkout screen. */
  async testPay(user: AuthUser, orderId: string) {
    const g = this.need();
    if (!(g instanceof TestGateway)) throw new ForbiddenException('Only in test mode');
    const p = await this.prisma.onlinePayment.findUnique({ where: { orderId } });
    if (!p || p.customerId !== user.customerId) throw new NotFoundException('Payment not found');
    const paymentId = `test_pay_${randomBytes(8).toString('hex')}`;
    return { orderId, paymentId, signature: g.sign(orderId, paymentId) };
  }

  /** From the checkout screen: signature over order id + payment id. */
  async verify(user: AuthUser, b: z.infer<typeof VerifyInput>) {
    const g = this.need();
    const p = await this.prisma.onlinePayment.findUnique({ where: { orderId: b.orderId } });
    if (!p || p.customerId !== user.customerId) throw new NotFoundException('Payment not found');
    if (!g.verifyPayment(b.orderId, b.paymentId, b.signature)) {
      await this.prisma.onlinePayment.updateMany({ where: { id: p.id, status: 'CREATED' }, data: { status: 'FAILED', error: 'Signature did not match' } });
      throw new BadRequestException('Payment could not be verified. If money was taken, it will be added automatically or refunded by the bank.');
    }
    return this.credit(p.orderId, b.paymentId, null, user.id);
  }

  /** Razorpay webhook (payment.captured / order.paid). Raw body is signed with the webhook secret. */
  async webhook(raw: Buffer | undefined, signature: string | undefined) {
    const g = this.gateway;
    if (!g || g.name !== 'razorpay' || !raw || !signature || !g.verifyWebhook(raw, signature)) throw new BadRequestException('Bad signature');
    const body = JSON.parse(raw.toString('utf8')) as { event?: string; payload?: { payment?: { entity?: { id: string; order_id: string; amount: number; status: string; error_description?: string } } } };
    const pay = body.payload?.payment?.entity;
    if (!pay?.order_id) return { ok: true, ignored: true };
    if (body.event === 'payment.failed') {
      await this.prisma.onlinePayment.updateMany({ where: { orderId: pay.order_id, status: 'CREATED' }, data: { status: 'FAILED', error: pay.error_description ?? 'Payment failed' } });
      return { ok: true };
    }
    if (body.event !== 'payment.captured' && body.event !== 'order.paid') return { ok: true, ignored: true };
    await this.credit(pay.order_id, pay.id, pay.amount, null);
    return { ok: true };
  }

  async fail(user: AuthUser, b: z.infer<typeof FailInput>) {
    const r = await this.prisma.onlinePayment.updateMany({ where: { orderId: b.orderId, customerId: user.customerId!, status: 'CREATED' }, data: { status: 'FAILED', error: b.reason?.slice(0, 300) ?? 'Cancelled by customer' } });
    return { ok: true, updated: r.count };
  }

  /** Adds the money once: the first caller moves the row to PAID, any repeat finds it already paid. */
  private async credit(orderId: string, paymentId: string, amountPaise: number | null, userId: string | null) {
    const done = await this.prisma.$transaction(async (tx) => {
      const p = await tx.onlinePayment.findUnique({ where: { orderId } });
      if (!p) throw new NotFoundException('Payment not found');
      if (p.status === 'PAID') return { payment: p, fresh: false };
      if (amountPaise !== null && amountPaise !== Math.round(D(p.amount).mul(100).toNumber())) throw new BadRequestException('Amount does not match the order');
      const claimed = await tx.onlinePayment.updateMany({ where: { id: p.id, status: { in: ['CREATED', 'FAILED'] } }, data: { status: 'PAID', paymentId, paidAt: new Date(), error: null } });
      if (claimed.count !== 1) return { payment: await tx.onlinePayment.findUniqueOrThrow({ where: { id: p.id } }), fresh: false };
      const c = await tx.customer.findUniqueOrThrow({ where: { id: p.customerId }, include: { billingCompany: true } });
      const company = c.billingCompany ?? (await tx.company.findFirst({ where: { active: true }, orderBy: { code: 'asc' } }));
      if (!company) throw new BadRequestException('No billing company');
      const label = p.gateway === 'razorpay' ? 'Online (Razorpay)' : 'Online (test)';
      const t = await rechargeWallet(tx, {
        customerId: c.id, companyId: company.id, companyCode: company.code, amount: D(p.amount), mode: 'OTHER', reference: paymentId,
        notes: label, userId: userId ?? p.createdById, remarks: `${label} ${paymentId}`,
      });
      const payment = await tx.onlinePayment.update({ where: { id: p.id }, data: { receiptId: t.receiptId, walletTxnId: t.id } });
      return { payment, fresh: true, txn: t };
    });
    if (done.fresh) await audit(this.prisma, userId ?? done.payment.createdById ?? undefined, 'customer', done.payment.customerId, 'wallet_online_recharge', { orderId, paymentId, amount: done.payment.amount });
    const balance = (await this.prisma.customer.findUnique({ where: { id: done.payment.customerId }, select: { walletBalance: true } }))?.walletBalance;
    return { status: done.payment.status, amount: done.payment.amount, paymentId: done.payment.paymentId, balance, alreadyAdded: !done.fresh };
  }

  async list(q: z.infer<typeof ListQuery>, customerId?: string) {
    const rows = await this.prisma.onlinePayment.findMany({
      where: { ...(customerId ? { customerId } : q.customerId ? { customerId: q.customerId } : {}), ...(q.status ? { status: q.status } : {}) },
      orderBy: { createdAt: 'desc' }, take: 200,
    });
    const customers = await this.prisma.customer.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.customerId))] } }, select: { id: true, code: true, name: true } });
    const who = new Map(customers.map((c) => [c.id, c]));
    return rows.map((r) => ({ ...r, customer: who.get(r.customerId) ?? null }));
  }
}

@Controller('portal/wallet/topup')
export class PortalTopupController {
  constructor(private readonly svc: OnlinePaymentsService) {}

  private own(u: AuthUser) {
    if (!u.customerId) throw new ForbiddenException('Customer portal login required');
    return u;
  }

  @Get() @RequirePermission('portal:use')
  async info(@CurrentUser() u: AuthUser) {
    this.own(u);
    const st = this.svc.status();
    // Customer switch "Disable payment gateway".
    return (await this.svc.gatewayOff(u.customerId!)) ? { ...st, enabled: false, disabledForCustomer: true } : st;
  }

  @Get('history') @RequirePermission('portal:use')
  history(@CurrentUser() u: AuthUser) {
    return this.svc.list({}, this.own(u).customerId!);
  }

  @Post() @RequirePermission('portal:use')
  start(@ZodBody(StartInput) b: z.infer<typeof StartInput>, @CurrentUser() u: AuthUser) {
    return this.svc.start(this.own(u), b.amount);
  }

  @Post('verify') @RequirePermission('portal:use')
  verify(@ZodBody(VerifyInput) b: z.infer<typeof VerifyInput>, @CurrentUser() u: AuthUser) {
    return this.svc.verify(this.own(u), b);
  }

  @Post('failed') @RequirePermission('portal:use')
  failed(@ZodBody(FailInput) b: z.infer<typeof FailInput>, @CurrentUser() u: AuthUser) {
    return this.svc.fail(this.own(u), b);
  }

  @Post(':orderId/test-pay') @RequirePermission('portal:use')
  testPay(@Param('orderId') orderId: string, @CurrentUser() u: AuthUser) {
    return this.svc.testPay(this.own(u), orderId);
  }
}

@Controller('online-payments')
export class OnlinePaymentsController {
  constructor(private readonly svc: OnlinePaymentsService) {}

  @Get() @RequirePermission('accounts:view')
  list(@ZodQuery(ListQuery) q: z.infer<typeof ListQuery>) {
    return this.svc.list(q);
  }

  @Get('status') @RequirePermission('accounts:view')
  status() {
    return this.svc.status();
  }
}

/** Razorpay calls this; set its URL and secret in the Razorpay dashboard (Webhooks). */
@Controller('payments')
export class PaymentWebhookController {
  constructor(private readonly svc: OnlinePaymentsService) {}

  @Public() @Post('razorpay/webhook') @HttpCode(200)
  webhook(@Req() req: RawBodyRequest<Request>, @Headers('x-razorpay-signature') sig?: string) {
    return this.svc.webhook(req.rawBody, sig);
  }
}
