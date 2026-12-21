import { fmtRequired } from '../common/validators';
import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { ci } from '../common/db';
import { istEnd, istStart } from '../common/dates';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { assertHub, onlyOwn, yymmdd } from '../common/scope';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery, patchOf } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const PickupSchema = z.object({
  customerId: z.string(),
  hubId: z.string(),
  contactName: z.string().trim().min(1).max(120),
  phone: fmtRequired('phone'),
  address: z.object({
    line1: z.string().trim().min(1).max(200),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(1).max(80),
    state: z.string().trim().max(80).optional(),
    pincode: z.string().trim().max(20).optional(),
  }),
  pickupDate: z.coerce.date(),
  timeSlot: z.string().trim().max(40).optional(),
  pieces: z.coerce.number().int().positive().default(1),
  weight: z.coerce.number().min(0).optional(),
  remarks: z.string().trim().max(300).optional(),
  priority: z.boolean().default(false),
  tokenNo: z.string().trim().max(40).optional(),
  commitId: z.string().trim().max(40).optional(),
  poNumber: z.string().trim().max(40).optional(),
  estimateNo: z.string().trim().max(40).optional(),
  serviceCode: z.string().trim().max(40).optional(),
  boxes: z.array(z.object({ length: z.coerce.number().min(0), breadth: z.coerce.number().min(0), height: z.coerce.number().min(0), weight: z.coerce.number().min(0), count: z.coerce.number().int().min(1).max(999).default(1) })).max(200).optional(),
});
const PickupUpdateSchema = patchOf(PickupSchema.omit({ customerId: true }));
const ListSchema = z.object({
  status: z.enum(['PENDING', 'ASSIGNED', 'PICKED', 'FAILED', 'CANCELLED']).optional(),
  hubId: z.string().optional(),
  customerId: z.string().optional(),
  date: z.coerce.date().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  q: z.string().trim().max(40).optional(), // pickup no., token, PO, contact
  priority: z.enum(['true', 'false']).optional(),
});
const SheetSchema = z.object({
  hubId: z.string(), assignedToId: z.string(), date: z.coerce.date(), pickupIds: z.array(z.string()).min(1),
  routeName: z.string().trim().max(60).optional(), vehicleNo: z.string().trim().max(20).optional(), controllerId: z.string().optional(), remarks: z.string().trim().max(300).optional(),
  routeCode: z.string().trim().max(30).optional(), vehicleDetail: z.string().trim().max(100).optional(), driverName: z.string().trim().max(80).optional(),
});
/** ITD pickup sheet row: dockets, amount collected, AWBs / PCS received, volume weight. */
const SheetRowSchema = z.object({
  dockets: z.coerce.number().int().min(0).max(100_000).nullable().optional(),
  amount: z.coerce.number().min(0).max(100_000_000).nullable().optional(),
  awbsReceived: z.coerce.number().int().min(0).max(100_000).nullable().optional(),
  pcsReceived: z.coerce.number().int().min(0).max(1_000_000).nullable().optional(),
  volWeight: z.coerce.number().min(0).max(1_000_000).nullable().optional(),
  remarks: z.string().trim().max(300).optional(),
});
const ResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('PICKED'), awbNos: z.array(z.string().trim().min(1)).default([]), pieces: z.coerce.number().int().positive().optional(), weight: z.coerce.number().min(0).optional() }),
  z.object({ status: z.literal('FAILED'), reason: z.string().trim().min(3).max(300) }),
]);

const dayRange = (d: Date) => ({ gte: istStart(d), lte: istEnd(d) });
/** With a dimension grid, PCS and weight come from it unless typed. */
const fromBoxes = (b: { boxes?: { weight: number; count: number }[]; pieces?: number; weight?: number }) =>
  b.boxes?.length ? { pieces: b.boxes.reduce((n, x) => n + x.count, 0), weight: b.weight ?? Math.round(b.boxes.reduce((t, x) => t + x.weight * x.count, 0) * 1000) / 1000 } : {};

@Injectable()
export class PickupsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(b: z.infer<typeof PickupSchema>, user: AuthUser) {
    assertHub(user, b.hubId);
    if (user.customerId && user.customerId !== b.customerId) throw new ForbiddenException();
    const customer = await this.prisma.customer.findUnique({ where: { id: b.customerId } });
    if (!customer?.active) throw new BadRequestException('Customer not found or inactive');
    return this.prisma.$transaction(async (tx) => {
      const pickupNo = await nextNumber(tx, `PU${yymmdd()}`, 4);
      return tx.pickupRequest.create({ data: { ...b, ...fromBoxes(b), pickupNo, createdById: user.id } });
    });
  }

  list(q: z.infer<typeof ListSchema>, user: AuthUser) {
    const where: Prisma.PickupRequestWhereInput = {
      status: q.status,
      hubId: q.hubId,
      customerId: user.customerId ?? q.customerId,
      pickupDate: q.date ? dayRange(q.date) : q.from || q.to ? { gte: q.from ? istStart(q.from) : undefined, lte: q.to ? istEnd(q.to) : undefined } : undefined,
      priority: q.priority ? q.priority === 'true' : undefined,
      OR: q.q ? ['pickupNo', 'tokenNo', 'poNumber', 'estimateNo', 'commitId', 'contactName', 'phone'].map((f) => ({ [f]: { contains: q.q, ...ci() } })) : undefined,
    };
    if (onlyOwn(user, 'pickup:create')) where.pickupSheet = { assignedToId: user.id };
    else if (!user.permissions.includes('*') && user.hubIds.length) where.hubId = { in: q.hubId ? [q.hubId].filter((h) => user.hubIds.includes(h)) : user.hubIds };
    return this.prisma.pickupRequest.findMany({
      where,
      orderBy: [{ pickupDate: 'desc' }, { priority: 'desc' }, { createdAt: 'desc' }],
      take: 500,
      include: { customer: { select: { code: true, name: true } }, hub: { select: { code: true } }, pickupSheet: { select: { sheetNo: true, assignedTo: { select: { name: true } } } } },
    });
  }

  async get(id: string, user: AuthUser) {
    const p = await this.prisma.pickupRequest.findFirst({
      where: { OR: [{ id }, { pickupNo: id.toUpperCase() }] },
      include: { customer: true, hub: true, pickupSheet: { include: { assignedTo: { select: { id: true, name: true } } } }, shipments: { select: { id: true, awbNo: true, status: true } } },
    });
    if (!p) throw new NotFoundException('Pickup not found');
    if (user.customerId && p.customerId !== user.customerId) throw new NotFoundException('Pickup not found');
    if (onlyOwn(user, 'pickup:create') && p.pickupSheet?.assignedToId !== user.id) throw new NotFoundException('Pickup not found');
    return p;
  }

  /** Edit while it is not yet on a sheet (or after a failed attempt). */
  async update(id: string, b: z.infer<typeof PickupUpdateSchema>, user: AuthUser) {
    const p = await this.get(id, user);
    if (!['PENDING', 'FAILED'].includes(p.status)) throw new BadRequestException(`Pickup is ${p.status}; only pending or failed pickups can be edited`);
    if (b.hubId) assertHub(user, b.hubId);
    await this.prisma.pickupRequest.update({ where: { id: p.id }, data: { ...b, ...(b.boxes ? fromBoxes({ ...b, boxes: b.boxes }) : {}) } });
    await audit(this.prisma, user.id, 'pickup', p.id, 'update', b);
    return this.get(p.id, user);
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    const p = await this.get(id, user);
    if (!['PENDING', 'ASSIGNED'].includes(p.status)) throw new BadRequestException(`Pickup is ${p.status}`);
    await this.prisma.pickupRequest.update({ where: { id: p.id }, data: { status: 'CANCELLED', statusReason: reason, pickupSheetId: null } });
    await audit(this.prisma, user.id, 'pickup', p.id, 'cancel', { reason });
    return this.get(p.id, user);
  }

  /** Field result: picked (optionally linking the AWBs collected) or failed with a reason. */
  async result(id: string, r: z.infer<typeof ResultSchema>, user: AuthUser) {
    const p = await this.get(id, user);
    if (p.status !== 'ASSIGNED') throw new BadRequestException(`Pickup is ${p.status}; only assigned pickups can be updated`);
    if (r.status === 'FAILED') {
      // Goes back to the pool so it can be put on another sheet.
      await this.prisma.pickupRequest.update({ where: { id: p.id }, data: { status: 'FAILED', statusReason: r.reason } });
    } else {
      const awbs = [...new Set(r.awbNos.map((a) => a.toUpperCase()))];
      const ships = awbs.length ? await this.prisma.shipment.findMany({ where: { awbNo: { in: awbs } } }) : [];
      const missing = awbs.filter((a) => !ships.some((s) => s.awbNo === a));
      if (missing.length) throw new BadRequestException(`AWB not found: ${missing.join(', ')}`);
      const wrong = ships.filter((s) => s.customerId !== p.customerId);
      if (wrong.length) throw new BadRequestException(`AWB of another customer: ${wrong.map((s) => s.awbNo).join(', ')}`);
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        await tx.pickupRequest.update({ where: { id: p.id }, data: { status: 'PICKED', pickedAt: now, pieces: r.pieces, weight: r.weight } });
        for (const s of ships) {
          await tx.shipment.update({
            where: { id: s.id },
            data: {
              pickupRequestId: p.id,
              status: s.status === 'BOOKED' ? 'PICKED_UP' : undefined,
              events: { create: { code: 'PICKED_UP', description: `Picked up (${p.pickupNo})`, location: (p.address as any)?.city, eventAt: now, source: 'SYSTEM', createdById: user.id } },
            },
          });
        }
      });
    }
    await audit(this.prisma, user.id, 'pickup', p.id, r.status.toLowerCase(), r);
    return this.get(p.id, user);
  }

  async createSheet(b: z.infer<typeof SheetSchema>, user: AuthUser) {
    assertHub(user, b.hubId);
    const boy = await this.prisma.user.findUnique({ where: { id: b.assignedToId } });
    if (!boy?.active) throw new BadRequestException('Pickup person not found or disabled');
    return this.prisma.$transaction(async (tx) => {
      const pickups = await tx.pickupRequest.findMany({ where: { id: { in: b.pickupIds } } });
      if (pickups.length !== b.pickupIds.length) throw new BadRequestException('Some pickups were not found');
      const bad = pickups.filter((p) => !['PENDING', 'FAILED'].includes(p.status) || p.hubId !== b.hubId);
      if (bad.length) throw new BadRequestException(`Not available for this sheet: ${bad.map((p) => `${p.pickupNo} (${p.status})`).join(', ')}`);
      const sheetNo = await nextNumber(tx, `PS${yymmdd()}`, 3);
      const sheet = await tx.pickupSheet.create({ data: { sheetNo, hubId: b.hubId, assignedToId: b.assignedToId, date: b.date, routeName: b.routeName, routeCode: b.routeCode, vehicleNo: b.vehicleNo, vehicleDetail: b.vehicleDetail, driverName: b.driverName, controllerId: b.controllerId, remarks: b.remarks, createdById: user.id } });
      await tx.pickupRequest.updateMany({ where: { id: { in: b.pickupIds } }, data: { pickupSheetId: sheet.id, status: 'ASSIGNED', statusReason: null } });
      return sheet;
    });
  }

  sheets(user: AuthUser) {
    const where: Prisma.PickupSheetWhereInput = onlyOwn(user, 'pickup:create') ? { assignedToId: user.id } : {};
    return this.prisma.pickupSheet.findMany({
      where,
      orderBy: { date: 'desc' },
      take: 200,
      include: { hub: { select: { code: true } }, assignedTo: { select: { name: true } }, _count: { select: { pickups: true } } },
    });
  }

  async sheet(id: string, user: AuthUser) {
    const s = await this.prisma.pickupSheet.findFirst({
      where: { OR: [{ id }, { sheetNo: id.toUpperCase() }] },
      include: { hub: true, assignedTo: { select: { id: true, name: true, phone: true } }, pickups: { include: { customer: { select: { code: true, name: true } } }, orderBy: [{ priority: 'desc' }, { pickupNo: 'asc' }] } },
    });
    if (!s) throw new NotFoundException('Pickup sheet not found');
    if (onlyOwn(user, 'pickup:create') && s.assignedToId !== user.id) throw new NotFoundException('Pickup sheet not found');
    const controller = s.controllerId ? await this.prisma.user.findUnique({ where: { id: s.controllerId }, select: { id: true, name: true } }) : null;
    return { ...s, controller };
  }

  async sheetRow(id: string, pickupId: string, b: z.infer<typeof SheetRowSchema>, user: AuthUser) {
    const s = await this.sheet(id, user);
    if (s.closed) throw new BadRequestException('Pickup sheet is closed');
    if (!s.pickups.some((p) => p.id === pickupId)) throw new NotFoundException('Pickup is not on this sheet');
    await this.prisma.pickupRequest.update({ where: { id: pickupId }, data: b });
    await audit(this.prisma, user.id, 'pickup', pickupId, 'sheet_row', b);
    return this.sheet(s.id, user);
  }

  async closeSheet(id: string, user: AuthUser) {
    const s = await this.sheet(id, user);
    const open = s.pickups.filter((p) => p.status === 'ASSIGNED');
    if (open.length) throw new BadRequestException(`Enter a result for: ${open.map((p) => p.pickupNo).join(', ')}`);
    await this.prisma.pickupSheet.update({ where: { id: s.id }, data: { closed: true } });
    return this.sheet(s.id, user);
  }
}

@Controller()
export class PickupsController {
  constructor(private readonly svc: PickupsService) {}

  @Get('pickups') @RequirePermission('pickup:view')
  list(@ZodQuery(ListSchema) q: z.infer<typeof ListSchema>, @CurrentUser() u: AuthUser) { return this.svc.list(q, u); }
  @Post('pickups') @RequirePermission('pickup:create')
  create(@ZodBody(PickupSchema) b: z.infer<typeof PickupSchema>, @CurrentUser() u: AuthUser) { return this.svc.create(b, u); }
  @Get('pickups/:id') @RequirePermission('pickup:view')
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.get(id, u); }
  @Patch('pickups/:id') @RequirePermission('pickup:update')
  update(@Param('id') id: string, @ZodBody(PickupUpdateSchema) b: z.infer<typeof PickupUpdateSchema>, @CurrentUser() u: AuthUser) { return this.svc.update(id, b, u); }
  @Post('pickups/:id/result') @RequirePermission('pickup:update')
  result(@Param('id') id: string, @ZodBody(ResultSchema) b: z.infer<typeof ResultSchema>, @CurrentUser() u: AuthUser) { return this.svc.result(id, b, u); }
  @Post('pickups/:id/cancel') @RequirePermission('pickup:delete')
  cancel(@Param('id') id: string, @ZodBody(z.object({ reason: z.string().trim().min(3) })) b: { reason: string }, @CurrentUser() u: AuthUser) { return this.svc.cancel(id, b.reason, u); }

  @Get('pickup-sheets') @RequirePermission('pickup:view')
  sheets(@CurrentUser() u: AuthUser) { return this.svc.sheets(u); }
  @Post('pickup-sheets') @RequirePermission('pickup:create')
  createSheet(@ZodBody(SheetSchema) b: z.infer<typeof SheetSchema>, @CurrentUser() u: AuthUser) { return this.svc.createSheet(b, u); }
  @Get('pickup-sheets/:id') @RequirePermission('pickup:view')
  sheet(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.sheet(id, u); }
  @Patch('pickup-sheets/:id/rows/:pickupId') @RequirePermission('pickup:update')
  sheetRow(@Param('id') id: string, @Param('pickupId') pid: string, @ZodBody(SheetRowSchema) b: z.infer<typeof SheetRowSchema>, @CurrentUser() u: AuthUser) { return this.svc.sheetRow(id, pid, b, u); }
  @Post('pickup-sheets/:id/close') @RequirePermission('pickup:update')
  close(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.closeSheet(id, u); }
}

@Module({ providers: [PickupsService], controllers: [PickupsController], exports: [PickupsService] })
export class PickupsModule {}
