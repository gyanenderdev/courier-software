import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { audit } from '../common/audit';
import { D } from '../common/money';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';

const BagSchema = z.object({ hubId: z.string(), destination: z.string().trim().max(60).optional() });
const ScanSchema = z.object({ awbNo: z.string().trim().min(1) });
const ManifestSchema = z.object({
  hubId: z.string(),
  vendorId: z.string(),
  mode: z.enum(['AIR', 'SURFACE', 'OCEAN']).default('AIR'),
  flightNo: z.string().trim().max(30).optional(),
  mawbNo: z.string().trim().max(30).optional(),
  runNo: z.string().trim().max(30).optional(),
  departureAt: z.coerce.date().optional(),
  remarks: z.string().trim().max(300).optional(),
});

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Quote, and neutralise spreadsheet formulas.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

@Injectable()
export class ManifestsService {
  constructor(private readonly prisma: PrismaService) {}

  private yymmdd() {
    return new Date().toISOString().slice(2, 10).replace(/-/g, '');
  }

  createBag(b: z.infer<typeof BagSchema>) {
    return this.prisma.$transaction(async (tx) => {
      const bagNo = await nextNumber(tx, `BG${this.yymmdd()}`, 4);
      return tx.bag.create({ data: { bagNo, hubId: b.hubId, destination: b.destination } });
    });
  }

  async bag(id: string) {
    const bag = await this.prisma.bag.findFirst({
      where: { OR: [{ id }, { bagNo: id.toUpperCase() }] },
      include: { shipments: { select: { id: true, awbNo: true, destCountry: true, pieces: true, chargeableWeight: true, actualWeight: true, status: true } }, manifest: true, hub: true },
    });
    if (!bag) throw new NotFoundException('Bag not found');
    return bag;
  }

  async addToBag(bagId: string, awbNo: string, user: AuthUser) {
    const bag = await this.bag(bagId);
    if (bag.status !== 'OPEN') throw new BadRequestException(`Bag ${bag.bagNo} is ${bag.status}`);
    const s = await this.prisma.shipment.findUnique({ where: { awbNo: awbNo.toUpperCase() } });
    if (!s) throw new NotFoundException(`AWB ${awbNo} not found`);
    if (s.status === 'CANCELLED') throw new BadRequestException(`AWB ${s.awbNo} is cancelled`);
    if (s.bagId) throw new BadRequestException(`AWB ${s.awbNo} is already in a bag`);
    if (!s.inScannedAt) throw new BadRequestException(`AWB ${s.awbNo} is not in-scanned yet`);
    await this.prisma.shipment.update({
      where: { id: s.id },
      data: {
        bagId: bag.id,
        status: 'BAGGED',
        events: { create: { code: 'BAGGED', description: `Bagged in ${bag.bagNo}`, eventAt: new Date(), source: 'SYSTEM', createdById: user.id } },
      },
    });
    return this.bag(bag.id);
  }

  async removeFromBag(bagId: string, awbNo: string, user: AuthUser) {
    const bag = await this.bag(bagId);
    if (bag.status !== 'OPEN' && !hasPermission(user.permissions, 'manifest:unlock')) throw new ForbiddenException('Bag is closed');
    if (bag.manifest && bag.manifest.status !== 'OPEN') throw new BadRequestException('Bag is on a closed manifest');
    const s = bag.shipments.find((x) => x.awbNo === awbNo.toUpperCase());
    if (!s) throw new NotFoundException(`AWB ${awbNo} is not in this bag`);
    await this.prisma.shipment.update({ where: { id: s.id }, data: { bagId: null, status: 'IN_SCANNED' } });
    await audit(this.prisma, user.id, 'bag', bag.id, 'remove_awb', { awbNo });
    return this.bag(bag.id);
  }

  async closeBag(bagId: string, weight?: number) {
    const bag = await this.bag(bagId);
    if (bag.status !== 'OPEN') throw new BadRequestException(`Bag is ${bag.status}`);
    if (!bag.shipments.length) throw new BadRequestException('Bag is empty');
    const total = weight ?? bag.shipments.reduce((s, x) => s.add(x.actualWeight), D(0)).toNumber();
    await this.prisma.bag.update({ where: { id: bag.id }, data: { status: 'CLOSED', weight: total } });
    return this.bag(bag.id);
  }

  createManifest(b: z.infer<typeof ManifestSchema>, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const manifestNo = await nextNumber(tx, `MF${this.yymmdd()}`, 3);
      return tx.manifest.create({ data: { ...b, manifestNo, createdById: user.id } });
    });
  }

  async manifest(id: string) {
    const m = await this.prisma.manifest.findFirst({
      where: { OR: [{ id }, { manifestNo: id.toUpperCase() }] },
      include: {
        hub: true,
        vendor: true,
        bags: {
          include: {
            shipments: {
              select: { id: true, awbNo: true, forwardingNo: true, destCountry: true, destCity: true, pieces: true, actualWeight: true, chargeableWeight: true, contents: true, declaredValue: true, currency: true, consignee: true, serviceId: true },
            },
          },
        },
      },
    });
    if (!m) throw new NotFoundException('Manifest not found');
    return m;
  }

  async addBag(manifestId: string, bagNo: string) {
    const m = await this.manifest(manifestId);
    if (m.status !== 'OPEN') throw new BadRequestException(`Manifest is ${m.status}`);
    const bag = await this.bag(bagNo);
    if (bag.status !== 'CLOSED') throw new BadRequestException('Close the bag before adding it to a manifest');
    if (bag.manifestId) throw new BadRequestException(`Bag ${bag.bagNo} is already manifested`);
    if (bag.hubId !== m.hubId) throw new BadRequestException('Bag belongs to another hub');
    // Every AWB in the bag must go with this manifest's vendor.
    const services = await this.prisma.service.findMany({ where: { id: { in: [...new Set((await this.prisma.shipment.findMany({ where: { bagId: bag.id }, select: { serviceId: true } })).map((s) => s.serviceId))] } } });
    const wrong = services.filter((s) => s.vendorId !== m.vendorId);
    if (wrong.length) throw new BadRequestException(`Bag has AWBs for another vendor (${wrong.map((w) => w.code).join(', ')})`);
    await this.prisma.bag.update({ where: { id: bag.id }, data: { manifestId: m.id } });
    return this.manifest(m.id);
  }

  async removeBag(manifestId: string, bagNo: string, user: AuthUser) {
    const m = await this.manifest(manifestId);
    if (m.status !== 'OPEN') throw new BadRequestException(`Manifest is ${m.status}`);
    const bag = m.bags.find((b) => b.bagNo === bagNo.toUpperCase());
    if (!bag) throw new NotFoundException('Bag is not on this manifest');
    await this.prisma.bag.update({ where: { id: bag.id }, data: { manifestId: null } });
    await audit(this.prisma, user.id, 'manifest', m.id, 'remove_bag', { bagNo });
    return this.manifest(m.id);
  }

  async close(manifestId: string, user: AuthUser) {
    const m = await this.manifest(manifestId);
    if (m.status !== 'OPEN') throw new BadRequestException(`Manifest is ${m.status}`);
    if (!m.bags.length) throw new BadRequestException('Manifest has no bags');
    const bagIds = m.bags.map((b) => b.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.manifest.update({ where: { id: m.id }, data: { status: 'CLOSED' } });
      await tx.bag.updateMany({ where: { id: { in: bagIds } }, data: { status: 'MANIFESTED' } });
      const ships = await tx.shipment.findMany({ where: { bagId: { in: bagIds } }, select: { id: true } });
      await tx.shipment.updateMany({ where: { bagId: { in: bagIds }, status: 'BAGGED' }, data: { status: 'MANIFESTED' } });
      await tx.trackingEvent.createMany({
        data: ships.map((s) => ({ shipmentId: s.id, code: 'MANIFESTED', description: `Manifested on ${m.manifestNo}`, eventAt: new Date(), source: 'SYSTEM' as const, createdById: user.id })),
      });
    });
    await audit(this.prisma, user.id, 'manifest', m.id, 'close');
    return this.manifest(m.id);
  }

  async dispatch(manifestId: string, user: AuthUser) {
    const m = await this.manifest(manifestId);
    if (m.status !== 'CLOSED') throw new BadRequestException('Close the manifest before dispatch');
    const bagIds = m.bags.map((b) => b.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.manifest.update({ where: { id: m.id }, data: { status: 'DISPATCHED', departureAt: m.departureAt ?? new Date() } });
      const ships = await tx.shipment.findMany({ where: { bagId: { in: bagIds } }, select: { id: true } });
      await tx.shipment.updateMany({ where: { bagId: { in: bagIds }, status: 'MANIFESTED' }, data: { status: 'IN_TRANSIT' } });
      const where = [m.flightNo && `flight ${m.flightNo}`, m.mawbNo && `MAWB ${m.mawbNo}`].filter(Boolean).join(', ');
      await tx.trackingEvent.createMany({
        data: ships.map((s) => ({ shipmentId: s.id, code: 'IN_TRANSIT', description: `Departed from ${m.hub.name}${where ? ' (' + where + ')' : ''}`, location: m.hub.city ?? undefined, eventAt: new Date(), source: 'SYSTEM' as const, createdById: user.id })),
      });
    });
    await audit(this.prisma, user.id, 'manifest', m.id, 'dispatch');
    return this.manifest(m.id);
  }

  async reopen(manifestId: string, user: AuthUser) {
    const m = await this.manifest(manifestId);
    if (m.status !== 'CLOSED') throw new BadRequestException('Only a closed (not dispatched) manifest can be reopened');
    const bagIds = m.bags.map((b) => b.id);
    await this.prisma.$transaction([
      this.prisma.manifest.update({ where: { id: m.id }, data: { status: 'OPEN' } }),
      this.prisma.bag.updateMany({ where: { id: { in: bagIds } }, data: { status: 'CLOSED' } }),
      this.prisma.shipment.updateMany({ where: { bagId: { in: bagIds }, status: 'MANIFESTED' }, data: { status: 'BAGGED' } }),
    ]);
    await audit(this.prisma, user.id, 'manifest', m.id, 'reopen');
    return this.manifest(m.id);
  }

  async csv(manifestId: string) {
    const m = await this.manifest(manifestId);
    const header = ['Manifest', 'Bag', 'AWB', 'Forwarding No', 'Consignee', 'Dest City', 'Dest Country', 'Pcs', 'Actual Wt', 'Chg Wt', 'Contents', 'Value', 'Currency'];
    const lines = [header.map(csvCell).join(',')];
    for (const b of m.bags)
      for (const s of b.shipments)
        lines.push(
          [m.manifestNo, b.bagNo, s.awbNo, s.forwardingNo, (s.consignee as any)?.name, s.destCity, s.destCountry, s.pieces, s.actualWeight, s.chargeableWeight, s.contents, s.declaredValue, s.currency]
            .map(csvCell)
            .join(','),
        );
    return { name: `${m.manifestNo}.csv`, body: lines.join('\r\n') };
  }
}

@Controller()
export class ManifestsController {
  constructor(
    private readonly svc: ManifestsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('bags')
  @RequirePermission('manifest:view')
  bags(@ZodQuery(z.object({ status: z.enum(['OPEN', 'CLOSED', 'MANIFESTED']).optional(), hubId: z.string().optional() })) q: any) {
    return this.prisma.bag.findMany({ where: q, orderBy: { createdAt: 'desc' }, take: 200, include: { _count: { select: { shipments: true } }, hub: true } });
  }
  @Post('bags') @RequirePermission('manifest:create')
  createBag(@ZodBody(BagSchema) b: z.infer<typeof BagSchema>) { return this.svc.createBag(b); }
  @Get('bags/:id') @RequirePermission('manifest:view')
  bag(@Param('id') id: string) { return this.svc.bag(id); }
  @Post('bags/:id/scan') @RequirePermission('manifest:update')
  scan(@Param('id') id: string, @ZodBody(ScanSchema) b: { awbNo: string }, @CurrentUser() u: AuthUser) { return this.svc.addToBag(id, b.awbNo, u); }
  @Post('bags/:id/remove') @RequirePermission('manifest:update')
  remove(@Param('id') id: string, @ZodBody(ScanSchema) b: { awbNo: string }, @CurrentUser() u: AuthUser) { return this.svc.removeFromBag(id, b.awbNo, u); }
  @Post('bags/:id/close') @RequirePermission('manifest:update')
  closeBag(@Param('id') id: string, @ZodBody(z.object({ weight: z.coerce.number().positive().optional() })) b: { weight?: number }) { return this.svc.closeBag(id, b.weight); }

  @Get('manifests')
  @RequirePermission('manifest:view')
  manifests(@ZodQuery(z.object({ status: z.enum(['OPEN', 'CLOSED', 'DISPATCHED']).optional(), hubId: z.string().optional(), vendorId: z.string().optional() })) q: any) {
    return this.prisma.manifest.findMany({ where: q, orderBy: { createdAt: 'desc' }, take: 200, include: { hub: true, vendor: true, _count: { select: { bags: true } } } });
  }
  @Post('manifests') @RequirePermission('manifest:create')
  create(@ZodBody(ManifestSchema) b: z.infer<typeof ManifestSchema>, @CurrentUser() u: AuthUser) { return this.svc.createManifest(b, u); }
  @Get('manifests/:id') @RequirePermission('manifest:view')
  get(@Param('id') id: string) { return this.svc.manifest(id); }
  @Post('manifests/:id/bags') @RequirePermission('manifest:update')
  addBag(@Param('id') id: string, @ZodBody(z.object({ bagNo: z.string().min(1) })) b: { bagNo: string }) { return this.svc.addBag(id, b.bagNo); }
  @Post('manifests/:id/bags/remove') @RequirePermission('manifest:update')
  removeBag(@Param('id') id: string, @ZodBody(z.object({ bagNo: z.string().min(1) })) b: { bagNo: string }, @CurrentUser() u: AuthUser) { return this.svc.removeBag(id, b.bagNo, u); }
  @Post('manifests/:id/close') @RequirePermission('manifest:update')
  close(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.close(id, u); }
  @Post('manifests/:id/dispatch') @RequirePermission('manifest:update')
  dispatch(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.dispatch(id, u); }
  @Post('manifests/:id/reopen') @RequirePermission('manifest:unlock')
  reopen(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.reopen(id, u); }
  @Get('manifests/:id/export.csv') @RequirePermission('manifest:export')
  async export(@Param('id') id: string, @Res() res: Response) {
    const f = await this.svc.csv(id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.send('\uFEFF' + f.body);
  }
}

@Module({ providers: [ManifestsService], controllers: [ManifestsController] })
export class ManifestsModule {}
