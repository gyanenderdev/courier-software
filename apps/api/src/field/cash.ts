import { BadRequestException, Controller, Delete, Get, Injectable, NotFoundException, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { auditDelete } from '../common/audit';
import { csvCell } from '../common/csv';
import { D, Decimal, money } from '../common/money';
import { yymmdd } from '../common/scope';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { walletCharge } from '../wallet/ledger';
import { istDay, istRange } from '../reports/aggregate';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const CashEntryInput = z.object({
  clientRef: z.string().min(8).max(64),
  kind: z.enum(['TOPAY', 'PICKUP', 'OTHER']),
  mode: z.enum(['CASH', 'UPI']).default('CASH'),
  amount: z.coerce.number().positive().max(10_000_000),
  awbNo: z.string().max(40).optional(),
  pickupId: z.string().optional(),
  drsItemId: z.string().optional(),
  note: z.string().max(300).optional(),
});
export const HandoverInput = z.object({ remarks: z.string().max(300).optional() });
export const ReceiveInput = z.object({ receivedAmt: z.coerce.number().min(0).max(10_000_000), remarks: z.string().max(300).optional() });
const DayQuery = z.object({ date: Day.optional() });
const ReportQuery = z.object({ date: Day.optional(), to: Day.optional(), userId: z.string().optional() });

const sum = (rows: { amount: Decimal }[]) => money(rows.reduce((s, r) => s.add(r.amount), D(0)));
const toPayAmount = (taxable: Decimal, nonTaxable: Decimal = D(0)) => walletCharge(taxable, nonTaxable);

/**
 * Cash the field staff take at the door (to-pay deliveries, cash pickups),
 * their hand-over to the office, and the day's report for both sides.
 */
@Injectable()
export class FieldCashService {
  constructor(private readonly prisma: PrismaService) {}

  async addEntry(user: AuthUser, b: z.infer<typeof CashEntryInput>) {
    const existing = await this.prisma.fieldCash.findUnique({ where: { clientRef: b.clientRef } });
    if (existing) {
      if (existing.userId !== user.id) throw new BadRequestException('Duplicate entry reference');
      return existing; // re-sent from the phone's offline queue
    }
    let awbNo = b.awbNo?.trim().toUpperCase() || null;
    if (b.drsItemId) {
      const item = await this.prisma.drsItem.findFirst({ where: { id: b.drsItemId, drs: { deliveryBoyId: user.id } }, select: { shipment: { select: { awbNo: true } } } });
      if (!item) throw new NotFoundException('Delivery not found on your run sheet');
      awbNo = item.shipment.awbNo;
      const dup = await this.prisma.fieldCash.findFirst({ where: { drsItemId: b.drsItemId } });
      if (dup) throw new BadRequestException(`Cash for AWB ${awbNo} is already entered`);
    }
    if (b.pickupId) {
      const p = await this.prisma.pickupRequest.findFirst({ where: { id: b.pickupId, pickupSheet: { assignedToId: user.id } }, select: { id: true } });
      if (!p) throw new NotFoundException('Pickup not found on your pickup sheet');
    }
    return this.prisma.fieldCash.create({
      data: { clientRef: b.clientRef, userId: user.id, kind: b.kind, mode: b.mode, amount: money(b.amount), awbNo, pickupId: b.pickupId ?? null, drsItemId: b.drsItemId ?? null, note: b.note?.trim() || null },
    });
  }

  /** A wrong entry can be removed until it has been handed over. */
  async removeEntry(user: AuthUser, id: string) {
    const e = await this.prisma.fieldCash.findFirst({ where: { OR: [{ id }, { clientRef: id }], userId: user.id } });
    if (!e) throw new NotFoundException('Entry not found');
    if (e.handoverId) throw new BadRequestException('Already handed over to the office');
    await this.prisma.fieldCash.delete({ where: { id: e.id } });
    await auditDelete(this.prisma, user.id, 'field_cash', e.id, e);
    return { ok: true };
  }

  /** Everything one person did on one India-time day, plus the cash still with them. */
  async day(userId: string, date: string) {
    const range = istRange(date, date);
    const [picked, failedPickups, deliveries, entries, handovers, unhanded] = await Promise.all([
      this.prisma.pickupRequest.findMany({ where: { pickupSheet: { assignedToId: userId }, status: 'PICKED', pickedAt: range }, select: { id: true, pickupNo: true, pieces: true, customer: { select: { name: true } } } }),
      this.prisma.pickupRequest.findMany({ where: { pickupSheet: { assignedToId: userId }, status: 'FAILED', updatedAt: range }, select: { id: true, pickupNo: true, statusReason: true, customer: { select: { name: true } } } }),
      this.prisma.drsItem.findMany({ where: { drs: { deliveryBoyId: userId }, result: { not: 'PENDING' }, resultAt: range }, select: { id: true, result: true, reason: true, podPath: true, shipment: { select: { awbNo: true, consignee: true, paymentMode: true, taxableAmount: true, nonTaxableAmount: true } } } }),
      this.prisma.fieldCash.findMany({ where: { userId, createdAt: range }, orderBy: { createdAt: 'asc' } }),
      this.prisma.cashHandover.findMany({ where: { userId, createdAt: range }, orderBy: { createdAt: 'asc' } }),
      this.prisma.fieldCash.findMany({ where: { userId, mode: 'CASH', handoverId: null }, select: { amount: true } }),
    ]);
    const cashTaken = new Set(entries.filter((e) => e.drsItemId).map((e) => e.drsItemId));
    const toPayDelivered = deliveries.filter((d) => d.result === 'DELIVERED' && d.shipment.paymentMode === 'TOPAY');
    const delivered = deliveries.filter((d) => d.result === 'DELIVERED');
    const cash = entries.filter((e) => e.mode === 'CASH');
    const upi = entries.filter((e) => e.mode === 'UPI');
    return {
      date,
      summary: {
        pickupsDone: picked.length,
        pickupPieces: picked.reduce((s, p) => s + p.pieces, 0),
        pickupsFailed: failedPickups.length,
        delivered: delivered.length,
        undelivered: deliveries.length - delivered.length,
        podMissing: delivered.filter((d) => !d.podPath).length,
        cash: sum(cash),
        upi: sum(upi),
        collected: sum(entries),
        handedOver: sum(handovers),
        inHand: sum(unhanded),
        toPayDelivered: toPayDelivered.length,
        toPayMissingCash: toPayDelivered.filter((d) => !cashTaken.has(d.id)).length,
      },
      pickups: [
        ...picked.map((p) => ({ id: p.id, pickupNo: p.pickupNo, customer: p.customer.name, status: 'PICKED', pieces: p.pieces, reason: null as string | null })),
        ...failedPickups.map((p) => ({ id: p.id, pickupNo: p.pickupNo, customer: p.customer.name, status: 'FAILED', pieces: 0, reason: p.statusReason })),
      ],
      deliveries: deliveries.map((d) => ({
        id: d.id,
        awbNo: d.shipment.awbNo,
        consignee: (d.shipment.consignee as { name?: string } | null)?.name ?? '',
        result: d.result,
        reason: d.reason,
        hasPod: !!d.podPath,
        toPay: d.shipment.paymentMode === 'TOPAY' ? toPayAmount(d.shipment.taxableAmount, d.shipment.nonTaxableAmount) : null,
        cashEntered: cashTaken.has(d.id),
      })),
      entries: entries.map((e) => ({ id: e.id, clientRef: e.clientRef, kind: e.kind, mode: e.mode, amount: e.amount, awbNo: e.awbNo, note: e.note, createdAt: e.createdAt, handedOver: !!e.handoverId })),
      handovers: handovers.map((h) => ({ id: h.id, handoverNo: h.handoverNo, amount: h.amount, status: h.status, receivedAmt: h.receivedAmt, createdAt: h.createdAt, receivedAt: h.receivedAt, remarks: h.remarks })),
    };
  }

  /** Bundles all cash not yet handed over (any day) into one hand-over the office then counts. */
  async handover(user: AuthUser, b: z.infer<typeof HandoverInput>) {
    return this.prisma.$transaction(async (tx) => {
      const open = await tx.fieldCash.findMany({ where: { userId: user.id, mode: 'CASH', handoverId: null }, select: { id: true, amount: true } });
      if (!open.length) throw new BadRequestException('No cash in hand to hand over');
      const handoverNo = await nextNumber(tx, `CH${yymmdd()}`, 3);
      const h = await tx.cashHandover.create({ data: { handoverNo, userId: user.id, amount: sum(open), remarks: b.remarks?.trim() || null } });
      const moved = await tx.fieldCash.updateMany({ where: { id: { in: open.map((o) => o.id) }, handoverId: null }, data: { handoverId: h.id } });
      if (moved.count !== open.length) throw new BadRequestException('Cash entries changed; try again');
      return { ...h, entries: open.length };
    });
  }

  async receive(user: AuthUser, id: string, b: z.infer<typeof ReceiveInput>) {
    const h = await this.prisma.cashHandover.findFirst({ where: { OR: [{ id }, { handoverNo: id.toUpperCase() }] } });
    if (!h) throw new NotFoundException('Hand-over not found');
    if (h.status !== 'PENDING') throw new BadRequestException(`Already marked ${h.status}`);
    if (h.userId === user.id) throw new BadRequestException('Someone else must confirm your own hand-over');
    const receivedAmt = money(b.receivedAmt);
    const status = receivedAmt.gte(h.amount) ? 'RECEIVED' : 'SHORT';
    if (status === 'SHORT' && !b.remarks?.trim()) throw new BadRequestException('Write a remark when the cash is short');
    return this.prisma.cashHandover.update({ where: { id: h.id }, data: { status, receivedAmt, receivedById: user.id, receivedAt: new Date(), remarks: b.remarks?.trim() || h.remarks } });
  }

  /** Office view: one row per field person for the days asked, and the hand-overs waiting to be counted. */
  async report(q: z.infer<typeof ReportQuery>) {
    const from = q.date ?? istDay(new Date());
    const to = q.to ?? from;
    const range = istRange(from, to);
    const userFilter = q.userId ? { userId: q.userId } : {};
    const [entries, handovers, pending, picked, deliveries, inHand] = await Promise.all([
      this.prisma.fieldCash.findMany({ where: { ...userFilter, createdAt: range }, orderBy: { createdAt: 'asc' } }),
      this.prisma.cashHandover.findMany({ where: { ...userFilter, createdAt: range }, orderBy: { createdAt: 'asc' } }),
      this.prisma.cashHandover.findMany({ where: { ...userFilter, status: 'PENDING' }, orderBy: { createdAt: 'asc' } }),
      this.prisma.pickupRequest.findMany({ where: { status: 'PICKED', pickedAt: range, pickupSheet: q.userId ? { assignedToId: q.userId } : { isNot: null } }, select: { pickupSheet: { select: { assignedToId: true } } } }),
      this.prisma.drsItem.findMany({ where: { result: { not: 'PENDING' }, resultAt: range, drs: q.userId ? { deliveryBoyId: q.userId } : {} }, select: { id: true, result: true, drs: { select: { deliveryBoyId: true } }, shipment: { select: { paymentMode: true } } } }),
      this.prisma.fieldCash.groupBy({ by: ['userId'], where: { ...userFilter, mode: 'CASH', handoverId: null }, _sum: { amount: true } }),
    ]);
    const cashed = new Set(entries.filter((e) => e.drsItemId).map((e) => e.drsItemId));
    type Row = { userId: string; pickups: number; delivered: number; undelivered: number; toPayMissingCash: number; cash: Decimal; upi: Decimal; handedOver: Decimal; received: Decimal; short: Decimal; inHand: Decimal };
    const rows = new Map<string, Row>();
    const row = (userId: string) => {
      let r = rows.get(userId);
      if (!r) rows.set(userId, (r = { userId, pickups: 0, delivered: 0, undelivered: 0, toPayMissingCash: 0, cash: D(0), upi: D(0), handedOver: D(0), received: D(0), short: D(0), inHand: D(0) }));
      return r;
    };
    for (const p of picked) if (p.pickupSheet) row(p.pickupSheet.assignedToId).pickups++;
    for (const d of deliveries) {
      const r = row(d.drs.deliveryBoyId);
      if (d.result === 'DELIVERED') {
        r.delivered++;
        if (d.shipment.paymentMode === 'TOPAY' && !cashed.has(d.id)) r.toPayMissingCash++;
      } else r.undelivered++;
    }
    for (const e of entries) {
      const r = row(e.userId);
      if (e.mode === 'CASH') r.cash = r.cash.add(e.amount);
      else r.upi = r.upi.add(e.amount);
    }
    for (const h of handovers) {
      const r = row(h.userId);
      r.handedOver = r.handedOver.add(h.amount);
      if (h.receivedAmt) {
        r.received = r.received.add(h.receivedAmt);
        if (h.status === 'SHORT') r.short = r.short.add(D(h.amount).sub(h.receivedAmt));
      }
    }
    for (const g of inHand) row(g.userId).inHand = D(g._sum.amount ?? 0);
    const ids = [...new Set([...rows.keys(), ...pending.map((p) => p.userId)])];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, phone: true, role: { select: { name: true } } } });
    const who = new Map(users.map((u) => [u.id, u]));
    const out = [...rows.values()]
      .map((r) => ({ ...r, name: who.get(r.userId)?.name ?? '—', role: who.get(r.userId)?.role.name ?? '', cash: money(r.cash), upi: money(r.upi), handedOver: money(r.handedOver), received: money(r.received), short: money(r.short), inHand: money(r.inHand) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const total = (k: 'cash' | 'upi' | 'handedOver' | 'received' | 'short' | 'inHand') => money(out.reduce((s, r) => s.add(r[k]), D(0)));
    return {
      from,
      to,
      rows: out,
      totals: { pickups: out.reduce((s, r) => s + r.pickups, 0), delivered: out.reduce((s, r) => s + r.delivered, 0), cash: total('cash'), upi: total('upi'), handedOver: total('handedOver'), received: total('received'), short: total('short'), inHand: total('inHand') },
      pending: pending.map((h) => ({ id: h.id, handoverNo: h.handoverNo, userId: h.userId, name: who.get(h.userId)?.name ?? '—', amount: h.amount, createdAt: h.createdAt, remarks: h.remarks })),
      handovers: handovers.map((h) => ({ id: h.id, handoverNo: h.handoverNo, userId: h.userId, name: who.get(h.userId)?.name ?? '—', amount: h.amount, status: h.status, receivedAmt: h.receivedAmt, receivedAt: h.receivedAt, remarks: h.remarks, createdAt: h.createdAt })),
    };
  }

  /** Entries of one or more days, line by line, for the CSV. */
  async entries(q: z.infer<typeof ReportQuery>) {
    const from = q.date ?? istDay(new Date());
    const list = await this.prisma.fieldCash.findMany({
      where: { createdAt: istRange(from, q.to ?? from), ...(q.userId ? { userId: q.userId } : {}) },
      orderBy: { createdAt: 'asc' },
      include: { handover: { select: { handoverNo: true, status: true } } },
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(list.map((e) => e.userId))] } }, select: { id: true, name: true } });
    const who = new Map(users.map((u) => [u.id, u.name]));
    return list.map((e) => ({ ...e, name: who.get(e.userId) ?? '' }));
  }
}

@Controller('field')
export class FieldCashController {
  constructor(private readonly svc: FieldCashService) {}

  // Field staff: always their own entries, so no extra permission.
  @Post('cash')
  add(@ZodBody(CashEntryInput) b: z.infer<typeof CashEntryInput>, @CurrentUser() u: AuthUser) {
    return this.svc.addEntry(u, b);
  }

  @Delete('cash/:id')
  remove(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.svc.removeEntry(u, id);
  }

  @Get('day')
  day(@ZodQuery(DayQuery) q: z.infer<typeof DayQuery>, @CurrentUser() u: AuthUser) {
    return this.svc.day(u.id, q.date ?? istDay(new Date()));
  }

  @Post('handover')
  handover(@ZodBody(HandoverInput) b: z.infer<typeof HandoverInput>, @CurrentUser() u: AuthUser) {
    return this.svc.handover(u, b);
  }

  // Office side.
  @Get('cash-report') @RequirePermission('accounts:view')
  report(@ZodQuery(ReportQuery) q: z.infer<typeof ReportQuery>) {
    return this.svc.report(q);
  }

  @Get('cash-report/:userId/day') @RequirePermission('accounts:view')
  staffDay(@Param('userId') userId: string, @ZodQuery(DayQuery) q: z.infer<typeof DayQuery>) {
    return this.svc.day(userId, q.date ?? istDay(new Date()));
  }

  @Get('cash-report.csv') @RequirePermission('accounts:export')
  async csv(@ZodQuery(ReportQuery) q: z.infer<typeof ReportQuery>, @Res() res: Response) {
    const list = await this.svc.entries(q);
    const line = (cells: unknown[]) => cells.map(csvCell).join(',');
    const header = ['Date', 'Time', 'Staff', 'Type', 'Mode', 'Amount', 'AWB', 'Note', 'Handover No', 'Handover status'];
    const rows = list.map((e) => [istDay(e.createdAt), new Date(e.createdAt.getTime() + 330 * 60_000).toISOString().slice(11, 16), e.name, e.kind, e.mode, e.amount.toFixed(2), e.awbNo ?? '', e.note ?? '', e.handover?.handoverNo ?? '', e.handover?.status ?? (e.mode === 'CASH' ? 'IN HAND' : 'UPI')]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="field-cash-${q.date ?? istDay(new Date())}.csv"`);
    res.send('\uFEFF' + [line(header), ...rows.map(line)].join('\r\n'));
  }

  @Post('handovers/:id/receive') @RequirePermission('accounts:update')
  receive(@Param('id') id: string, @ZodBody(ReceiveInput) b: z.infer<typeof ReceiveInput>, @CurrentUser() u: AuthUser) {
    return this.svc.receive(u, id, b);
  }
}
