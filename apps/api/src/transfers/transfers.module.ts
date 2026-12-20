import { BadRequestException, Controller, Get, Injectable, Module, NotFoundException, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { assertHub, yymmdd } from '../common/scope';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../generated/prisma/client';
import { ci } from '../common/db';
import { istEnd, istStart } from '../common/dates';
import { FINAL_STATUSES } from '../shipments/status';

const CreateSchema = z
  .object({ fromHubId: z.string(), toHubId: z.string(), vehicleNo: z.string().trim().max(20).optional(), driverName: z.string().trim().max(60).optional(), remarks: z.string().trim().max(300).optional() })
  .refine((t) => t.fromHubId !== t.toHubId, { message: 'From and to hub must differ', path: ['toHubId'] });
const AwbSchema = z.object({ awbNo: z.string().trim().min(1) });
const ListSchema = z.object({
  status: z.enum(['OPEN', 'DISPATCHED', 'RECEIVED']).optional(),
  incoming: z.enum(['true', 'false']).optional(),
  fromHubId: z.string().optional(),
  toHubId: z.string().optional(),
  q: z.string().trim().max(40).optional(), // transfer no. / vehicle / driver
  awbNo: z.string().trim().max(40).optional(), // AWB, forwarding or reference no.
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
type ListQ = z.infer<typeof ListSchema>;
/** An AWB scanned by its AWB, forwarding or reference number. */
const byAnyNo = (no: string): Prisma.ShipmentWhereInput => ({ OR: [{ awbNo: no.toUpperCase() }, { forwardingNo: no }, { referenceNo: no }] });

/** Hub-to-hub movement of loose AWBs (e.g. branch -> gateway). Bagged AWBs travel on a vendor manifest instead. */
@Injectable()
export class TransfersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(b: z.infer<typeof CreateSchema>, user: AuthUser) {
    assertHub(user, b.fromHubId);
    return this.prisma.$transaction(async (tx) => {
      const transferNo = await nextNumber(tx, `TM${yymmdd()}`, 3);
      return tx.transferManifest.create({ data: { ...b, transferNo, createdById: user.id } });
    });
  }

  private mine(user: AuthUser) {
    return user.permissions.includes('*') || user.hubIds.length === 0 ? undefined : { in: user.hubIds };
  }

  /** List with the ITD incoming columns: AWBs, PCS, weight, and what is still to be received. */
  async list(q: ListQ, user: AuthUser) {
    const mine = this.mine(user);
    const and: Prisma.TransferManifestWhereInput[] = [
      q.incoming === 'true' ? { status: 'DISPATCHED', toHubId: mine } : { status: q.status, OR: mine ? [{ fromHubId: mine }, { toHubId: mine }] : undefined },
    ];
    if (q.fromHubId) and.push({ fromHubId: q.fromHubId });
    if (q.toHubId) and.push({ toHubId: q.toHubId });
    if (q.q) and.push({ OR: [{ transferNo: { contains: q.q.toUpperCase(), ...ci() } }, { vehicleNo: { contains: q.q, ...ci() } }, { driverName: { contains: q.q, ...ci() } }] });
    if (q.awbNo) and.push({ items: { some: { shipment: byAnyNo(q.awbNo) } } });
    if (q.from || q.to) and.push({ createdAt: { gte: q.from ? istStart(q.from) : undefined, lte: q.to ? istEnd(q.to) : undefined } });
    const rows = await this.prisma.transferManifest.findMany({
      where: { AND: and },
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: {
        fromHub: { select: { code: true } }, toHub: { select: { code: true } }, _count: { select: { items: true } },
        items: { select: { receivedAt: true, shipment: { select: { pieces: true, actualWeight: true } } } },
      },
    });
    return rows.map(({ items, ...t }) => {
      const open = items.filter((i) => !i.receivedAt);
      return {
        ...t,
        awbCount: items.length,
        pieces: items.reduce((n, i) => n + i.shipment.pieces, 0),
        weight: Math.round(items.reduce((w, i) => w + Number(i.shipment.actualWeight), 0) * 1000) / 1000,
        awbRemaining: open.length,
        pcsRemaining: open.reduce((n, i) => n + i.shipment.pieces, 0),
      };
    });
  }

  /** ITD "Get all incoming AWB": every AWB on its way to my hubs and not received yet. */
  async incomingAwbs(user: AuthUser) {
    const items = await this.prisma.transferItem.findMany({
      where: { receivedAt: null, transfer: { status: 'DISPATCHED', toHubId: this.mine(user) } },
      include: {
        transfer: { select: { id: true, transferNo: true, dispatchedAt: true, vehicleNo: true, fromHub: { select: { code: true } }, toHub: { select: { code: true } } } },
        shipment: { select: { id: true, awbNo: true, forwardingNo: true, referenceNo: true, destCountry: true, destCity: true, pieces: true, actualWeight: true, status: true, customer: { select: { code: true } } } },
      },
      orderBy: [{ transfer: { dispatchedAt: 'asc' } }],
      take: 2000,
    });
    return items.map((i) => ({ ...i.shipment, transfer: i.transfer }));
  }

  /** Receive a scanned AWB on whichever incoming transfer it is on. */
  async receiveAny(no: string, user: AuthUser) {
    const item = await this.prisma.transferItem.findFirst({
      where: { receivedAt: null, transfer: { status: 'DISPATCHED', toHubId: this.mine(user) }, shipment: byAnyNo(no) },
      select: { transferId: true, shipment: { select: { awbNo: true } } },
    });
    if (!item) throw new NotFoundException(`${no} is not on any incoming transfer for your hub`);
    const t = await this.receive(item.transferId, item.shipment.awbNo, user);
    return { awbNo: item.shipment.awbNo, transferNo: t.transferNo, status: t.status, remaining: t.items.filter((i) => !i.receivedAt).length };
  }

  async get(id: string) {
    const t = await this.prisma.transferManifest.findFirst({
      where: { OR: [{ id }, { transferNo: id.toUpperCase() }] },
      include: {
        fromHub: true,
        toHub: true,
        items: { orderBy: { shipment: { awbNo: 'asc' } }, include: { shipment: { select: { id: true, awbNo: true, forwardingNo: true, referenceNo: true, destCountry: true, pieces: true, actualWeight: true, status: true } } } },
      },
    });
    if (!t) throw new NotFoundException('Transfer manifest not found');
    return t;
  }

  async add(id: string, awbNo: string, user: AuthUser) {
    const t = await this.get(id);
    assertHub(user, t.fromHubId);
    if (t.status !== 'OPEN') throw new BadRequestException(`Transfer is ${t.status}`);
    const s = await this.prisma.shipment.findUnique({ where: { awbNo: awbNo.toUpperCase() } });
    if (!s) throw new NotFoundException(`AWB ${awbNo} not found`);
    if (FINAL_STATUSES.includes(s.status)) throw new BadRequestException(`AWB ${s.awbNo} is ${s.status}`);
    if (s.bagId) throw new BadRequestException(`AWB ${s.awbNo} is in a bag; it moves with its manifest`);
    if (s.hubId && s.hubId !== t.fromHubId) throw new BadRequestException(`AWB ${s.awbNo} is at another hub`);
    const open = await this.prisma.transferItem.findFirst({ where: { shipmentId: s.id, receivedAt: null, transfer: { status: { not: 'RECEIVED' } } }, include: { transfer: true } });
    if (open) throw new BadRequestException(`AWB ${s.awbNo} is already on ${open.transfer.transferNo}`);
    await this.prisma.transferItem.create({ data: { transferId: t.id, shipmentId: s.id } });
    return this.get(t.id);
  }

  async remove(id: string, awbNo: string, user: AuthUser) {
    const t = await this.get(id);
    assertHub(user, t.fromHubId);
    if (t.status !== 'OPEN') throw new BadRequestException(`Transfer is ${t.status}`);
    const item = t.items.find((i) => i.shipment.awbNo === awbNo.toUpperCase());
    if (!item) throw new NotFoundException('AWB is not on this transfer');
    await this.prisma.transferItem.delete({ where: { id: item.id } });
    return this.get(t.id);
  }

  async dispatch(id: string, user: AuthUser) {
    const t = await this.get(id);
    assertHub(user, t.fromHubId);
    if (t.status !== 'OPEN') throw new BadRequestException(`Transfer is ${t.status}`);
    if (!t.items.length) throw new BadRequestException('Transfer has no AWBs');
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.transferManifest.update({ where: { id: t.id }, data: { status: 'DISPATCHED', dispatchedAt: now } });
      await tx.trackingEvent.createMany({
        data: t.items.map((i) => ({ shipmentId: i.shipmentId, code: 'IN_TRANSIT', description: `Dispatched from ${t.fromHub.name} to ${t.toHub.name} (${t.transferNo})`, location: t.fromHub.city ?? undefined, eventAt: now, source: 'SYSTEM' as const, createdById: user.id })),
      });
    });
    await audit(this.prisma, user.id, 'transfer', t.id, 'dispatch');
    return this.get(t.id);
  }

  /** Receiving hub scans each AWB. When all are in, the transfer closes itself. */
  async receive(id: string, awbNo: string, user: AuthUser) {
    const t = await this.get(id);
    assertHub(user, t.toHubId);
    if (t.status !== 'DISPATCHED') throw new BadRequestException(`Transfer is ${t.status}`);
    const no = awbNo.trim();
    const item = t.items.find((i) => i.shipment.awbNo === no.toUpperCase() || (!!no && (i.shipment.forwardingNo === no || i.shipment.referenceNo === no)));
    if (!item) throw new BadRequestException(`AWB ${awbNo} is not on this transfer (excess)`);
    if (item.receivedAt) throw new BadRequestException(`AWB ${item.shipment.awbNo} already received`);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.transferItem.update({ where: { id: item.id }, data: { receivedAt: now, receivedById: user.id } });
      const s = await tx.shipment.findUniqueOrThrow({ where: { id: item.shipmentId } });
      await tx.shipment.update({
        where: { id: s.id },
        data: {
          hubId: t.toHubId,
          inScannedAt: s.inScannedAt ?? now,
          status: FINAL_STATUSES.includes(s.status) ? undefined : 'IN_SCANNED',
          events: { create: { code: 'ARRIVED', description: `Received at ${t.toHub.name}`, location: t.toHub.city ?? undefined, eventAt: now, source: 'SYSTEM', createdById: user.id } },
        },
      });
      const left = await tx.transferItem.count({ where: { transferId: t.id, receivedAt: null } });
      if (left === 0) await tx.transferManifest.update({ where: { id: t.id }, data: { status: 'RECEIVED', receivedAt: now } });
    });
    return this.get(t.id);
  }

  /** Close with shortage: AWBs not scanned stay with the sending hub and are listed in remarks. */
  async closeShort(id: string, user: AuthUser) {
    const t = await this.get(id);
    assertHub(user, t.toHubId);
    if (t.status !== 'DISPATCHED') throw new BadRequestException(`Transfer is ${t.status}`);
    const short = t.items.filter((i) => !i.receivedAt).map((i) => i.shipment.awbNo);
    await this.prisma.transferManifest.update({
      where: { id: t.id },
      data: { status: 'RECEIVED', receivedAt: new Date(), remarks: [t.remarks, short.length ? `Short: ${short.join(', ')}` : null].filter(Boolean).join(' | ') },
    });
    await audit(this.prisma, user.id, 'transfer', t.id, 'close_short', { short });
    return this.get(t.id);
  }
}

@Controller('transfers')
export class TransfersController {
  constructor(private readonly svc: TransfersService) {}

  @Get() @RequirePermission('transfer:view')
  list(@ZodQuery(ListSchema) q: ListQ, @CurrentUser() u: AuthUser) { return this.svc.list(q, u); }
  @Get('incoming-awbs') @RequirePermission('transfer:view')
  incomingAwbs(@CurrentUser() u: AuthUser) { return this.svc.incomingAwbs(u); }
  @Post('receive') @RequirePermission('transfer:update')
  receiveAny(@ZodBody(AwbSchema) b: { awbNo: string }, @CurrentUser() u: AuthUser) { return this.svc.receiveAny(b.awbNo, u); }
  @Post() @RequirePermission('transfer:create')
  create(@ZodBody(CreateSchema) b: z.infer<typeof CreateSchema>, @CurrentUser() u: AuthUser) { return this.svc.create(b, u); }
  @Get(':id') @RequirePermission('transfer:view')
  get(@Param('id') id: string) { return this.svc.get(id); }
  @Post(':id/scan') @RequirePermission('transfer:update')
  add(@Param('id') id: string, @ZodBody(AwbSchema) b: { awbNo: string }, @CurrentUser() u: AuthUser) { return this.svc.add(id, b.awbNo, u); }
  @Post(':id/remove') @RequirePermission('transfer:update')
  remove(@Param('id') id: string, @ZodBody(AwbSchema) b: { awbNo: string }, @CurrentUser() u: AuthUser) { return this.svc.remove(id, b.awbNo, u); }
  @Post(':id/dispatch') @RequirePermission('transfer:update')
  dispatch(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.dispatch(id, u); }
  @Post(':id/receive') @RequirePermission('transfer:update')
  receive(@Param('id') id: string, @ZodBody(AwbSchema) b: { awbNo: string }, @CurrentUser() u: AuthUser) { return this.svc.receive(id, b.awbNo, u); }
  @Post(':id/close-short') @RequirePermission('transfer:update')
  closeShort(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.closeShort(id, u); }
}

@Module({ providers: [TransfersService], controllers: [TransfersController] })
export class TransfersModule {}
