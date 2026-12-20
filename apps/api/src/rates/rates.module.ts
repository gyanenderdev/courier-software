import { BadRequestException, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { audit } from '../common/audit';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { D, money } from '../common/money';
import { RuleContext, RulesService } from '../masters/rules';
import { Box, computeRate, computeWeights, RateError, RateResult, WeightResult } from './rate-engine';

export const BoxSchema = z.object({
  length: z.coerce.number().min(0),
  breadth: z.coerce.number().min(0),
  height: z.coerce.number().min(0),
  weight: z.coerce.number().min(0),
  count: z.coerce.number().int().min(1).max(999).optional(),
});

/** Weights typed by hand on the AWB (awb.weight:manual). */
export const WeightOverrideSchema = z.object({
  actualWeight: z.coerce.number().min(0).optional(),
  volumetricWeight: z.coerce.number().min(0).optional(),
  chargeableWeight: z.coerce.number().positive().optional(),
});
export type WeightOverride = z.infer<typeof WeightOverrideSchema>;

const QuoteSchema = z.object({
  customerId: z.string(),
  serviceId: z.string().optional(), // omit to quote every service that has a rate
  destCountry: z.string().length(2).transform((s) => s.toUpperCase()),
  docType: z.enum(['DOX', 'NDOX']).default('NDOX'),
  actualWeight: z.coerce.number().min(0).optional(),
  boxes: z.array(BoxSchema).default([]),
  consignerWeight: z.coerce.number().min(0).optional(),
  addWeight: z.coerce.number().min(0).optional(),
  date: z.coerce.date().optional(),
});

const SlabSchema = z.object({
  fromWeight: z.coerce.number().min(0),
  toWeight: z.coerce.number().positive(),
  type: z.enum(['FLAT', 'PER_KG', 'ADDITIONAL']),
  rate: z.coerce.number().min(0),
  step: z.coerce.number().positive().optional(),
});
const ChargeSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  basis: z.enum(['FIXED', 'PER_KG', 'PERCENT']).default('FIXED'),
  amount: z.coerce.number(),
  applyFsc: z.boolean().default(false),
});
const ContractSchema = z
  .object({
    name: z.string().min(1),
    kind: z.enum(['CUSTOMER', 'VENDOR']),
    customerId: z.string().optional().nullable(),
    vendorId: z.string().optional().nullable(),
    serviceId: z.string(),
    destZoneId: z.string(),
    basis: z.enum(['WEIGHT', 'BOX']).default('WEIGHT'),
    docType: z.enum(['ALL', 'DOX', 'NDOX']).default('ALL'),
    currency: z.string().default('INR'),
    minFreight: z.coerce.number().min(0).default(0),
    fscPercent: z.coerce.number().min(0).max(100).optional().nullable(),
    effectiveFrom: z.coerce.date(),
    effectiveTo: z.coerce.date().optional().nullable(),
    active: z.boolean().default(true),
    slabs: z.array(SlabSchema).min(1),
    charges: z.array(ChargeSchema).default([]),
  })
  .superRefine((c, ctx) => {
    const sorted = [...c.slabs].sort((a, b) => a.fromWeight - b.fromWeight);
    if (sorted[0].fromWeight !== 0) ctx.addIssue({ code: 'custom', path: ['slabs'], message: 'First slab must start at 0 kg' });
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].toWeight <= sorted[i].fromWeight)
        ctx.addIssue({ code: 'custom', path: ['slabs', i], message: 'toWeight must be greater than fromWeight' });
      if (i > 0 && sorted[i].fromWeight !== sorted[i - 1].toWeight)
        ctx.addIssue({ code: 'custom', path: ['slabs', i], message: 'Slabs must be continuous (each starts where the previous ends)' });
    }
    if (c.kind === 'VENDOR' && !c.vendorId) ctx.addIssue({ code: 'custom', path: ['vendorId'], message: 'Vendor contract needs vendorId' });
  });
type ContractInput = z.infer<typeof ContractSchema>;

export interface ServiceQuote {
  weightRuleId?: string | null;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  weights: WeightResult;
  sale: (RateResult & { contractId: string }) | null;
  purchase: (RateResult & { contractId: string }) | null;
  /** Vendor whose purchase rate was used (vendor mapping may change it). */
  vendorId?: string;
  error?: string;
}

@Injectable()
export class RatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
  ) {}

  async vendorFsc(vendorId: string, at: Date) {
    const f = await this.prisma.fuelSurcharge.findFirst({
      where: { vendorId, effectiveFrom: { lte: at } },
      orderBy: { effectiveFrom: 'desc' },
    });
    return f?.percent ?? 0;
  }

  /**
   * Picks the contract for a shipment. For sale rates a customer-specific
   * contract wins over the general tariff (customerId = null).
   */
  async findContract(kind: 'CUSTOMER' | 'VENDOR', opts: { customerId?: string; vendorId?: string; serviceId: string; destCountry: string; docType: string; at: Date }) {
    const zones = await this.prisma.zoneCountry.findMany({ where: { countryCode: opts.destCountry }, select: { zoneId: true } });
    if (!zones.length) return null;
    const base = {
      kind,
      active: true,
      serviceId: opts.serviceId,
      destZoneId: { in: zones.map((z) => z.zoneId) },
      docType: { in: ['ALL', opts.docType] },
      effectiveFrom: { lte: opts.at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: opts.at } }],
    };
    const include = { slabs: true, charges: true } as const;
    const orderBy = { effectiveFrom: 'desc' } as const;
    if (kind === 'VENDOR') return this.prisma.rateContract.findFirst({ where: { ...base, vendorId: opts.vendorId }, include, orderBy });
    return (
      (await this.prisma.rateContract.findFirst({ where: { ...base, customerId: opts.customerId }, include, orderBy })) ??
      (await this.prisma.rateContract.findFirst({ where: { ...base, customerId: null }, include, orderBy }))
    );
  }

  /** The most specific active weight rule: customer + service > customer > service; a DOX/NDOX rule beats ALL. */
  async weightRule(customerId: string, serviceId: string, docType: string) {
    const rules = await this.prisma.weightRule.findMany({
      where: { active: true, customerId: { in: [customerId] }, serviceId: { in: [serviceId] }, docType: { in: ['ALL', docType] } },
    });
    const any = await this.prisma.weightRule.findMany({
      where: { active: true, docType: { in: ['ALL', docType] }, OR: [{ customerId, serviceId: null }, { customerId: null, serviceId }] },
    });
    const score = (x: { customerId: string | null; serviceId: string | null; docType: string }) => (x.customerId ? 4 : 0) + (x.serviceId ? 2 : 0) + (x.docType !== 'ALL' ? 1 : 0);
    return [...rules, ...any].sort((a, b) => score(b) - score(a))[0] ?? null;
  }

  /** Adds rate-modifier charges (Master > Rate modifier) to a computed rate. */
  private async withModifiers<T extends RateResult>(r: T, ctx: RuleContext, side: 'SALES' | 'PURCHASE'): Promise<T> {
    const extra = await this.rules.modifierCharges(ctx, side, r.freight, r.fuelSurcharge);
    if (!extra.length) return r;
    const add = extra.reduce((s, c) => s.add(c.amount), D(0));
    return { ...r, charges: [...r.charges, ...extra], otherCharges: money(r.otherCharges.add(add)), taxableAmount: money(r.taxableAmount.add(add)) };
  }

  async quoteService(input: {
    customerId: string; serviceId: string; destCountry: string; docType: string; actualWeight?: number; boxes: Box[]; at: Date;
    consignerWeight?: number | null; addWeight?: number | null; weightOverride?: WeightOverride | null;
    /** Extra AWB details used by the rule masters (vendor mapping, rate modifier). */
    rule?: Partial<RuleContext>;
  }): Promise<ServiceQuote> {
    const service = await this.prisma.service.findUnique({ where: { id: input.serviceId } });
    if (!service) throw new NotFoundException('Service not found');
    const rule = await this.weightRule(input.customerId, service.id, input.docType);
    const minWeight = rule?.minWeight ? Number(rule.minWeight) : null;
    const add = Math.max(input.addWeight ?? 0, minWeight ?? 0) || null;
    const weights: WeightResult = computeWeights({
      boxes: input.boxes,
      actualWeight: input.actualWeight,
      volumetricDivisor: rule?.volumetricDivisor ?? service.volumetricDivisor,
      rounding: rule?.rounding ?? service.weightRounding,
      multiplier: rule?.multiplier ?? 1,
      volDiscountPercent: rule?.volDiscountPercent ?? 0,
      halfWeight: rule?.halfWeight ?? false,
      lineWise: rule?.lineWise ?? false,
      consignerWeight: input.consignerWeight,
      addWeight: add,
    });
    const o = input.weightOverride;
    if (o) {
      if (o.actualWeight !== undefined) weights.actualWeight = D(o.actualWeight).toDecimalPlaces(3);
      if (o.volumetricWeight !== undefined) weights.volumetricWeight = D(o.volumetricWeight).toDecimalPlaces(3);
      if (o.chargeableWeight !== undefined) {
        weights.chargeableWeight = D(o.chargeableWeight).toDecimalPlaces(3);
        weights.basis = 'MANUAL';
      }
    }
    const result: ServiceQuote = { weightRuleId: rule?.id ?? null, serviceId: service.id, serviceCode: service.code, serviceName: service.name, weights, sale: null, purchase: null };
    if (weights.chargeableWeight.lte(0)) {
      result.error = 'Enter weight or box dimensions';
      return result;
    }
    const boxes = (input.boxes ?? []).flatMap((b) => Array.from({ length: b.count ?? 1 }, () => ({ weight: Number(b.weight), maxSide: Math.max(Number(b.length), Number(b.breadth), Number(b.height)) })));
    const ctx: RuleContext = {
      at: input.at, customerId: input.customerId, serviceId: service.id, vendorId: service.vendorId, destCountry: input.destCountry, docType: input.docType,
      pieces: boxes.length || undefined, actualWeight: weights.actualWeight.toNumber(), chargeableWeight: weights.chargeableWeight.toNumber(), boxes, ...input.rule,
    };
    // Vendor mapping can send this route through another vendor (purchase side).
    const vendorId = (await this.rules.mappedVendor(ctx)) ?? service.vendorId;
    ctx.vendorId = vendorId;
    result.vendorId = vendorId;
    const fsc = await this.vendorFsc(service.vendorId, input.at);
    const q = { serviceId: service.id, destCountry: input.destCountry, docType: input.docType, at: input.at };
    try {
      const sale = await this.findContract('CUSTOMER', { ...q, customerId: input.customerId });
      if (sale) result.sale = await this.withModifiers({ ...computeRate(sale as any, weights, fsc), contractId: sale.id }, ctx, 'SALES');
      else result.error = 'No sale rate contract for this customer, service and destination';
      const purchaseFsc = vendorId === service.vendorId ? fsc : await this.vendorFsc(vendorId, input.at);
      const purchase = await this.findContract('VENDOR', { ...q, vendorId });
      if (purchase) result.purchase = await this.withModifiers({ ...computeRate(purchase as any, weights, purchaseFsc), contractId: purchase.id }, ctx, 'PURCHASE');
    } catch (e) {
      if (e instanceof RateError) result.error = e.message;
      else throw e;
    }
    return result;
  }
}

@Controller('rates')
export class RatesController {
  constructor(
    private readonly rates: RatesService,
    private readonly prisma: PrismaService,
  ) {}

  /** Rate calculator: one service, or every active service when serviceId is omitted. */
  @Post('quote')
  @RequirePermission('contracts:view')
  async quote(@ZodBody(QuoteSchema) b: z.infer<typeof QuoteSchema>, @CurrentUser() u: AuthUser) {
    const at = b.date ?? new Date();
    const serviceIds = b.serviceId
      ? [b.serviceId]
      : (await this.prisma.service.findMany({ where: { active: true }, select: { id: true } })).map((s) => s.id);
    const quotes = await Promise.all(serviceIds.map((serviceId) => this.rates.quoteService({ ...b, serviceId, at })));
    const showPurchase = hasPermission(u.permissions, 'awb.vendor:view');
    return quotes
      .map((q) => (showPurchase ? q : { ...q, purchase: undefined }))
      .sort((a, b) => (a.sale?.taxableAmount.toNumber() ?? Infinity) - (b.sale?.taxableAmount.toNumber() ?? Infinity));
  }

  @Get('contracts')
  @RequirePermission('contracts:view')
  list(@ZodQuery(z.object({ kind: z.enum(['CUSTOMER', 'VENDOR']).optional(), customerId: z.string().optional(), serviceId: z.string().optional() })) q: any) {
    return this.prisma.rateContract.findMany({
      where: q,
      include: { service: true, destZone: true, customer: { select: { code: true, name: true } }, vendor: { select: { code: true, name: true } } },
      orderBy: [{ kind: 'asc' }, { effectiveFrom: 'desc' }],
    });
  }

  @Get('contracts/:id')
  @RequirePermission('contracts:view')
  async get(@Param('id') id: string) {
    const c = await this.prisma.rateContract.findUnique({ where: { id }, include: { slabs: { orderBy: { fromWeight: 'asc' } }, charges: true } });
    if (!c) throw new NotFoundException();
    return c;
  }

  @Post('contracts')
  @RequirePermission('contracts:create')
  async create(@ZodBody(ContractSchema) b: ContractInput, @CurrentUser() u: AuthUser) {
    const { slabs, charges, ...data } = b;
    if (data.kind === 'CUSTOMER') data.vendorId = null;
    const c = await this.prisma.rateContract.create({
      data: { ...data, slabs: { create: slabs }, charges: { create: charges } },
      include: { slabs: true, charges: true },
    });
    await audit(this.prisma, u.id, 'contract', c.id, 'create');
    return c;
  }

  /** Replaces the whole contract including slabs and charges. */
  @Patch('contracts/:id')
  @RequirePermission('contracts:update')
  async update(@Param('id') id: string, @ZodBody(ContractSchema) b: ContractInput, @CurrentUser() u: AuthUser) {
    const { slabs, charges, ...data } = b;
    const c = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.rateContract.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException();
      if (existing.kind !== data.kind) throw new BadRequestException('Contract kind cannot change');
      await tx.rateSlab.deleteMany({ where: { contractId: id } });
      await tx.contractCharge.deleteMany({ where: { contractId: id } });
      return tx.rateContract.update({
        where: { id },
        data: { ...data, slabs: { create: slabs }, charges: { create: charges } },
        include: { slabs: true, charges: true },
      });
    });
    await audit(this.prisma, u.id, 'contract', id, 'update');
    return c;
  }
}

@Module({ providers: [RatesService, RulesService], controllers: [RatesController], exports: [RatesService, RulesService] })
export class RatesModule {}
