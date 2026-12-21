import { switchOn } from '../masters/party-settings';
import { BadRequestException, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { audit } from '../common/audit';
import { D } from '../common/money';
import { csvCell } from '../common/csv';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery, patchOf } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { ci } from '../common/db';
import { istEnd, istStart, istToday } from '../common/dates';
import { MAX_UPLOAD_BYTES, StorageService } from '../storage/storage.service';
import { Prisma } from '../generated/prisma/client';
import { SplitAwbController, SplitAwbService, parsePcNo } from './split-awb';

const PART_SHIP = { select: { id: true, awbNo: true, destCountry: true, destCity: true, status: true, serviceId: true, consignee: true, contents: true, currency: true, forwardingNo: true } } as const;

const BagSchema = z.object({ hubId: z.string(), destination: z.string().trim().max(60).optional(), sortingCode: z.string().trim().max(30).optional() });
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
  manifestDate: z.coerce.date().optional(),
  airline: z.string().trim().max(60).optional(),
  vehicleNo: z.string().trim().max(20).optional(),
  lineHaulVendorId: z.string().optional(),
  forwarder: z.string().trim().max(80).optional(),
  iataAgent: z.string().trim().max(80).optional(),
  cdNo: z.string().trim().max(40).optional(),
  masterEdiBagNo: z.string().trim().max(40).optional(),
  destHubId: z.string().optional(),
  destination: z.string().trim().max(60).optional(),
  arrivalAt: z.coerce.date().optional(),
  vendorWeight: z.coerce.number().min(0).max(1_000_000).optional(),
  noOfBoxes: z.coerce.number().int().min(0).max(100_000).optional(),
  dispatchedBy: z.enum(['FLIGHT', 'TRAIN', 'BUS', 'VEHICLE']).optional(),
  transporterCnote: z.string().trim().max(40).optional(),
  comment: z.string().trim().max(500).optional(),
  companyId: z.string().optional(),
  licenseNo: z.string().trim().max(40).optional(),
  manifestType: z.enum(['EXPORT', 'IMPORT', 'DOMESTIC', 'TRANSFER']).optional(),
  awbServiceType: z.string().trim().max(40).optional(),
  apiManifestId: z.string().trim().max(60).optional(),
  unitValue: z.coerce.number().min(0).max(100_000_000).optional(),
  cflTotalWeight: z.coerce.number().min(0).max(1_000_000).optional(),
  cflTotalBags: z.coerce.number().int().min(0).max(100_000).optional(),
  cftEntryDate: z.coerce.date().optional(),
  volumeCapacity: z.coerce.number().min(0).max(1_000_000).optional(),
  weightCapacity: z.coerce.number().min(0).max(1_000_000).optional(),
});
// Hub and vendor decide which bags fit, so they only change while the manifest is open and empty.
const ManifestUpdateSchema = patchOf(ManifestSchema).extend({
  departureAt: z.coerce.date().nullable().optional(),
  arrivalAt: z.coerce.date().nullable().optional(),
  vendorWeight: z.coerce.number().min(0).max(1_000_000).nullable().optional(),
});
const ChargeSchema = z.object({
  name: z.string().trim().min(1).max(60),
  amount: z.coerce.number().min(-10_000_000).max(10_000_000),
  gstPercent: z.coerce.number().min(0).max(28).default(0),
  remarks: z.string().trim().max(200).optional(),
});
const ListSchema = z.object({
  status: z.enum(['OPEN', 'CLOSED', 'DISPATCHED']).optional(),
  hubId: z.string().optional(),
  vendorId: z.string().optional(),
  lineHaulVendorId: z.string().optional(),
  q: z.string().trim().max(40).optional(), // manifest / MAWB / run / vehicle / CD / EDI bag no.
  awbNo: z.string().trim().max(30).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
type ListQ = z.infer<typeof ListSchema>;

@Injectable()
export class ManifestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  private yymmdd() {
    return new Date().toISOString().slice(2, 10).replace(/-/g, '');
  }

  createBag(b: z.infer<typeof BagSchema>) {
    return this.prisma.$transaction(async (tx) => {
      const bagNo = await nextNumber(tx, `BG${this.yymmdd()}`, 4);
      return tx.bag.create({ data: { bagNo, hubId: b.hubId, destination: b.destination, sortingCode: b.sortingCode } });
    });
  }

  async bag(id: string) {
    const bag = await this.prisma.bag.findFirst({
      where: { OR: [{ id }, { bagNo: id.toUpperCase() }] },
      include: {
        shipments: { select: { id: true, awbNo: true, destCountry: true, pieces: true, chargeableWeight: true, actualWeight: true, status: true } },
        parts: { orderBy: { pcNo: 'asc' }, include: { shipment: PART_SHIP } },
        manifest: true,
        hub: true,
      },
    });
    if (!bag) throw new NotFoundException('Bag not found');
    return bag;
  }

  /** Service switch "Do not allow manifest": its AWBs cannot be bagged / manifested. */
  private async noManifest(serviceId: string, awbNo: string) {
    const sv = await this.prisma.service.findUnique({ where: { id: serviceId }, select: { code: true, settings: true } });
    if (sv && switchOn(sv.settings, 'do_not_allow_to_create_manifest')) throw new BadRequestException(`AWB ${awbNo}: service ${sv.code} is not manifested`);
  }

  async addToBag(bagId: string, awbNo: string, user: AuthUser) {
    const bag = await this.bag(bagId);
    if (bag.status !== 'OPEN') throw new BadRequestException(`Bag ${bag.bagNo} is ${bag.status}`);
    const s = await this.prisma.shipment.findUnique({ where: { awbNo: awbNo.toUpperCase() }, include: { parts: { select: { pcNo: true }, orderBy: { partNo: 'asc' } } } });
    if (!s) return this.addPartToBag(bag, awbNo, user);
    if (s.parts.length) throw new BadRequestException(`AWB ${s.awbNo} is split into ${s.parts.length} parts. Scan the part no. (${s.parts[0].pcNo} ... ${s.parts[s.parts.length - 1].pcNo})`);
    if (s.status === 'CANCELLED') throw new BadRequestException(`AWB ${s.awbNo} is cancelled`);
    if (s.bagId) throw new BadRequestException(`AWB ${s.awbNo} is already in a bag`);
    if (s.onHold) throw new BadRequestException(`AWB ${s.awbNo} is on hold: ${s.holdReason ?? ''}`);
    if (!s.inScannedAt) throw new BadRequestException(`AWB ${s.awbNo} is not in-scanned yet`);
    await this.noManifest(s.serviceId, s.awbNo);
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

  /** Scan one part of a split AWB (its PC no., e.g. AWB-2) into a bag. */
  private async addPartToBag(bag: Awaited<ReturnType<ManifestsService['bag']>>, code: string, user: AuthUser) {
    const pc = parsePcNo(code);
    const part = pc ? await this.prisma.shipmentPart.findUnique({ where: { pcNo: `${pc.awbNo}-${pc.partNo}` }, include: { shipment: true } }) : null;
    if (!part) throw new NotFoundException(`AWB ${code} not found`);
    const s = part.shipment;
    if (['CANCELLED', 'DELIVERED', 'RTO'].includes(s.status)) throw new BadRequestException(`AWB ${s.awbNo} is ${s.status}`);
    if (part.bagId) throw new BadRequestException(`Part ${part.pcNo} is already in a bag`);
    if (s.onHold) throw new BadRequestException(`AWB ${s.awbNo} is on hold: ${s.holdReason ?? ''}`);
    if (!s.inScannedAt) throw new BadRequestException(`AWB ${s.awbNo} is not in-scanned yet`);
    await this.noManifest(s.serviceId, s.awbNo);
    const total = await this.prisma.shipmentPart.count({ where: { shipmentId: s.id } });
    await this.prisma.$transaction([
      this.prisma.shipmentPart.update({ where: { id: part.id }, data: { bagId: bag.id } }),
      this.prisma.shipment.update({
        where: { id: s.id },
        data: {
          status: s.status === 'IN_SCANNED' || s.status === 'BOOKED' ? 'BAGGED' : undefined,
          events: { create: { code: 'BAGGED', description: `Part ${part.pcNo} (${part.partNo} of ${total}) bagged in ${bag.bagNo}`, eventAt: new Date(), source: 'SYSTEM', createdById: user.id } },
        },
      }),
    ]);
    return this.bag(bag.id);
  }

  async removeFromBag(bagId: string, awbNo: string, user: AuthUser) {
    const bag = await this.bag(bagId);
    if (bag.status !== 'OPEN' && !hasPermission(user.permissions, 'manifest:unlock')) throw new ForbiddenException('Bag is closed');
    if (bag.manifest && bag.manifest.status !== 'OPEN') throw new BadRequestException('Bag is on a closed manifest');
    const part = bag.parts.find((p) => p.pcNo === awbNo.trim().toUpperCase().replace('/', '-'));
    if (part) {
      await this.prisma.shipmentPart.update({ where: { id: part.id }, data: { bagId: null } });
      const still = await this.prisma.shipmentPart.count({ where: { shipmentId: part.shipmentId, bagId: { not: null } } });
      if (!still && part.shipment.status === 'BAGGED') await this.prisma.shipment.update({ where: { id: part.shipmentId }, data: { status: 'IN_SCANNED' } });
      await audit(this.prisma, user.id, 'bag', bag.id, 'remove_awb', { awbNo: part.pcNo });
      return this.bag(bag.id);
    }
    const s = bag.shipments.find((x) => x.awbNo === awbNo.toUpperCase());
    if (!s) throw new NotFoundException(`AWB ${awbNo} is not in this bag`);
    await this.prisma.shipment.update({ where: { id: s.id }, data: { bagId: null, status: 'IN_SCANNED' } });
    await audit(this.prisma, user.id, 'bag', bag.id, 'remove_awb', { awbNo });
    return this.bag(bag.id);
  }

  async closeBag(bagId: string, weight?: number) {
    const bag = await this.bag(bagId);
    if (bag.status !== 'OPEN') throw new BadRequestException(`Bag is ${bag.status}`);
    if (!bag.shipments.length && !bag.parts.length) throw new BadRequestException('Bag is empty');
    const total = weight ?? bag.parts.reduce((s, x) => s.add(x.weight), bag.shipments.reduce((s, x) => s.add(x.actualWeight), D(0))).toNumber();
    await this.prisma.bag.update({ where: { id: bag.id }, data: { status: 'CLOSED', weight: total } });
    return this.bag(bag.id);
  }

  createManifest(b: z.infer<typeof ManifestSchema>, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const manifestNo = await nextNumber(tx, `MF${this.yymmdd()}`, 3);
      // Charges marked "default" in the Manifest charge master start on every manifest at 0.
      const defaults = await tx.masterRecord.findMany({ where: { type: 'manifest-charge', active: true } });
      const charges = defaults.filter((d) => (d.data as any)?.default === true).map((d) => ({ name: d.name, amount: 0, createdById: user.id }));
      return tx.manifest.create({ data: { ...b, manifestDate: b.manifestDate ?? istToday(), manifestNo, createdById: user.id, charges: { create: charges } } });
    });
  }

  async update(id: string, b: z.infer<typeof ManifestUpdateSchema>, user: AuthUser) {
    const m = await this.manifest(id);
    if ((b.hubId && b.hubId !== m.hubId) || (b.vendorId && b.vendorId !== m.vendorId)) {
      if (m.status !== 'OPEN' || m.bags.length) throw new BadRequestException('Hub and vendor can only change on an open manifest with no bags');
    }
    await this.prisma.manifest.update({ where: { id: m.id }, data: b });
    await audit(this.prisma, user.id, 'manifest', m.id, 'update', b);
    return this.manifest(m.id);
  }

  async addCharge(id: string, b: z.infer<typeof ChargeSchema>, user: AuthUser) {
    const m = await this.manifest(id);
    await this.prisma.manifestCharge.create({ data: { ...b, manifestId: m.id, createdById: user.id } });
    await audit(this.prisma, user.id, 'manifest', m.id, 'add_charge', b);
    return this.manifest(m.id);
  }

  async updateCharge(id: string, chargeId: string, b: Partial<z.infer<typeof ChargeSchema>>, user: AuthUser) {
    const m = await this.manifest(id);
    if (!m.charges.some((c) => c.id === chargeId)) throw new NotFoundException('Charge not found');
    await this.prisma.manifestCharge.update({ where: { id: chargeId }, data: b });
    await audit(this.prisma, user.id, 'manifest', m.id, 'update_charge', { chargeId, ...b });
    return this.manifest(m.id);
  }

  async removeCharge(id: string, chargeId: string, user: AuthUser) {
    const m = await this.manifest(id);
    const c = m.charges.find((x) => x.id === chargeId);
    if (!c) throw new NotFoundException('Charge not found');
    await this.prisma.manifestCharge.delete({ where: { id: chargeId } });
    await audit(this.prisma, user.id, 'manifest', m.id, 'remove_charge', { name: c.name, amount: c.amount });
    return this.manifest(m.id);
  }

  async saveImage(id: string, kind: 'cd' | 'mawb', file: Express.Multer.File | undefined, user: AuthUser) {
    if (!file) throw new BadRequestException('Attach a file (field name "file")');
    const m = await this.manifest(id);
    const path = await this.storage.save('docs', file.buffer);
    await this.prisma.manifest.update({ where: { id: m.id }, data: kind === 'cd' ? { cdImagePath: path } : { mawbImagePath: path } });
    await audit(this.prisma, user.id, 'manifest', m.id, `${kind}_image`);
    return this.manifest(m.id);
  }

  async image(id: string, kind: 'cd' | 'mawb') {
    const m = await this.prisma.manifest.findFirst({ where: { OR: [{ id }, { manifestNo: id.toUpperCase() }] }, select: { manifestNo: true, cdImagePath: true, mawbImagePath: true } });
    const path = kind === 'cd' ? m?.cdImagePath : m?.mawbImagePath;
    if (!m || !path) throw new NotFoundException('No image uploaded');
    return { ...(await this.storage.read(path)), name: `${m.manifestNo}-${kind}` };
  }

  where(q: ListQ): Prisma.ManifestWhereInput {
    const has = (t: string) => ({ contains: t, ...ci() });
    return {
      status: q.status,
      hubId: q.hubId,
      vendorId: q.vendorId,
      lineHaulVendorId: q.lineHaulVendorId,
      manifestDate: q.from || q.to ? { gte: q.from ? istStart(q.from) : undefined, lte: q.to ? istEnd(q.to) : undefined } : undefined,
      OR: q.q ? [{ manifestNo: has(q.q.toUpperCase()) }, { mawbNo: has(q.q) }, { runNo: has(q.q) }, { vehicleNo: has(q.q) }, { cdNo: has(q.q) }, { masterEdiBagNo: has(q.q) }] : undefined,
      bags: q.awbNo
        ? { some: { OR: [{ shipments: { some: { OR: [{ awbNo: q.awbNo.toUpperCase() }, { forwardingNo: q.awbNo }] } } }, { parts: { some: { OR: [{ pcNo: q.awbNo.toUpperCase() }, { forwardingNo: q.awbNo }, { shipment: { awbNo: q.awbNo.toUpperCase() } }] } } }] } }
        : undefined,
    };
  }

  /** List rows with the ITD totals: bags, AWBs, pieces, weights, charges. */
  async list(q: ListQ) {
    const rows = await this.prisma.manifest.findMany({
      where: this.where(q),
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: {
        hub: { select: { code: true, name: true } },
        vendor: { select: { code: true, name: true } },
        charges: { select: { amount: true, gstPercent: true } },
        bags: {
          select: {
            weight: true,
            shipments: { select: { pieces: true, actualWeight: true, volumetricWeight: true, chargeableWeight: true } },
            parts: { select: { pieces: true, weight: true } },
          },
        },
      },
    });
    const ids = [...new Set(rows.flatMap((r) => [r.lineHaulVendorId, r.destHubId]).filter((x): x is string => !!x))];
    const [vendors, hubs] = await Promise.all([
      this.prisma.vendor.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } }),
      this.prisma.hub.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } }),
    ]);
    const code = new Map([...vendors, ...hubs].map((x) => [x.id, x.code]));
    return rows.map(({ bags, charges, ...m }) => {
      // A part of a split AWB counts as one line, with its own pieces and weight.
      const ships = [...bags.flatMap((b) => b.shipments), ...bags.flatMap((b) => b.parts).map((p) => ({ pieces: p.pieces, actualWeight: p.weight, volumetricWeight: p.weight, chargeableWeight: p.weight }))];
      const sum = (k: 'actualWeight' | 'volumetricWeight' | 'chargeableWeight') => Math.round(ships.reduce((t, s) => t + Number(s[k] ?? 0), 0) * 1000) / 1000;
      return {
        ...m,
        lineHaulVendorCode: m.lineHaulVendorId ? code.get(m.lineHaulVendorId) ?? null : null,
        destHubCode: m.destHubId ? code.get(m.destHubId) ?? null : null,
        bagCount: bags.length,
        awbCount: ships.length,
        pieces: ships.reduce((n, s) => n + s.pieces, 0),
        bagWeight: Math.round(bags.reduce((t, b) => t + Number(b.weight ?? 0), 0) * 1000) / 1000,
        actualWeight: sum('actualWeight'),
        volumetricWeight: sum('volumetricWeight'),
        chargeableWeight: sum('chargeableWeight'),
        chargeTotal: Math.round(charges.reduce((t, c) => t + Number(c.amount) * (1 + Number(c.gstPercent) / 100), 0) * 100) / 100,
      };
    });
  }

  /** ITD "Export Billing": one row per manifest with weights and vendor charges. */
  async billingCsv(q: ListQ) {
    const rows = await this.list(q);
    const charges = await this.prisma.manifestCharge.findMany({ where: { manifestId: { in: rows.map((r) => r.id) } } });
    const names = [...new Set(charges.map((c) => c.name))].sort();
    const header = ['Manifest', 'Manifest date', 'Hub', 'Vendor', 'Line haul vendor', 'MAWB', 'Run no.', 'Flight', 'Vehicle', 'CD no.', 'Bags', 'AWBs', 'Pcs', 'Actual wt', 'Vol. wt', 'Chg wt', 'Vendor wt', ...names, 'Charges incl. GST', 'Status'];
    const lines = [header.map(csvCell).join(',')];
    for (const r of rows) {
      const mine = charges.filter((c) => c.manifestId === r.id);
      const byName = names.map((n) => mine.filter((c) => c.name === n).reduce((t, c) => t + Number(c.amount), 0));
      lines.push(
        [r.manifestNo, r.manifestDate?.toISOString().slice(0, 10), r.hub.code, r.vendor.code, r.lineHaulVendorCode, r.mawbNo, r.runNo, r.flightNo, r.vehicleNo, r.cdNo, r.bagCount, r.awbCount, r.pieces, r.actualWeight, r.volumetricWeight, r.chargeableWeight, r.vendorWeight, ...byName, r.chargeTotal, r.status]
          .map(csvCell)
          .join(','),
      );
    }
    return lines.join('\r\n');
  }

  async manifest(id: string) {
    const m = await this.prisma.manifest.findFirst({
      where: { OR: [{ id }, { manifestNo: id.toUpperCase() }] },
      include: {
        hub: true,
        vendor: true,
        charges: { orderBy: { createdAt: 'asc' } },
        bags: {
          include: {
            shipments: {
              select: { id: true, awbNo: true, forwardingNo: true, destCountry: true, destCity: true, pieces: true, actualWeight: true, chargeableWeight: true, contents: true, declaredValue: true, currency: true, consignee: true, serviceId: true },
            },
            parts: { orderBy: { pcNo: 'asc' }, include: { shipment: PART_SHIP } },
          },
        },
      },
    });
    if (!m) throw new NotFoundException('Manifest not found');
    const [lineHaulVendor, destHub] = await Promise.all([
      m.lineHaulVendorId ? this.prisma.vendor.findUnique({ where: { id: m.lineHaulVendorId }, select: { id: true, code: true, name: true } }) : null,
      m.destHubId ? this.prisma.hub.findUnique({ where: { id: m.destHubId }, select: { id: true, code: true, name: true } }) : null,
    ]);
    const { cdImagePath, mawbImagePath, ...rest } = m;
    return { ...rest, lineHaulVendor, destHub, hasCdImage: !!cdImagePath, hasMawbImage: !!mawbImagePath };
  }

  async addBag(manifestId: string, bagNo: string) {
    const m = await this.manifest(manifestId);
    if (m.status !== 'OPEN') throw new BadRequestException(`Manifest is ${m.status}`);
    const bag = await this.bag(bagNo);
    if (bag.status !== 'CLOSED') throw new BadRequestException('Close the bag before adding it to a manifest');
    if (bag.manifestId) throw new BadRequestException(`Bag ${bag.bagNo} is already manifested`);
    if (bag.hubId !== m.hubId) throw new BadRequestException('Bag belongs to another hub');
    // Every AWB in the bag must go with this manifest's vendor.
    const inBag = await this.prisma.shipment.findMany({ where: { OR: [{ bagId: bag.id }, { parts: { some: { bagId: bag.id } } }] }, select: { serviceId: true } });
    const services = await this.prisma.service.findMany({ where: { id: { in: [...new Set(inBag.map((s) => s.serviceId))] } } });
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
      // Split AWBs: manifested once every part is on a closed manifest, else "partly manifested".
      for (const sp of await this.splitIn(tx, bagIds)) {
        const here = sp.parts.filter((p) => p.bagId && bagIds.includes(p.bagId)).map((p) => p.pcNo);
        const all = sp.parts.every((p) => p.bag?.manifest && p.bag.manifest.status !== 'OPEN');
        await tx.shipment.update({
          where: { id: sp.id },
          data: {
            status: all && sp.status === 'BAGGED' ? 'MANIFESTED' : undefined,
            events: { create: { code: 'MANIFESTED', description: `${all ? 'Manifested' : 'Partly manifested'} on ${m.manifestNo} (${here.join(', ')})`, eventAt: new Date(), source: 'SYSTEM', createdById: user.id } },
          },
        });
      }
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
      for (const sp of await this.splitIn(tx, bagIds)) {
        const here = sp.parts.filter((p) => p.bagId && bagIds.includes(p.bagId)).map((p) => p.pcNo);
        await tx.shipment.update({
          where: { id: sp.id },
          data: {
            status: sp.status === 'BAGGED' || sp.status === 'MANIFESTED' ? 'IN_TRANSIT' : undefined,
            events: { create: { code: 'IN_TRANSIT', description: `${here.join(', ')} departed from ${m.hub.name}${where ? ' (' + where + ')' : ''}`, location: m.hub.city ?? undefined, eventAt: new Date(), source: 'SYSTEM', createdById: user.id } },
          },
        });
      }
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
      this.prisma.shipment.updateMany({ where: { bagId: null, parts: { some: { bagId: { in: bagIds } } }, status: 'MANIFESTED' }, data: { status: 'BAGGED' } }),
    ]);
    await audit(this.prisma, user.id, 'manifest', m.id, 'reopen');
    return this.manifest(m.id);
  }

  /** Split AWBs with at least one part in these bags, with where every part is. */
  private splitIn(tx: Prisma.TransactionClient, bagIds: string[]) {
    return tx.shipment.findMany({
      where: { bagId: null, parts: { some: { bagId: { in: bagIds } } } },
      select: { id: true, status: true, parts: { orderBy: { partNo: 'asc' }, select: { pcNo: true, bagId: true, bag: { select: { manifest: { select: { status: true } } } } } } },
    });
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
    for (const b of m.bags)
      for (const p of b.parts)
        lines.push(
          [m.manifestNo, b.bagNo, p.pcNo, p.forwardingNo ?? p.shipment.forwardingNo, (p.shipment.consignee as any)?.name, p.shipment.destCity, p.shipment.destCountry, p.pieces, p.weight, p.weight, p.shipment.contents, '', p.shipment.currency]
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
  manifests(@ZodQuery(ListSchema) q: ListQ) {
    return this.svc.list(q);
  }
  @Get('manifests/billing.csv') @RequirePermission('manifest:export')
  async billing(@ZodQuery(ListSchema) q: ListQ, @Res() res: Response) {
    const body = await this.svc.billingCsv(q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="manifest-billing.csv"');
    res.send('\uFEFF' + body);
  }
  @Post('manifests') @RequirePermission('manifest:create')
  create(@ZodBody(ManifestSchema) b: z.infer<typeof ManifestSchema>, @CurrentUser() u: AuthUser) { return this.svc.createManifest(b, u); }
  @Get('manifests/:id') @RequirePermission('manifest:view')
  get(@Param('id') id: string) { return this.svc.manifest(id); }
  @Patch('manifests/:id') @RequirePermission('manifest:update')
  update(@Param('id') id: string, @ZodBody(ManifestUpdateSchema) b: z.infer<typeof ManifestUpdateSchema>, @CurrentUser() u: AuthUser) { return this.svc.update(id, b, u); }
  @Post('manifests/:id/charges') @RequirePermission('manifest:update')
  addCharge(@Param('id') id: string, @ZodBody(ChargeSchema) b: z.infer<typeof ChargeSchema>, @CurrentUser() u: AuthUser) { return this.svc.addCharge(id, b, u); }
  @Patch('manifests/:id/charges/:cid') @RequirePermission('manifest:update')
  updateCharge(@Param('id') id: string, @Param('cid') cid: string, @ZodBody(patchOf(ChargeSchema)) b: Partial<z.infer<typeof ChargeSchema>>, @CurrentUser() u: AuthUser) { return this.svc.updateCharge(id, cid, b, u); }
  @Delete('manifests/:id/charges/:cid') @RequirePermission('manifest:update')
  removeCharge(@Param('id') id: string, @Param('cid') cid: string, @CurrentUser() u: AuthUser) { return this.svc.removeCharge(id, cid, u); }
  @Post('manifests/:id/images/:kind') @RequirePermission('manifest:update')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  saveImage(@Param('id') id: string, @Param('kind') kind: string, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() u: AuthUser) {
    if (kind !== 'cd' && kind !== 'mawb') throw new NotFoundException();
    return this.svc.saveImage(id, kind, file, u);
  }
  @Get('manifests/:id/images/:kind') @RequirePermission('manifest:view')
  async image(@Param('id') id: string, @Param('kind') kind: string, @Res() res: Response) {
    if (kind !== 'cd' && kind !== 'mawb') throw new NotFoundException();
    const f = await this.svc.image(id, kind);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${f.name}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
  }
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

@Module({ providers: [ManifestsService, SplitAwbService], controllers: [ManifestsController, SplitAwbController] })
export class ManifestsModule {}
