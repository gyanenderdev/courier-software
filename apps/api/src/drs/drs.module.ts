import { BadRequestException, Controller, Get, Injectable, Module, NotFoundException, Param, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { audit } from '../common/audit';
import { randomInt } from 'node:crypto';
import { swOn } from '../notifications/switch-map';
import { switchOn } from '../masters/party-settings';
import { assertHub, onlyOwn, yymmdd } from '../common/scope';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_UPLOAD_BYTES, StorageService } from '../storage/storage.service';

const DrsSchema = z.object({ hubId: z.string(), deliveryBoyId: z.string(), date: z.coerce.date(), vehicleNo: z.string().trim().max(20).optional() });
const ResultSchema = z.discriminatedUnion('result', [
  z.object({ result: z.literal('DELIVERED'), receiverName: z.string().trim().min(2).max(120), relation: z.string().trim().max(40).optional(), otp: z.string().trim().max(10).optional(), codCollected: z.boolean().optional() }),
  z.object({ result: z.literal('UNDELIVERED'), reason: z.string().trim().min(3).max(200) }),
]);

/** Customer switches that need a delivery OTP when the AWB goes out. */
export const OTP_SWITCHES = ['verify_delivery_otp', 'customer_drs_otp_sms', 'send_customer_otp_whatsapp', 'send_customer_otp_email', 'send_consignee_otp_sms', 'send_consignee_otp_whatsapp', 'send_consignee_otp_email'];
export const otpOn = (settings: unknown) => OTP_SWITCHES.some((k) => swOn(settings, k));

/** Statuses from which a shipment can go out for delivery. */
const DELIVERABLE = ['IN_SCANNED', 'IN_TRANSIT', 'ON_HOLD', 'BOOKED', 'PICKED_UP'] as const;

/** COD amount to collect per AWB, for AWBs whose service or vendor has "Enable COD received check" on. */
export async function codDue(prisma: PrismaService, shipmentIds: string[]): Promise<Map<string, number>> {
  if (!shipmentIds.length) return new Map();
  const rows = await prisma.shipment.findMany({
    where: { id: { in: shipmentIds }, codAmount: { gt: 0 } },
    select: { id: true, codAmount: true, service: { select: { settings: true, vendor: { select: { settings: true } } } } },
  });
  return new Map(rows.filter((r) => switchOn(r.service.settings, 'enable_cod_recived_ckeck') || switchOn(r.service.vendor.settings, 'enable_cod_recived_ckeck')).map((r) => [r.id, Number(r.codAmount)]));
}

@Injectable()
export class DrsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async create(b: z.infer<typeof DrsSchema>, user: AuthUser) {
    assertHub(user, b.hubId);
    const boy = await this.prisma.user.findUnique({ where: { id: b.deliveryBoyId } });
    if (!boy?.active) throw new BadRequestException('Delivery person not found or disabled');
    return this.prisma.$transaction(async (tx) => {
      const drsNo = await nextNumber(tx, `DRS${yymmdd()}`, 3);
      return tx.drs.create({ data: { ...b, drsNo, createdById: user.id } });
    });
  }

  list(q: { status?: 'OPEN' | 'OUT' | 'CLOSED'; hubId?: string }, user: AuthUser) {
    const where: Prisma.DrsWhereInput = { status: q.status, hubId: q.hubId };
    if (onlyOwn(user, 'drs:create')) where.deliveryBoyId = user.id;
    return this.prisma.drs.findMany({
      where,
      orderBy: { date: 'desc' },
      take: 200,
      include: { hub: { select: { code: true } }, deliveryBoy: { select: { name: true } }, _count: { select: { items: true } } },
    });
  }

  async get(id: string, user: AuthUser) {
    const d = await this.prisma.drs.findFirst({
      where: { OR: [{ id }, { drsNo: id.toUpperCase() }] },
      include: {
        hub: true,
        deliveryBoy: { select: { id: true, name: true, phone: true } },
        items: {
          orderBy: { shipment: { awbNo: 'asc' } },
          // The OTP goes only to the customer / consignee, never to the screen.
          omit: { otp: true },
          include: { shipment: { select: { id: true, awbNo: true, consignee: true, pieces: true, actualWeight: true, paymentMode: true, taxableAmount: true, status: true } } },
        },
      },
    });
    if (!d) throw new NotFoundException('DRS not found');
    if (onlyOwn(user, 'drs:create') && d.deliveryBoyId !== user.id) throw new NotFoundException('DRS not found');
    const needOtp = new Set((await this.prisma.drsItem.findMany({ where: { drsId: d.id, otp: { not: null } }, select: { id: true, shipment: { select: { customer: { select: { settings: true } } } } } })).filter((i) => swOn(i.shipment.customer.settings, 'verify_delivery_otp')).map((i) => i.id));
    const cod = await codDue(this.prisma, d.items.map((i) => i.shipment.id));
    return { ...d, items: d.items.map((i) => ({ ...i, otpRequired: needOtp.has(i.id), codDue: cod.get(i.shipment.id) ?? null })) };
  }

  async addAwb(id: string, awbNo: string, user: AuthUser) {
    const d = await this.get(id, user);
    if (d.status !== 'OPEN') throw new BadRequestException('AWBs can only be added while the DRS is open');
    const s = await this.prisma.shipment.findUnique({ where: { awbNo: awbNo.toUpperCase() } });
    if (!s) throw new NotFoundException(`AWB ${awbNo} not found`);
    if (!(DELIVERABLE as readonly string[]).includes(s.status)) throw new BadRequestException(`AWB ${s.awbNo} is ${s.status}`);
    if (s.onHold) throw new BadRequestException(`AWB ${s.awbNo} is on hold: ${s.holdReason ?? ''}`);
    const onOther = await this.prisma.drsItem.findFirst({ where: { shipmentId: s.id, result: 'PENDING', drs: { status: { not: 'CLOSED' } } }, include: { drs: true } });
    if (onOther) throw new BadRequestException(`AWB ${s.awbNo} is already on ${onOther.drs.drsNo}`);
    await this.prisma.drsItem.create({ data: { drsId: d.id, shipmentId: s.id } });
    return this.get(d.id, user);
  }

  async removeAwb(id: string, awbNo: string, user: AuthUser) {
    const d = await this.get(id, user);
    if (d.status !== 'OPEN') throw new BadRequestException('DRS is no longer open');
    const item = d.items.find((i) => i.shipment.awbNo === awbNo.toUpperCase());
    if (!item) throw new NotFoundException('AWB is not on this DRS');
    await this.prisma.drsItem.delete({ where: { id: item.id } });
    return this.get(d.id, user);
  }

  /** Hand over to the delivery boy: every AWB becomes OUT_FOR_DELIVERY. */
  async dispatch(id: string, user: AuthUser) {
    const d = await this.get(id, user);
    if (d.status !== 'OPEN') throw new BadRequestException(`DRS is ${d.status}`);
    if (!d.items.length) throw new BadRequestException('DRS has no AWBs');
    const now = new Date();
    const settings = new Map((await this.prisma.shipment.findMany({ where: { id: { in: d.items.map((i) => i.shipmentId) } }, select: { id: true, customer: { select: { settings: true } } } })).map((s) => [s.id, s.customer.settings]));
    await this.prisma.$transaction(async (tx) => {
      await tx.drs.update({ where: { id: d.id }, data: { status: 'OUT' } });
      for (const it of d.items) {
        // Delivery OTP switches: a fresh 4-digit OTP, sent by the alerts with "out for delivery".
        if (otpOn(settings.get(it.shipmentId))) await tx.drsItem.update({ where: { id: it.id }, data: { otp: String(randomInt(1000, 10000)) } });
        await tx.shipment.update({
          where: { id: it.shipmentId },
          data: {
            status: 'OUT_FOR_DELIVERY',
            events: { create: { code: 'OUT_FOR_DELIVERY', description: `Out for delivery (${d.drsNo})`, location: d.hub.city ?? undefined, eventAt: now, source: 'SYSTEM', createdById: user.id } },
          },
        });
      }
    });
    return this.get(d.id, user);
  }

  async result(id: string, itemId: string, r: z.infer<typeof ResultSchema>, user: AuthUser) {
    const d = await this.get(id, user);
    if (d.status !== 'OUT') throw new BadRequestException('Results can be entered only after the DRS is dispatched');
    const item = d.items.find((i) => i.id === itemId);
    if (!item) throw new NotFoundException('Item not on this DRS');
    if (item.result !== 'PENDING' && !hasPermission(user.permissions, 'drs:create')) throw new BadRequestException('Result already entered');
    if (r.result === 'DELIVERED') {
      const row = await this.prisma.drsItem.findUniqueOrThrow({ where: { id: item.id }, select: { otp: true, shipment: { select: { customer: { select: { settings: true } } } } } });
      // "Verify OTP for delivery": the receiver's OTP must match.
      if (row.otp && swOn(row.shipment.customer.settings, 'verify_delivery_otp') && r.otp !== row.otp) throw new BadRequestException(r.otp ? 'Wrong delivery OTP' : 'Enter the delivery OTP the receiver got');
      // Service / vendor switch "Enable COD received check": a COD AWB is delivered only with the COD collected.
      const due = (await codDue(this.prisma, [item.shipment.id])).get(item.shipment.id);
      if (due && !r.codCollected) throw new BadRequestException(`Collect the COD amount ${due.toFixed(2)} and tick "COD received"`);
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      if (r.result === 'DELIVERED') {
        await tx.drsItem.update({ where: { id: item.id }, data: { result: 'DELIVERED', receiverName: r.receiverName, relation: r.relation, reason: null, resultAt: now, updatedById: user.id } });
        await tx.shipment.update({
          where: { id: item.shipmentId },
          data: {
            status: 'DELIVERED',
            deliveredAt: now,
            receiverName: r.receiverName,
            events: { create: { code: 'DELIVERED', description: `Delivered to ${r.receiverName}${r.relation ? ` (${r.relation})` : ''}`, location: d.hub.city ?? undefined, eventAt: now, source: 'SYSTEM', createdById: user.id } },
          },
        });
      } else {
        await tx.drsItem.update({ where: { id: item.id }, data: { result: 'UNDELIVERED', reason: r.reason, resultAt: now, updatedById: user.id } });
        await tx.shipment.update({
          where: { id: item.shipmentId },
          data: {
            status: 'ON_HOLD',
            events: { create: { code: 'ON_HOLD', description: `Delivery attempted: ${r.reason}`, location: d.hub.city ?? undefined, eventAt: now, source: 'SYSTEM', createdById: user.id } },
          },
        });
      }
    });
    const { otp: _otp, ...logged } = r as typeof r & { otp?: string };
    await audit(this.prisma, user.id, 'drs', d.id, 'result', { awbNo: item.shipment.awbNo, ...logged });
    return this.get(d.id, user);
  }

  async uploadPod(id: string, itemId: string, file: Express.Multer.File | undefined, user: AuthUser) {
    const d = await this.get(id, user);
    const item = d.items.find((i) => i.id === itemId);
    if (!item) throw new NotFoundException('Item not on this DRS');
    if (item.result !== 'DELIVERED') throw new BadRequestException('Mark the AWB delivered before uploading the POD');
    if (!file) throw new BadRequestException('Attach the POD file (field name "file")');
    const name = await this.storage.save('pod', file.buffer);
    await this.prisma.$transaction([
      this.prisma.drsItem.update({ where: { id: item.id }, data: { podPath: name } }),
      this.prisma.shipment.update({ where: { id: item.shipmentId }, data: { podPath: name } }),
    ]);
    return this.get(d.id, user);
  }

  async close(id: string, user: AuthUser) {
    const d = await this.get(id, user);
    if (d.status !== 'OUT') throw new BadRequestException(`DRS is ${d.status}`);
    const pending = d.items.filter((i) => i.result === 'PENDING');
    if (pending.length) throw new BadRequestException(`Enter results for: ${pending.map((i) => i.shipment.awbNo).join(', ')}`);
    await this.prisma.drs.update({ where: { id: d.id }, data: { status: 'CLOSED' } });
    return this.get(d.id, user);
  }
}

@Controller('drs')
export class DrsController {
  constructor(
    private readonly svc: DrsService,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get() @RequirePermission('drs:view')
  list(@ZodQuery(z.object({ status: z.enum(['OPEN', 'OUT', 'CLOSED']).optional(), hubId: z.string().optional() })) q: any, @CurrentUser() u: AuthUser) { return this.svc.list(q, u); }
  @Post() @RequirePermission('drs:create')
  create(@ZodBody(DrsSchema) b: z.infer<typeof DrsSchema>, @CurrentUser() u: AuthUser) { return this.svc.create(b, u); }
  @Get(':id') @RequirePermission('drs:view')
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.get(id, u); }
  @Post(':id/scan') @RequirePermission('drs:create')
  scan(@Param('id') id: string, @ZodBody(z.object({ awbNo: z.string().trim().min(1) })) b: { awbNo: string }, @CurrentUser() u: AuthUser) { return this.svc.addAwb(id, b.awbNo, u); }
  @Post(':id/remove') @RequirePermission('drs:create')
  remove(@Param('id') id: string, @ZodBody(z.object({ awbNo: z.string().trim().min(1) })) b: { awbNo: string }, @CurrentUser() u: AuthUser) { return this.svc.removeAwb(id, b.awbNo, u); }
  @Post(':id/dispatch') @RequirePermission('drs:create')
  dispatch(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.dispatch(id, u); }
  @Post(':id/items/:itemId/result') @RequirePermission('drs:update')
  result(@Param('id') id: string, @Param('itemId') itemId: string, @ZodBody(ResultSchema) b: z.infer<typeof ResultSchema>, @CurrentUser() u: AuthUser) { return this.svc.result(id, itemId, b, u); }
  @Post(':id/items/:itemId/pod') @RequirePermission('drs:pod_upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  pod(@Param('id') id: string, @Param('itemId') itemId: string, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() u: AuthUser) { return this.svc.uploadPod(id, itemId, file, u); }
  @Post(':id/close') @RequirePermission('drs:update')
  close(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.close(id, u); }
}

/** POD download for an AWB (staff with awb:view). */
@Controller('shipments')
export class PodController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get(':id/pod') @RequirePermission('awb:view')
  async pod(@Param('id') id: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const s = await this.prisma.shipment.findFirst({ where: { OR: [{ id }, { awbNo: id.toUpperCase() }] } });
    if (!s?.podPath || (u.customerId && s.customerId !== u.customerId)) throw new NotFoundException('No POD for this AWB');
    const f = await this.storage.read(s.podPath);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="POD-${s.awbNo}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
  }
}

@Module({ providers: [DrsService], controllers: [DrsController, PodController] })
export class DrsModule {}
