/**
 * ITD operations pages that were missing:
 *  - AWB Entries > Spot Rate Requests (staff + customer portal)
 *  - Manifest > Master Tracking Event (event on a MAWB copied to its AWBs)
 *  - Manifest > Weight Bags (bag weight at the airport vs manifest weight)
 *  - Vendor Reco > Weight Comparison / Charge Comparison (vendor CSV vs our AWBs)
 */
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { audit } from '../common/audit';
import { csvCell, csvObjects } from '../common/csv';
import { D, money } from '../common/money';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { customerSection } from '../masters/party-settings';
import { PortalGuard } from '../portal/portal.module';
import { PrismaService } from '../prisma/prisma.service';
import { istRange } from '../reports/aggregate';

const amt = z.coerce.number().min(0).max(100_000_000);
const optStr = (n: number) => z.string().trim().max(n).optional().or(z.literal('').transform(() => undefined));
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ------------------------------------------------------------------ spot rates

const Dim = z.object({ length: z.coerce.number().positive().max(1000), breadth: z.coerce.number().positive().max(1000), height: z.coerce.number().positive().max(1000), count: z.coerce.number().int().min(1).max(999).default(1) });
const SpotSchema = z.object({
  customerId: z.string().min(1),
  serviceId: z.string().optional(),
  destCountry: z.string().trim().length(2).transform((v) => v.toUpperCase()),
  destPincode: optStr(12),
  destCity: optStr(80),
  destState: optStr(80),
  docType: z.enum(['DOX', 'NDOX']).default('NDOX'),
  pieces: z.coerce.number().int().min(1).max(999),
  actualWeight: z.coerce.number().positive().max(100_000),
  dimensions: z.array(Dim).max(50).default([]),
  requiredTotal: amt.optional(),
  remarks: optStr(500),
});
const PortalSpotSchema = SpotSchema.omit({ customerId: true });
const QuoteSchema = z.object({
  freightPerKg: amt,
  fscPercent: z.coerce.number().min(0).max(100).default(0),
  gstPercent: z.coerce.number().min(0).max(28).default(18),
  otherCharges: amt.default(0),
  purchaseTotal: amt.optional(),
  validTill: ymd.optional(),
  quoteNote: optStr(500),
});
const SpotList = z.object({ status: z.string().optional(), customerId: z.string().optional(), requestNo: z.string().optional(), from: ymd.optional(), to: ymd.optional() });

/** Freight per kg x chargeable weight, FSC on freight, other charges, GST on the lot. */
export function spotTotals(chg: number, q: { freightPerKg: number; fscPercent: number; gstPercent: number; otherCharges: number }) {
  const freight = money(D(q.freightPerKg).mul(chg));
  const fsc = money(freight.mul(q.fscPercent).div(100));
  const sub = freight.add(fsc).add(q.otherCharges);
  const gst = money(sub.mul(q.gstPercent).div(100));
  return { freight, fsc, subTotal: money(sub), gst, total: money(sub.add(gst)) };
}

@Injectable()
export class SpotRateService {
  constructor(private readonly prisma: PrismaService) {}

  private async divisor(serviceId?: string) {
    if (!serviceId) return 5000;
    const s = await this.prisma.service.findUnique({ where: { id: serviceId }, select: { volumetricDivisor: true, active: true } });
    if (!s || !s.active) throw new BadRequestException('Service not found or inactive');
    return s.volumetricDivisor;
  }

  async create(b: z.infer<typeof SpotSchema>, u: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { id: b.customerId }, select: { active: true } });
    if (!c?.active) throw new BadRequestException('Customer not found or inactive');
    const div = await this.divisor(b.serviceId);
    const vol = b.dimensions.reduce((s, d) => s + (d.length * d.breadth * d.height * d.count) / div, 0);
    const chg = Math.max(b.actualWeight, Math.round(vol * 1000) / 1000);
    const r = await this.prisma.$transaction(async (tx) => {
      const requestNo = await nextNumber(tx, 'SR', 6);
      return tx.spotRateRequest.create({
        data: { ...b, requestNo, volumetricWeight: Math.round(vol * 1000) / 1000, chargeableWeight: chg, dimensions: b.dimensions as any, createdById: u.id },
      });
    });
    await audit(this.prisma, u.id, 'spot_rate', r.id, 'create', { requestNo: r.requestNo });
    return r;
  }

  async get(id: string, u?: AuthUser) {
    const r = await this.prisma.spotRateRequest.findUnique({ where: { id } });
    if (!r || (u?.customerId && r.customerId !== u.customerId)) throw new NotFoundException('Spot rate request not found');
    return r;
  }

  view<T extends { purchaseTotal: unknown }>(r: T, u: AuthUser) {
    return hasPermission(u.permissions, 'awb.vendor:view') && !u.customerId ? r : { ...r, purchaseTotal: undefined };
  }

  async quote(id: string, b: z.infer<typeof QuoteSchema>, u: AuthUser) {
    const r = await this.get(id);
    if (!['REQUESTED', 'QUOTED', 'REJECTED'].includes(r.status)) throw new BadRequestException(`Request is ${r.status.toLowerCase()}; it cannot be quoted again`);
    const t = spotTotals(Number(r.chargeableWeight), b);
    const out = await this.prisma.spotRateRequest.update({
      where: { id },
      data: {
        freightPerKg: b.freightPerKg, fscPercent: b.fscPercent, gstPercent: b.gstPercent, otherCharges: b.otherCharges, purchaseTotal: b.purchaseTotal ?? null,
        quotedTotal: t.total, validTill: b.validTill ? new Date(`${b.validTill}T23:59:59.999+05:30`) : null, quoteNote: b.quoteNote ?? null,
        status: 'QUOTED', quotedById: u.id, quotedAt: new Date(), decidedAt: null,
      },
    });
    await audit(this.prisma, u.id, 'spot_rate', id, 'quote', { ...b, total: t.total });
    return out;
  }

  async decide(id: string, accept: boolean, u: AuthUser) {
    const r = await this.get(id, u);
    if (r.status !== 'QUOTED') throw new BadRequestException('Only a quoted request can be accepted or rejected');
    if (accept && r.validTill && r.validTill < new Date()) throw new BadRequestException('This quote has expired');
    const out = await this.prisma.spotRateRequest.update({ where: { id }, data: { status: accept ? 'ACCEPTED' : 'REJECTED', decidedAt: new Date() } });
    await audit(this.prisma, u.id, 'spot_rate', id, accept ? 'accept' : 'reject');
    return out;
  }

  async cancel(id: string, u: AuthUser) {
    const r = await this.get(id, u);
    if (r.status === 'USED') throw new BadRequestException('Already used on an AWB');
    const out = await this.prisma.spotRateRequest.update({ where: { id }, data: { status: 'CANCELLED' } });
    await audit(this.prisma, u.id, 'spot_rate', id, 'cancel');
    return out;
  }

  async list(q: z.infer<typeof SpotList>, u: AuthUser) {
    const rows = await this.prisma.spotRateRequest.findMany({
      where: {
        customerId: u.customerId ?? q.customerId, status: q.status || undefined,
        requestNo: q.requestNo ? { contains: q.requestNo.trim().toUpperCase() } : undefined,
        createdAt: q.from && q.to ? istRange(q.from, q.to) : undefined,
      },
      orderBy: { createdAt: 'desc' }, take: 500,
    });
    const [custs, services, ships] = await Promise.all([
      this.prisma.customer.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.customerId))] } }, select: { id: true, code: true, name: true } }),
      this.prisma.service.findMany({ where: { id: { in: rows.map((r) => r.serviceId).filter((x): x is string => !!x) } }, select: { id: true, code: true } }),
      this.prisma.shipment.findMany({ where: { id: { in: rows.map((r) => r.shipmentId).filter((x): x is string => !!x) } }, select: { id: true, awbNo: true } }),
    ]);
    return rows.map((r) => this.view({
      ...r,
      customer: custs.find((c) => c.id === r.customerId),
      serviceCode: services.find((s) => s.id === r.serviceId)?.code ?? null,
      awbNo: ships.find((s) => s.id === r.shipmentId)?.awbNo ?? null,
    }, u));
  }
}

@Controller('spot-rates')
export class SpotRatesController {
  constructor(private readonly svc: SpotRateService) {}
  @Get() @RequirePermission('awb:view') list(@ZodQuery(SpotList) q: z.infer<typeof SpotList>, @CurrentUser() u: AuthUser) { return this.svc.list(q, u); }
  @Post() @RequirePermission('awb:create') create(@ZodBody(SpotSchema) b: z.infer<typeof SpotSchema>, @CurrentUser() u: AuthUser) { return this.svc.create(b, u); }
  @Get(':id') @RequirePermission('awb:view') async get(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.view(await this.svc.get(id), u); }
  @Post(':id/quote') @RequirePermission('contracts:update')
  async quote(@Param('id') id: string, @ZodBody(QuoteSchema) b: z.infer<typeof QuoteSchema>, @CurrentUser() u: AuthUser) { return this.svc.view(await this.svc.quote(id, b, u), u); }
  /** Staff can accept on the customer's behalf (phone / mail approval). */
  @Post(':id/accept') @RequirePermission('awb:create') async accept(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.view(await this.svc.decide(id, true, u), u); }
  @Post(':id/reject') @RequirePermission('awb:create') async reject(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.view(await this.svc.decide(id, false, u), u); }
  @Post(':id/cancel') @RequirePermission('awb:update') async cancel(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.view(await this.svc.cancel(id, u), u); }
}

@Controller('portal/spot-rates')
@UseGuards(PortalGuard)
export class PortalSpotRatesController {
  constructor(private readonly svc: SpotRateService, private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('portal:use') list(@CurrentUser() u: AuthUser) { return this.svc.list({}, u); }
  @Post() @RequirePermission('portal:use')
  async create(@ZodBody(PortalSpotSchema) b: z.infer<typeof PortalSpotSchema>, @CurrentUser() u: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { id: u.customerId! }, select: { settings: true } });
    if (!customerSection(c?.settings, 'portal').allowSpotRate) throw new ForbiddenException('Spot rate requests are not open for your account. Please contact us.');
    return this.svc.view(await this.svc.create({ ...b, customerId: u.customerId! }, u), u);
  }
  @Post(':id/accept') @RequirePermission('portal:use') async accept(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.view(await this.svc.decide(id, true, u), u); }
  @Post(':id/reject') @RequirePermission('portal:use') async reject(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.view(await this.svc.decide(id, false, u), u); }
}

// ------------------------------------------------------------------ master tracking events

const MasterEventSchema = z.object({
  masterNo: z.string().trim().min(3).max(40).transform((v) => v.toUpperCase()),
  eventAt: z.coerce.date(),
  description: z.string().trim().min(2).max(300),
  location: optStr(120),
});

@Controller('master-events')
export class MasterEventsController {
  constructor(private readonly prisma: PrismaService) {}

  private awbsOf(masterNo: string) {
    return this.prisma.shipment.findMany({
      where: { status: { not: 'CANCELLED' }, OR: [{ mawbNo: masterNo }, { bag: { manifest: { mawbNo: masterNo } } }] },
      select: { id: true, awbNo: true, status: true, destCountry: true },
      orderBy: { awbNo: 'asc' },
    });
  }

  @Get() @RequirePermission('tracking:view')
  async list(@ZodQuery(z.object({ masterNo: z.string().trim().min(1).max(40) })) q: { masterNo: string }) {
    const masterNo = q.masterNo.toUpperCase();
    const [events, awbs, manifests] = await Promise.all([
      this.prisma.masterTrackingEvent.findMany({ where: { masterNo }, orderBy: { eventAt: 'desc' } }),
      this.awbsOf(masterNo),
      this.prisma.manifest.findMany({ where: { mawbNo: masterNo }, select: { id: true, manifestNo: true, flightNo: true, status: true } }),
    ]);
    return { masterNo, events, awbs, manifests };
  }

  @Post() @RequirePermission('tracking:create')
  async create(@ZodBody(MasterEventSchema) b: z.infer<typeof MasterEventSchema>, @CurrentUser() u: AuthUser) {
    const awbs = await this.awbsOf(b.masterNo);
    if (!awbs.length) throw new BadRequestException(`No AWBs found on master / MAWB ${b.masterNo}`);
    const ev = await this.prisma.$transaction(async (tx) => {
      const e = await tx.masterTrackingEvent.create({ data: { ...b, awbCount: awbs.length, createdById: u.id } });
      await tx.trackingEvent.createMany({
        data: awbs.map((s) => ({ shipmentId: s.id, code: 'MASTER_EVENT', description: b.description, location: b.location ?? null, eventAt: b.eventAt, source: 'MANUAL' as const, externalKey: `master:${e.id}`, createdById: u.id })),
      });
      return e;
    });
    await audit(this.prisma, u.id, 'master_event', ev.id, 'create', { masterNo: b.masterNo, awbs: awbs.length });
    return ev;
  }

  @Delete(':id') @RequirePermission('tracking:delete')
  async remove(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const e = await this.prisma.masterTrackingEvent.findUnique({ where: { id } });
    if (!e) throw new NotFoundException();
    await this.prisma.$transaction([
      this.prisma.trackingEvent.deleteMany({ where: { externalKey: `master:${id}` } }),
      this.prisma.masterTrackingEvent.delete({ where: { id } }),
    ]);
    await audit(this.prisma, u.id, 'master_event', id, 'delete', { masterNo: e.masterNo, description: e.description });
    return { ok: true };
  }
}

// ------------------------------------------------------------------ weight bags

const WbList = z.object({ from: ymd.optional(), to: ymd.optional(), q: z.string().trim().max(40).optional() });
const BagWeights = z.object({ bags: z.array(z.object({ id: z.string(), scaleWeight: z.coerce.number().min(0).max(100_000).nullable() })).min(1).max(500) });

@Controller('weight-bags')
export class WeightBagsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('manifest:view')
  async list(@ZodQuery(WbList) q: z.infer<typeof WbList>, @CurrentUser() u: AuthUser) {
    const term = q.q?.toUpperCase();
    const hubIds = u.permissions.includes('*') || !u.hubIds.length ? undefined : u.hubIds;
    const ms = await this.prisma.manifest.findMany({
      where: {
        createdAt: q.from && q.to ? istRange(q.from, q.to) : undefined, hubId: hubIds ? { in: hubIds } : undefined,
        OR: term ? [{ manifestNo: { contains: term } }, { mawbNo: { contains: term } }, { runNo: { contains: term } }] : undefined,
      },
      include: { hub: { select: { code: true } }, vendor: { select: { code: true } }, bags: { select: { weight: true, scaleWeight: true, shipments: { select: { actualWeight: true } } } } },
      orderBy: { createdAt: 'desc' }, take: 300,
    });
    return ms.map((m) => {
      const awbWt = m.bags.reduce((s, b) => s.add(b.shipments.reduce((t, x) => t.add(x.actualWeight), D(0))), D(0));
      const bagWt = m.bags.reduce((s, b) => s.add(b.weight ?? 0), D(0));
      const weighed = m.bags.filter((b) => b.scaleWeight !== null);
      const scale = weighed.reduce((s, b) => s.add(b.scaleWeight!), D(0));
      return {
        id: m.id, manifestNo: m.manifestNo, runNo: m.runNo, mawbNo: m.mawbNo, hub: m.hub.code, vendor: m.vendor.code, status: m.status, createdAt: m.createdAt,
        totalBags: m.bags.length, weighedBags: weighed.length, awbWeight: awbWt.toNumber(), manifestWeight: bagWt.toNumber(), scaleWeight: weighed.length ? scale.toNumber() : null,
        difference: weighed.length ? scale.sub(bagWt).toDecimalPlaces(3).toNumber() : null,
      };
    });
  }

  @Get(':manifestId') @RequirePermission('manifest:view')
  async bags(@Param('manifestId') id: string) {
    const m = await this.prisma.manifest.findUnique({
      where: { id },
      include: { bags: { orderBy: { bagNo: 'asc' }, select: { id: true, bagNo: true, destination: true, weight: true, scaleWeight: true, scaleAt: true, _count: { select: { shipments: true } }, shipments: { select: { actualWeight: true, pieces: true } } } } },
    });
    if (!m) throw new NotFoundException('Manifest not found');
    return {
      id: m.id, manifestNo: m.manifestNo, mawbNo: m.mawbNo, runNo: m.runNo,
      bags: m.bags.map((b) => ({ id: b.id, bagNo: b.bagNo, destination: b.destination, awbs: b._count.shipments, pieces: b.shipments.reduce((s, x) => s + x.pieces, 0), awbWeight: b.shipments.reduce((s, x) => s.add(x.actualWeight), D(0)).toNumber(), weight: b.weight, scaleWeight: b.scaleWeight, scaleAt: b.scaleAt })),
    };
  }

  @Patch(':manifestId') @RequirePermission('manifest:update')
  async save(@Param('manifestId') id: string, @ZodBody(BagWeights) b: z.infer<typeof BagWeights>, @CurrentUser() u: AuthUser) {
    const bags = await this.prisma.bag.findMany({ where: { manifestId: id }, select: { id: true } });
    const own = new Set(bags.map((x) => x.id));
    const bad = b.bags.find((x) => !own.has(x.id));
    if (bad) throw new BadRequestException('A bag is not on this manifest');
    const now = new Date();
    await this.prisma.$transaction(b.bags.map((x) => this.prisma.bag.update({ where: { id: x.id }, data: { scaleWeight: x.scaleWeight, scaleAt: x.scaleWeight === null ? null : now } })));
    await audit(this.prisma, u.id, 'manifest', id, 'bag_scale_weights', b);
    return this.bags(id);
  }
}

// ------------------------------------------------------------------ weight / charge comparison

const CompareSchema = z.object({
  kind: z.enum(['WEIGHT', 'CHARGE']),
  referenceNo: z.string().trim().min(1).max(60),
  vendorId: z.string().optional(),
  notes: optStr(300),
  csv: z.string().min(5).max(5_000_000),
  /** tolerance: kg for weight, rupees for charge */
  tolerance: z.coerce.number().min(0).max(100_000).optional(),
});
const pick = (row: Record<string, string>, names: string[]) => {
  const k = Object.keys(row).find((x) => names.includes(x.trim().toLowerCase().replace(/[^a-z0-9]/g, '')));
  return k ? row[k]?.trim() : undefined;
};

@Controller('vendor-comparisons')
export class VendorComparisonsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('purchase:view')
  async list(@ZodQuery(z.object({ kind: z.enum(['WEIGHT', 'CHARGE']).optional(), q: z.string().optional() })) q: { kind?: string; q?: string }) {
    return this.prisma.vendorComparison.findMany({
      where: { kind: q.kind, referenceNo: q.q ? { contains: q.q } : undefined },
      select: { id: true, kind: true, referenceNo: true, vendorId: true, notes: true, summary: true, createdAt: true, createdById: true },
      orderBy: { createdAt: 'desc' }, take: 300,
    });
  }

  @Get(':id') @RequirePermission('purchase:view')
  async get(@Param('id') id: string) {
    const c = await this.prisma.vendorComparison.findUnique({ where: { id } });
    if (!c) throw new NotFoundException();
    return c;
  }

  @Get(':id/export.csv') @RequirePermission('purchase:export')
  async csv(@Param('id') id: string, @Res() res: Response) {
    const c = await this.get(id);
    const unit = c.kind === 'WEIGHT' ? 'kg' : 'amount';
    const line = (x: unknown[]) => x.map(csvCell).join(',');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${c.kind.toLowerCase()}-comparison-${c.referenceNo.replace(/\W+/g, '-')}.csv"`);
    res.send('\uFEFF' + [line(['Ref in file', 'AWB', `Our ${unit}`, `Vendor ${unit}`, 'Difference', 'Status']), ...(c.lines as any[]).map((l) => line([l.ref, l.awbNo ?? '', l.ours, l.theirs, l.diff, l.status]))].join('\r\n'));
  }

  /**
   * CSV columns (header names are matched loosely): AWB / Forwarding / Tracking / Reference,
   * and Weight (WEIGHT) or Amount / Charge / Total (CHARGE).
   */
  @Post() @RequirePermission('purchase:import')
  async create(@ZodBody(CompareSchema) b: z.infer<typeof CompareSchema>, @CurrentUser() u: AuthUser) {
    let rows: Record<string, string>[];
    try { rows = csvObjects(b.csv); } catch { throw new BadRequestException('Could not read the CSV file'); }
    if (!rows.length) throw new BadRequestException('The file has no rows');
    if (rows.length > 20_000) throw new BadRequestException('At most 20,000 rows per file');
    const refNames = ['awb', 'awbno', 'awbnumber', 'forwarding', 'forwardingno', 'forwardingnumber', 'tracking', 'trackingno', 'trackingnumber', 'reference', 'referenceno', 'ref', 'parcelno'];
    const valNames = b.kind === 'WEIGHT' ? ['weight', 'chargeableweight', 'billedweight', 'vendorweight', 'wt', 'chgwt'] : ['amount', 'charge', 'charges', 'total', 'grandtotal', 'billedamount', 'freight'];
    const parsed = rows.map((r) => ({ ref: (pick(r, refNames) ?? '').toUpperCase(), theirs: Number(pick(r, valNames)) }));
    if (parsed.every((p) => !p.ref)) throw new BadRequestException(`No AWB / forwarding column found. Use a header like "AWB" and "${b.kind === 'WEIGHT' ? 'Weight' : 'Amount'}".`);
    const refs = [...new Set(parsed.map((p) => p.ref).filter(Boolean))];
    const ships: { id: string; awbNo: string; forwardingNo: string | null; forwardingNo2: string | null; chargeableWeight: Prisma.Decimal; purchaseAmount: Prisma.Decimal | null; vendorCost: Prisma.Decimal | null }[] = [];
    for (let i = 0; i < refs.length; i += 1000) {
      const chunk = refs.slice(i, i + 1000);
      ships.push(...(await this.prisma.shipment.findMany({
        where: { OR: [{ awbNo: { in: chunk } }, { forwardingNo: { in: chunk } }, { forwardingNo2: { in: chunk } }] },
        select: { id: true, awbNo: true, forwardingNo: true, forwardingNo2: true, chargeableWeight: true, purchaseAmount: true, vendorCost: true },
      })));
    }
    const find = (ref: string) => ships.find((s) => s.awbNo === ref || s.forwardingNo === ref || s.forwardingNo2 === ref);
    const tol = b.tolerance ?? (b.kind === 'WEIGHT' ? 0 : 1);
    const seen = new Set<string>();
    const lines = parsed.filter((p) => p.ref).map((p) => {
      const s = find(p.ref);
      if (!Number.isFinite(p.theirs)) return { ref: p.ref, awbNo: s?.awbNo ?? null, shipmentId: s?.id ?? null, ours: null, theirs: null, diff: null, status: 'BAD_VALUE' };
      if (!s) return { ref: p.ref, awbNo: null, shipmentId: null, ours: null, theirs: p.theirs, diff: null, status: 'NOT_FOUND' };
      const dup = seen.has(s.id);
      seen.add(s.id);
      const oursRaw = b.kind === 'WEIGHT' ? s.chargeableWeight : (s.vendorCost ?? s.purchaseAmount);
      if (oursRaw === null) return { ref: p.ref, awbNo: s.awbNo, shipmentId: s.id, ours: null, theirs: p.theirs, diff: null, status: 'NO_COST' };
      const ours = Number(oursRaw);
      const diff = Math.round((p.theirs - ours) * 1000) / 1000;
      const status = dup ? 'DUPLICATE' : Math.abs(diff) <= tol ? 'MATCHED' : diff > 0 ? 'HIGHER' : 'LOWER';
      return { ref: p.ref, awbNo: s.awbNo, shipmentId: s.id, ours, theirs: p.theirs, diff, status };
    });
    const count = (st: string) => lines.filter((l) => l.status === st).length;
    const summary = {
      rows: lines.length, matched: count('MATCHED'), higher: count('HIGHER'), lower: count('LOWER'), notFound: count('NOT_FOUND'), noCost: count('NO_COST'), duplicate: count('DUPLICATE'), badValue: count('BAD_VALUE'),
      extra: Math.round(lines.reduce((s, l) => s + (l.status === 'HIGHER' ? l.diff! : 0), 0) * 1000) / 1000, tolerance: tol,
    };
    const c = await this.prisma.vendorComparison.create({ data: { kind: b.kind, referenceNo: b.referenceNo, vendorId: b.vendorId ?? null, notes: b.notes ?? null, lines: lines as any, summary: summary as any, createdById: u.id } });
    await audit(this.prisma, u.id, 'vendor_comparison', c.id, 'create', { kind: b.kind, referenceNo: b.referenceNo, summary });
    return c;
  }

  @Delete(':id') @RequirePermission('purchase:delete')
  async remove(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await this.get(id);
    await this.prisma.vendorComparison.delete({ where: { id } });
    await audit(this.prisma, u.id, 'vendor_comparison', id, 'delete');
    return { ok: true };
  }
}

@Module({
  providers: [SpotRateService, PortalGuard],
  controllers: [SpotRatesController, PortalSpotRatesController, MasterEventsController, WeightBagsController, VendorComparisonsController],
})
export class OpsExtrasModule {}
