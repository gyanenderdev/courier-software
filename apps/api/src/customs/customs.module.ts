import { BadRequestException, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { csvCell } from '../common/csv';
import { money } from '../common/money';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { istDay, istRange } from '../reports/aggregate';
import { ShipmentsModule } from '../shipments/shipments.module';
import { ShipmentsService } from '../shipments/shipments.service';
import { customsHtml, eccsRows } from './documents';
import { checkEntry, CustomsForm, direction, hasErrors, KYC_TYPES, shipmentDirection, suggestForm, toInr } from './rules';

export interface CustomsSettings {
  courierName?: string;
  courierRegNo?: string;
  exportPort?: string;
  importPort?: string;
  airportName?: string;
}

const FORMS = ['CSB_III', 'CSB_IV', 'CSB_V', 'CBE_XI', 'CBE_XII', 'CBE_XIII'] as const;
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const opt = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => (v ? v : null));
const optUpper = (max: number) => opt(max).transform((v) => (v ? v.toUpperCase() : null));

const ItemInput = z.object({
  description: z.string().trim().min(1).max(200),
  hsCode: z.string().trim().max(20).nullish().transform((v) => (v ? v.replace(/\s|\./g, '') : null)),
  quantity: z.coerce.number().int().positive(),
  unit: z.string().trim().min(1).max(10).default('PCS').transform((v) => v.toUpperCase()),
  unitValue: z.coerce.number().min(0),
});

const SaveSchema = z.object({
  form: z.enum(FORMS),
  invoiceNo: opt(40),
  invoiceDate: ymd.nullish(),
  currency: z.string().trim().length(3).transform((v) => v.toUpperCase()),
  exchangeRate: z.coerce.number().positive().max(100000),
  invoiceValueFc: z.coerce.number().min(0),
  iec: optUpper(10),
  adCode: optUpper(20),
  gstin: optUpper(15),
  kycType: z.enum(KYC_TYPES).nullish(),
  kycNo: opt(40),
  taxStatus: z.enum(['LUT', 'IGST_PAID', 'NOT_APPLICABLE']),
  lutNo: optUpper(40),
  igstAmount: z.coerce.number().min(0).default(0),
  stateOfOrigin: opt(60),
  districtOfOrigin: opt(60),
  ecommerce: z.boolean().default(false),
  dutyAmount: z.coerce.number().min(0).default(0),
  remarks: opt(500),
  items: z.array(ItemInput).max(100).optional(),
});
type SaveInput = z.infer<typeof SaveSchema>;

const TABS = ['pending', 'ready', 'filed', 'held', 'cleared'] as const;
const ListQuery = z.object({
  tab: z.enum(TABS).default('pending'),
  direction: z.enum(['EXPORT', 'IMPORT']).optional(),
  from: ymd.optional(),
  to: ymd.optional(),
  q: z.string().trim().max(40).optional(),
});

const BatchSchema = z
  .object({
    direction: z.enum(['EXPORT', 'IMPORT']),
    port: optUpper(10),
    mawbNo: opt(30),
    flightNo: optUpper(15),
    flightDate: ymd.nullish(),
    manifestId: z.string().optional(),
    awbs: z.array(z.string().trim().min(1)).max(2000).optional(),
  })
  .refine((b) => b.manifestId || b.awbs?.length, { message: 'Pick a manifest or some AWBs', path: ['awbs'] });

const FiledSchema = z.object({
  refs: z.array(z.object({ awbNo: z.string().trim(), filedRef: z.string().trim().min(1).max(40) })).max(2000).default([]),
  filedRef: opt(40), // one reference for the whole batch, used where an AWB has none
});
const StatusSchema = z
  .object({ status: z.enum(['CLEARED', 'HELD', 'FILED']), reason: opt(300), dutyAmount: z.coerce.number().min(0).optional() })
  .refine((b) => b.status !== 'HELD' || b.reason, { message: 'Say why customs is holding it', path: ['reason'] });

const SettingsSchema = z.object({
  courierName: opt(120),
  courierRegNo: optUpper(40),
  exportPort: optUpper(10),
  importPort: optUpper(10),
  airportName: opt(80),
});

const LOCKED = ['FILED', 'CLEARED'];
const shipmentInclude = {
  customer: { select: { id: true, code: true, name: true, iec: true, gstin: true, adCode: true, lutNo: true, lutValidTill: true, billingCompanyId: true } },
  service: { select: { code: true, name: true } },
  items: { orderBy: { id: 'asc' } },
  customs: { include: { batch: { select: { id: true, batchNo: true, status: true } } } },
} satisfies Prisma.ShipmentInclude;
type LoadedShipment = Prisma.ShipmentGetPayload<{ include: typeof shipmentInclude }>;
type Addr = { name?: string; company?: string; city?: string; state?: string; country?: string; taxId?: string };

const n = (v: unknown) => Number(v ?? 0);

@Injectable()
export class CustomsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shipments: ShipmentsService,
  ) {}

  /** International shipments only: India to abroad, or abroad to India. */
  private crossBorder(dir?: 'EXPORT' | 'IMPORT'): Prisma.ShipmentWhereInput {
    const exp = { originCountry: 'IN', destCountry: { not: 'IN' } };
    const imp = { originCountry: { not: 'IN' }, destCountry: 'IN' };
    if (dir === 'EXPORT') return exp;
    if (dir === 'IMPORT') return imp;
    return { OR: [exp, imp] };
  }

  async settings(companyId?: string | null): Promise<CustomsSettings & { companyName?: string }> {
    const c = companyId
      ? await this.prisma.company.findUnique({ where: { id: companyId } })
      : await this.prisma.company.findFirst({ where: { active: true }, orderBy: { createdAt: 'asc' } });
    if (!c) return {};
    const s = (c.customsSettings ?? {}) as CustomsSettings;
    return { ...s, courierName: s.courierName || c.name, companyName: c.name };
  }

  async saveSettings(companyId: string, input: z.infer<typeof SettingsSchema>, user: AuthUser) {
    const c = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!c) throw new NotFoundException('Company not found');
    await this.prisma.company.update({ where: { id: companyId }, data: { customsSettings: input } });
    await audit(this.prisma, user.id, 'company', companyId, 'customs-settings', input);
    return this.settings(companyId);
  }

  private async load(awb: string, user: AuthUser): Promise<LoadedShipment> {
    const s = await this.prisma.shipment.findFirst({
      where: { AND: [{ awbNo: awb.toUpperCase() }, this.shipments.hubScope(user)] },
      include: shipmentInclude,
    });
    if (!s) throw new NotFoundException('AWB not found');
    if (!shipmentDirection(s.originCountry, s.destCountry)) throw new BadRequestException('Domestic shipment: no customs filing needed');
    return s;
  }

  /** What we would fill in for a shipment that has no customs entry yet. */
  private draft(s: LoadedShipment) {
    const shipper = (s.shipper ?? {}) as Addr;
    const consignee = (s.consignee ?? {}) as Addr;
    const dir = shipmentDirection(s.originCountry, s.destCountry)!;
    const cu = s.customer;
    const inr = s.currency === 'INR';
    const lutValid = cu.lutNo && (!cu.lutValidTill || istDay(cu.lutValidTill) >= istDay(new Date()));
    const picked = (s as any).csbForm as SaveInput['form'] | null;
    const form = picked && dir === 'EXPORT' ? picked : suggestForm({
      originCountry: s.originCountry,
      destCountry: s.destCountry,
      docType: s.docType,
      valueInr: inr ? n(s.declaredValue) : 0,
      hasIec: !!cu.iec,
    })!;
    return {
      form,
      invoiceNo: (s as any).commercialInvoiceNo ?? s.referenceNo ?? null,
      invoiceDate: (s as any).commercialInvoiceDate ? istDay((s as any).commercialInvoiceDate) : istDay(s.bookingDate),
      currency: s.currency,
      exchangeRate: 1,
      invoiceValueFc: n(s.declaredValue),
      iec: dir === 'EXPORT' ? cu.iec : null,
      adCode: dir === 'EXPORT' ? cu.adCode : null,
      gstin: dir === 'EXPORT' ? cu.gstin : (consignee.taxId ?? null),
      kycType: null as string | null,
      kycNo: null as string | null,
      taxStatus: (form === 'CSB_V' ? (lutValid && !(s as any).igstPaid ? 'LUT' : 'IGST_PAID') : 'NOT_APPLICABLE') as SaveInput['taxStatus'],
      lutNo: form === 'CSB_V' && lutValid ? cu.lutNo : null,
      igstAmount: ((s as any).items ?? []).reduce((t: number, i: any) => t + Number(i.igstAmount ?? 0), 0),
      stateOfOrigin: dir === 'EXPORT' ? (shipper.state ?? null) : null,
      districtOfOrigin: dir === 'EXPORT' ? (shipper.city ?? null) : null,
      ecommerce: (s as any).exportType === 'ECOMMERCE',
      dutyAmount: 0,
      remarks: null as string | null,
    };
  }

  private checks(s: LoadedShipment, e: Omit<SaveInput, 'items' | 'invoiceDate'> & { invoiceDate?: string | Date | null }, items: { description: string; hsCode: string | null; quantity: number; unitValue: unknown }[]) {
    return checkEntry({
      ...e,
      docType: s.docType,
      originCountry: s.originCountry,
      destCountry: s.destCountry,
      exchangeRate: n(e.exchangeRate),
      invoiceValueFc: n(e.invoiceValueFc),
      igstAmount: n(e.igstAmount),
      items: items.map((i) => ({ description: i.description, hsCode: i.hsCode, quantity: i.quantity, unitValue: n(i.unitValue) })),
    });
  }

  private view(s: LoadedShipment, settings: CustomsSettings) {
    const saved = s.customs;
    const entry = saved
      ? {
          ...saved,
          invoiceDate: saved.invoiceDate ? saved.invoiceDate.toISOString().slice(0, 10) : null,
          exchangeRate: n(saved.exchangeRate),
          invoiceValueFc: n(saved.invoiceValueFc),
          valueInr: n(saved.valueInr),
          igstAmount: n(saved.igstAmount),
          dutyAmount: n(saved.dutyAmount),
        }
      : null;
    const values = entry ?? this.draft(s);
    const checks = this.checks(s, values as any, s.items);
    return {
      shipment: {
        id: s.id, awbNo: s.awbNo, bookingDate: s.bookingDate, status: s.status, docType: s.docType, pieces: s.pieces,
        actualWeight: s.actualWeight, chargeableWeight: s.chargeableWeight, originCountry: s.originCountry, destCountry: s.destCountry,
        destCity: s.destCity, shipper: s.shipper, consignee: s.consignee, contents: s.contents, declaredValue: s.declaredValue, currency: s.currency,
        forwardingNo: s.forwardingNo, customer: { id: s.customer.id, code: s.customer.code, name: s.customer.name }, service: s.service,
      },
      direction: shipmentDirection(s.originCountry, s.destCountry),
      saved: !!saved,
      entry: entry ?? { ...values, status: 'DRAFT', valueInr: toInr(values.invoiceValueFc, values.exchangeRate) },
      items: s.items.map((i) => ({ id: i.id, description: i.description, hsCode: i.hsCode, quantity: i.quantity, unit: i.unit, unitValue: n(i.unitValue) })),
      checks,
      locked: !!saved && LOCKED.includes(saved.status),
      settings,
    };
  }

  async get(awb: string, user: AuthUser) {
    const s = await this.load(awb, user);
    return this.view(s, await this.settings(s.customer.billingCompanyId));
  }

  async save(awb: string, input: SaveInput, user: AuthUser) {
    const s = await this.load(awb, user);
    const prev = s.customs;
    if (prev && LOCKED.includes(prev.status)) throw new BadRequestException(`Already ${prev.status.toLowerCase()} with customs; it can not be changed here`);
    const dir = shipmentDirection(s.originCountry, s.destCountry)!;
    if (direction(input.form as CustomsForm) !== dir) throw new BadRequestException(`This AWB is an ${dir.toLowerCase()}; pick a ${dir === 'EXPORT' ? 'CSB' : 'CBE'} form`);

    const items = input.items ?? s.items.map((i) => ({ ...i, unitValue: n(i.unitValue) }));
    const { items: _i, invoiceDate, ...fields } = input;
    const checks = this.checks(s, { ...fields, invoiceDate }, items);
    const ok = !hasErrors(checks);
    // A held entry stays held until customs clears it; otherwise READY once every check passes.
    const status = prev?.status === 'HELD' ? 'HELD' : ok ? 'READY' : 'DRAFT';
    // An entry that is no longer ready drops out of a batch that is not filed yet.
    const dropBatch = !ok && prev?.batchId && prev.batch?.status === 'READY';

    const data = {
      ...fields,
      invoiceDate: invoiceDate ? new Date(`${invoiceDate}T00:00:00Z`) : null,
      valueInr: money(toInr(input.invoiceValueFc, input.exchangeRate)),
      igstAmount: money(input.igstAmount),
      dutyAmount: money(input.dutyAmount),
      status,
      updatedById: user.id,
      ...(dropBatch ? { batchId: null } : {}),
    } as const;

    await this.prisma.$transaction(async (tx) => {
      if (input.items) {
        await tx.shipmentItem.deleteMany({ where: { shipmentId: s.id } });
        await tx.shipmentItem.createMany({ data: input.items.map((i) => ({ ...i, shipmentId: s.id })) });
      }
      await tx.customsEntry.upsert({ where: { shipmentId: s.id }, create: { ...data, shipmentId: s.id }, update: data });
    });
    await audit(this.prisma, user.id, 'customs', s.awbNo, prev ? 'update' : 'create', { form: input.form, status, errors: checks.filter((c) => c.level === 'error').length });
    return this.get(awb, user);
  }

  /** Worklist: pending = international AWBs with no entry or failing checks. */
  async list(q: z.infer<typeof ListQuery>, user: AuthUser) {
    const range = q.from || q.to ? { bookingDate: istRange(q.from ?? '2000-01-01', q.to ?? istDay(new Date())) } : {};
    const base: Prisma.ShipmentWhereInput = {
      AND: [this.shipments.hubScope(user), this.crossBorder(q.direction), { status: { not: 'CANCELLED' } }, range, q.q ? { awbNo: { contains: q.q.toUpperCase() } } : {}],
    };
    const tabWhere = (t: (typeof TABS)[number]): Prisma.ShipmentWhereInput => {
      if (t === 'pending') return { OR: [{ customs: { is: null } }, { customs: { is: { status: 'DRAFT' } } }] };
      return { customs: { is: { status: t.toUpperCase() as any } } };
    };
    const [rows, ...counts] = await Promise.all([
      this.prisma.shipment.findMany({
        where: { AND: [base, tabWhere(q.tab)] },
        orderBy: { bookingDate: 'desc' },
        take: 500,
        select: {
          id: true, awbNo: true, bookingDate: true, status: true, docType: true, originCountry: true, destCountry: true, destCity: true, pieces: true,
          chargeableWeight: true, declaredValue: true, currency: true, consignee: true,
          customer: { select: { code: true, name: true } },
          customs: { select: { id: true, form: true, status: true, valueInr: true, filedRef: true, holdReason: true, batch: { select: { id: true, batchNo: true } } } },
        },
      }),
      ...TABS.map((t) => this.prisma.shipment.count({ where: { AND: [base, tabWhere(t)] } })),
    ]);
    return {
      counts: Object.fromEntries(TABS.map((t, i) => [t, counts[i]])),
      rows: rows.map((r) => ({ ...r, direction: shipmentDirection(r.originCountry, r.destCountry), consigneeName: (r.consignee as Addr)?.name ?? null, consignee: undefined })),
    };
  }

  // ---------- batches (one flight / MAWB filed together) ----------

  async createBatch(input: z.infer<typeof BatchSchema>, user: AuthUser) {
    let shipmentWhere: Prisma.ShipmentWhereInput;
    if (input.manifestId) {
      const m = await this.prisma.manifest.findUnique({ where: { id: input.manifestId } });
      if (!m) throw new NotFoundException('Manifest not found');
      input.mawbNo ??= m.mawbNo;
      input.flightNo ??= m.flightNo?.toUpperCase() ?? null;
      input.flightDate ??= m.departureAt ? istDay(m.departureAt) : null;
      shipmentWhere = { bag: { manifestId: m.id } };
    } else {
      shipmentWhere = { awbNo: { in: [...new Set(input.awbs!.map((a) => a.toUpperCase()))] } };
    }
    const list = await this.prisma.shipment.findMany({
      where: { AND: [shipmentWhere, this.shipments.hubScope(user), this.crossBorder(input.direction)] },
      select: { awbNo: true, customs: { select: { id: true, status: true, batchId: true, form: true } } },
    });
    if (input.awbs) {
      const found = new Set(list.map((s) => s.awbNo));
      const missing = input.awbs.map((a) => a.toUpperCase()).filter((a) => !found.has(a));
      if (missing.length) throw new BadRequestException(`Not ${input.direction.toLowerCase()} AWBs (or not found): ${missing.slice(0, 20).join(', ')}`);
    }
    if (!list.length) throw new BadRequestException(`No ${input.direction.toLowerCase()} AWBs in that manifest`);
    const notReady = list.filter((s) => s.customs?.status !== 'READY').map((s) => s.awbNo);
    if (notReady.length) throw new BadRequestException(`Fix customs details first (not ready): ${notReady.slice(0, 20).join(', ')}${notReady.length > 20 ? ` and ${notReady.length - 20} more` : ''}`);
    const inBatch = list.filter((s) => s.customs!.batchId).map((s) => s.awbNo);
    if (inBatch.length) throw new BadRequestException(`Already in another batch: ${inBatch.slice(0, 20).join(', ')}`);

    const settings = await this.settings();
    const batch = await this.prisma.$transaction(async (tx) => {
      const b = await tx.customsBatch.create({
        data: {
          batchNo: await nextNumber(tx, input.direction === 'EXPORT' ? 'CSBB' : 'CBEB', 6),
          direction: input.direction,
          port: input.port ?? (input.direction === 'EXPORT' ? settings.exportPort : settings.importPort) ?? null,
          mawbNo: input.mawbNo ?? null,
          flightNo: input.flightNo ?? null,
          flightDate: input.flightDate ? new Date(`${input.flightDate}T00:00:00Z`) : null,
          manifestId: input.manifestId ?? null,
          createdById: user.id,
        },
      });
      const ids = list.map((s) => s.customs!.id);
      // Guarded update so two people batching the same AWB at once can't both win.
      const r = await tx.customsEntry.updateMany({ where: { id: { in: ids }, batchId: null, status: 'READY' }, data: { batchId: b.id } });
      if (r.count !== ids.length) throw new BadRequestException('Some AWBs changed while batching; please try again');
      return b;
    });
    await audit(this.prisma, user.id, 'customs-batch', batch.id, 'create', { batchNo: batch.batchNo, awbs: list.length });
    return this.batch(batch.id);
  }

  listBatches() {
    return this.prisma.customsBatch.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { _count: { select: { entries: true } } } });
  }

  async batch(id: string) {
    const b = await this.prisma.customsBatch.findUnique({
      where: { id },
      include: {
        entries: {
          orderBy: { shipment: { awbNo: 'asc' } },
          include: {
            shipment: {
              select: {
                id: true, awbNo: true, bookingDate: true, docType: true, pieces: true, actualWeight: true, chargeableWeight: true, originCountry: true, destCountry: true,
                destCity: true, shipper: true, consignee: true, forwardingNo: true, contents: true, items: { orderBy: { id: 'asc' } },
                customer: { select: { code: true, name: true, billingCompanyId: true } },
              },
            },
          },
        },
      },
    });
    if (!b) throw new NotFoundException('Batch not found');
    return b;
  }

  async removeEntry(batchId: string, entryId: string, user: AuthUser) {
    const b = await this.prisma.customsBatch.findUnique({ where: { id: batchId } });
    if (!b) throw new NotFoundException('Batch not found');
    if (b.status !== 'READY') throw new BadRequestException('Batch is already filed');
    const r = await this.prisma.customsEntry.updateMany({ where: { id: entryId, batchId }, data: { batchId: null } });
    if (!r.count) throw new NotFoundException('AWB is not in this batch');
    await audit(this.prisma, user.id, 'customs-batch', batchId, 'remove', { entryId });
    return this.batch(batchId);
  }

  async markFiled(batchId: string, input: z.infer<typeof FiledSchema>, user: AuthUser) {
    const b = await this.batch(batchId);
    if (b.status !== 'READY') throw new BadRequestException('Batch is already filed');
    if (!b.entries.length) throw new BadRequestException('Batch has no AWBs');
    const refByAwb = new Map(input.refs.map((r) => [r.awbNo.toUpperCase(), r.filedRef]));
    const unknown = [...refByAwb.keys()].filter((a) => !b.entries.some((e) => e.shipment.awbNo === a));
    if (unknown.length) throw new BadRequestException(`Not in this batch: ${unknown.slice(0, 20).join(', ')}`);
    const now = new Date();
    await this.prisma.$transaction([
      ...b.entries.map((e) =>
        this.prisma.customsEntry.update({ where: { id: e.id }, data: { status: 'FILED', filedAt: now, filedRef: refByAwb.get(e.shipment.awbNo) ?? input.filedRef ?? e.filedRef } }),
      ),
      this.prisma.customsBatch.update({ where: { id: b.id }, data: { status: 'FILED', filedAt: now } }),
    ]);
    await audit(this.prisma, user.id, 'customs-batch', b.id, 'filed', { refs: input.refs.length, filedRef: input.filedRef });
    return this.batch(b.id);
  }

  /** Customs outcome for one AWB after filing: cleared, held (query) or back to filed. */
  async setStatus(entryId: string, input: z.infer<typeof StatusSchema>, user: AuthUser) {
    const e = await this.prisma.customsEntry.findUnique({ where: { id: entryId }, include: { shipment: { select: { awbNo: true } } } });
    if (!e) throw new NotFoundException('Customs entry not found');
    if (!['FILED', 'HELD', 'CLEARED'].includes(e.status)) throw new BadRequestException('File it with customs first');
    await this.prisma.customsEntry.update({
      where: { id: e.id },
      data: {
        status: input.status,
        clearedAt: input.status === 'CLEARED' ? new Date() : null,
        holdReason: input.status === 'HELD' ? input.reason : null,
        dutyAmount: input.dutyAmount !== undefined ? money(input.dutyAmount) : undefined,
      },
    });
    if (e.batchId) {
      const open = await this.prisma.customsEntry.count({ where: { batchId: e.batchId, status: { not: 'CLEARED' } } });
      await this.prisma.customsBatch.update({ where: { id: e.batchId }, data: { status: open ? 'FILED' : 'CLEARED' } });
    }
    await audit(this.prisma, user.id, 'customs', e.shipment.awbNo, input.status.toLowerCase(), { reason: input.reason });
    return { id: e.id, status: input.status };
  }

  async batchCsv(id: string) {
    const b = await this.batch(id);
    const settings = await this.settings(b.entries[0]?.shipment.customer.billingCompanyId);
    const rows = eccsRows(b, settings);
    return { name: `${b.batchNo}-eccs.csv`, csv: '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n' };
  }

  async batchHtml(id: string) {
    const b = await this.batch(id);
    const settings = await this.settings(b.entries[0]?.shipment.customer.billingCompanyId);
    return customsHtml(b.entries.map((e) => ({ entry: e, shipment: e.shipment })), settings, b);
  }

  async entryHtml(awb: string, user: AuthUser) {
    const s = await this.load(awb, user);
    if (!s.customs) throw new BadRequestException('Save the customs details first');
    const batch = s.customs.batchId ? await this.prisma.customsBatch.findUnique({ where: { id: s.customs.batchId } }) : null;
    return customsHtml([{ entry: s.customs, shipment: s }], await this.settings(s.customer.billingCompanyId), batch);
  }
}

@Controller('customs')
export class CustomsController {
  constructor(private readonly svc: CustomsService) {}

  @Get('settings/:companyId')
  @RequirePermission('customs:view')
  settings(@Param('companyId') id: string) {
    return this.svc.settings(id);
  }

  @Put('settings/:companyId')
  @RequirePermission('companies:update')
  saveSettings(@Param('companyId') id: string, @ZodBody(SettingsSchema) b: z.infer<typeof SettingsSchema>, @CurrentUser() u: AuthUser) {
    return this.svc.saveSettings(id, b, u);
  }

  @Get('entries')
  @RequirePermission('customs:view')
  list(@ZodQuery(ListQuery) q: z.infer<typeof ListQuery>, @CurrentUser() u: AuthUser) {
    return this.svc.list(q, u);
  }

  @Get('shipments/:awb')
  @RequirePermission('customs:view')
  get(@Param('awb') awb: string, @CurrentUser() u: AuthUser) {
    return this.svc.get(awb, u);
  }

  @Put('shipments/:awb')
  @RequirePermission('customs:update')
  save(@Param('awb') awb: string, @ZodBody(SaveSchema) b: SaveInput, @CurrentUser() u: AuthUser) {
    return this.svc.save(awb, b, u);
  }

  @Get('shipments/:awb/print')
  @RequirePermission('customs:view')
  async printEntry(@Param('awb') awb: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(await this.svc.entryHtml(awb, u));
  }

  @Post('entries/:id/status')
  @RequirePermission('customs:update')
  setStatus(@Param('id') id: string, @ZodBody(StatusSchema) b: z.infer<typeof StatusSchema>, @CurrentUser() u: AuthUser) {
    return this.svc.setStatus(id, b, u);
  }

  @Get('batches')
  @RequirePermission('customs:view')
  batches() {
    return this.svc.listBatches();
  }

  @Post('batches')
  @RequirePermission('customs:create')
  createBatch(@ZodBody(BatchSchema) b: z.infer<typeof BatchSchema>, @CurrentUser() u: AuthUser) {
    return this.svc.createBatch(b, u);
  }

  @Get('batches/:id')
  @RequirePermission('customs:view')
  batch(@Param('id') id: string) {
    return this.svc.batch(id);
  }

  @Delete('batches/:id/entries/:entryId')
  @RequirePermission('customs:update')
  remove(@Param('id') id: string, @Param('entryId') entryId: string, @CurrentUser() u: AuthUser) {
    return this.svc.removeEntry(id, entryId, u);
  }

  @Post('batches/:id/filed')
  @RequirePermission('customs:update')
  filed(@Param('id') id: string, @ZodBody(FiledSchema) b: z.infer<typeof FiledSchema>, @CurrentUser() u: AuthUser) {
    return this.svc.markFiled(id, b, u);
  }

  @Get('batches/:id/eccs.csv')
  @RequirePermission('customs:export')
  async csv(@Param('id') id: string, @Res() res: Response) {
    const { name, csv } = await this.svc.batchCsv(id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(csv);
  }

  @Get('batches/:id/print')
  @RequirePermission('customs:view')
  async print(@Param('id') id: string, @Res() res: Response) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(await this.svc.batchHtml(id));
  }
}

@Module({ imports: [ShipmentsModule], providers: [CustomsService], controllers: [CustomsController], exports: [CustomsService] })
export class CustomsModule {}
