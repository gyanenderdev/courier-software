/**
 * ITD "Split AWB": one AWB cut into parts. Each part has its own PC number (<AWB>-<n>),
 * pieces, weight and forwarding no., and is scanned into a bag on its own, so the parts
 * of one AWB can travel in different bags and on different manifests (partial manifest).
 */
import { BadRequestException, Controller, Delete, Get, Injectable, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { D } from '../common/money';
import { ZodBody } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** AWBs not (fully) on a manifest: no bag / bag not manifested, or a split AWB with a part still off a manifest. */
export const UNMANIFESTED: Prisma.ShipmentWhereInput = {
  OR: [
    { bagId: null, parts: { none: {} } },
    { bag: { manifestId: null } },
    { parts: { some: { OR: [{ bagId: null }, { bag: { manifestId: null } }] } } },
  ],
};
/** In a bag: the AWB itself, or any part of a split AWB. */
export const BAGGED: Prisma.ShipmentWhereInput = { OR: [{ bagId: { not: null } }, { parts: { some: { bagId: { not: null } } } }] };

const PartSchema = z.object({
  pieces: z.coerce.number().int().min(1).max(10_000),
  weight: z.coerce.number().positive().max(100_000),
  forwardingNo: z.string().trim().max(40).optional(),
  remarks: z.string().trim().max(200).optional(),
});
export const SplitSchema = z.object({ parts: z.array(PartSchema).min(2).max(50) });
const PartUpdateSchema = z.object({
  forwardingNo: z.string().trim().max(40).nullable().optional(),
  remarks: z.string().trim().max(200).nullable().optional(),
  weight: z.coerce.number().positive().max(100_000).optional(),
});

/** A PC number looks like "<AWB>-<n>" (also accepts "<AWB>/<n>"). */
export function parsePcNo(code: string): { awbNo: string; partNo: number } | null {
  const m = /^(.+)[-/](\d{1,3})$/.exec(code.trim().toUpperCase());
  return m ? { awbNo: m[1], partNo: Number(m[2]) } : null;
}

@Injectable()
export class SplitAwbService {
  constructor(private readonly prisma: PrismaService) {}

  private async shipment(awb: string) {
    const s = await this.prisma.shipment.findFirst({
      where: { OR: [{ id: awb }, { awbNo: awb.toUpperCase() }] },
      select: { id: true, awbNo: true, pieces: true, actualWeight: true, chargeableWeight: true, status: true, bagId: true, onHold: true },
    });
    if (!s) throw new NotFoundException(`AWB ${awb} not found`);
    return s;
  }

  async parts(awb: string) {
    const s = await this.shipment(awb);
    const parts = await this.prisma.shipmentPart.findMany({
      where: { shipmentId: s.id },
      orderBy: { partNo: 'asc' },
      include: { bag: { select: { bagNo: true, status: true, manifest: { select: { manifestNo: true, status: true, runNo: true } } } } },
    });
    return { ...s, parts };
  }

  async split(awb: string, b: z.infer<typeof SplitSchema>, user: AuthUser) {
    const s = await this.shipment(awb);
    if (['CANCELLED', 'DELIVERED', 'RTO'].includes(s.status)) throw new BadRequestException(`AWB ${s.awbNo} is ${s.status}`);
    if (s.bagId) throw new BadRequestException(`AWB ${s.awbNo} is already in a bag. Remove it from the bag to split it.`);
    if (await this.prisma.shipmentPart.count({ where: { shipmentId: s.id, bagId: { not: null } } })) {
      throw new BadRequestException('Some parts are already bagged. Remove them from their bags first.');
    }
    const pcs = b.parts.reduce((t, p) => t + p.pieces, 0);
    if (pcs !== s.pieces) throw new BadRequestException(`Parts have ${pcs} pieces but the AWB has ${s.pieces}`);
    await this.prisma.$transaction(async (tx) => {
      await tx.shipmentPart.deleteMany({ where: { shipmentId: s.id } });
      await tx.shipmentPart.createMany({
        data: b.parts.map((p, i) => ({
          shipmentId: s.id,
          partNo: i + 1,
          pcNo: `${s.awbNo}-${i + 1}`,
          pieces: p.pieces,
          weight: D(p.weight),
          forwardingNo: p.forwardingNo || null,
          remarks: p.remarks || null,
          createdById: user.id,
        })),
      });
      await tx.trackingEvent.create({
        data: { shipmentId: s.id, code: 'SPLIT', description: `AWB split into ${b.parts.length} parts`, eventAt: new Date(), source: 'SYSTEM', createdById: user.id },
      });
    });
    await audit(this.prisma, user.id, 'shipment', s.id, 'split', { parts: b.parts.length });
    return this.parts(s.id);
  }

  async unsplit(awb: string, user: AuthUser) {
    const s = await this.shipment(awb);
    if (await this.prisma.shipmentPart.count({ where: { shipmentId: s.id, bagId: { not: null } } })) {
      throw new BadRequestException('Some parts are bagged. Remove them from their bags first.');
    }
    const { count } = await this.prisma.shipmentPart.deleteMany({ where: { shipmentId: s.id } });
    if (!count) throw new BadRequestException(`AWB ${s.awbNo} is not split`);
    await audit(this.prisma, user.id, 'shipment', s.id, 'unsplit');
    return this.parts(s.id);
  }

  async updatePart(awb: string, partNo: number, b: z.infer<typeof PartUpdateSchema>, user: AuthUser) {
    const s = await this.shipment(awb);
    const p = await this.prisma.shipmentPart.findUnique({ where: { shipmentId_partNo: { shipmentId: s.id, partNo } } });
    if (!p) throw new NotFoundException('Part not found');
    if (b.weight !== undefined && p.bagId) throw new BadRequestException('Part is bagged; remove it from the bag to change its weight');
    await this.prisma.shipmentPart.update({
      where: { id: p.id },
      data: { forwardingNo: b.forwardingNo, remarks: b.remarks, weight: b.weight === undefined ? undefined : D(b.weight) },
    });
    await audit(this.prisma, user.id, 'shipment', s.id, 'update_part', { partNo, ...b });
    return this.parts(s.id);
  }
}

@Controller('shipments')
export class SplitAwbController {
  constructor(private readonly svc: SplitAwbService) {}

  @Get(':awb/parts') @RequirePermission('awb:view')
  parts(@Param('awb') awb: string) { return this.svc.parts(awb); }

  @Post(':awb/split') @RequirePermission('awb:split')
  split(@Param('awb') awb: string, @ZodBody(SplitSchema) b: z.infer<typeof SplitSchema>, @CurrentUser() u: AuthUser) { return this.svc.split(awb, b, u); }

  @Delete(':awb/split') @RequirePermission('awb:split')
  unsplit(@Param('awb') awb: string, @CurrentUser() u: AuthUser) { return this.svc.unsplit(awb, u); }

  @Patch(':awb/parts/:partNo') @RequirePermission('awb:split')
  update(@Param('awb') awb: string, @Param('partNo') partNo: string, @ZodBody(PartUpdateSchema) b: z.infer<typeof PartUpdateSchema>, @CurrentUser() u: AuthUser) {
    return this.svc.updatePart(awb, Number(partNo), b, u);
  }
}
