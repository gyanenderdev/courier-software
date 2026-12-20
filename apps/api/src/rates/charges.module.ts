import { BadRequestException, Controller, Get, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { ZodBody, patchOf } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_CHARGES } from './default-charges';
import { RateError } from './rate-engine';
import { applySalesBilling } from './sales-billing';
import { SalesBillingSchema } from '../shipments/shipments.schemas';

const ChargeMasterSchema = z.object({
  code: z.string().trim().min(1).max(20).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1).max(100),
  basis: z.enum(['FIXED', 'PER_KG', 'PERCENT']).default('FIXED'),
  defaultAmount: z.coerce.number().min(0).default(0),
  applyFsc: z.boolean().default(false),
  taxable: z.boolean().default(true),
  active: z.boolean().default(true),
  sortOrder: z.coerce.number().int().default(0),
  sac: z.string().trim().max(10).optional().nullable(),
  applyFscPurchase: z.boolean().default(false),
  isManual: z.boolean().default(false),
  isDefault: z.boolean().default(false),
  customerOptional: z.boolean().default(false),
  vendorOptional: z.boolean().default(false),
  specialService: z.boolean().default(false),
  editableName: z.boolean().default(false),
  hideInInvoice: z.boolean().default(false),
  showOnAwb: z.boolean().default(true),
  showInDutyInvoice: z.boolean().default(false),
  drsAttemptCharge: z.boolean().default(false),
});

const PreviewSchema = z.object({
  base: z.object({
    chargeableWeight: z.coerce.number().min(0),
    freight: z.coerce.number().min(0),
    fscPercent: z.coerce.number().min(0),
    charges: z.array(z.object({ code: z.string(), name: z.string(), amount: z.coerce.number(), applyFsc: z.boolean().optional(), taxable: z.boolean().optional() })).default([]),
  }),
  override: SalesBillingSchema.nullish(),
});

@Controller()
export class ChargesController {
  constructor(private readonly prisma: PrismaService) {}

  /** Charge master; booking staff need it for the Sales Billing tab. */
  @Get('charge-master')
  @RequirePermission('awb:view')
  list() {
    return this.prisma.chargeMaster.findMany({ orderBy: [{ active: 'desc' }, { sortOrder: 'asc' }, { code: 'asc' }] });
  }

  @Post('charge-master')
  @RequirePermission('contracts:create')
  async create(@ZodBody(ChargeMasterSchema) b: z.infer<typeof ChargeMasterSchema>, @CurrentUser() user: AuthUser) {
    if (await this.prisma.chargeMaster.findUnique({ where: { code: b.code } })) throw new BadRequestException(`Charge ${b.code} already exists`);
    const c = await this.prisma.chargeMaster.create({ data: b });
    await audit(this.prisma, user.id, 'chargeMaster', c.id, 'create', b);
    return c;
  }

  @Patch('charge-master/:id')
  @RequirePermission('contracts:update')
  async update(@Param('id') id: string, @ZodBody(patchOf(ChargeMasterSchema)) b: Partial<z.infer<typeof ChargeMasterSchema>>, @CurrentUser() user: AuthUser) {
    const c = await this.prisma.chargeMaster.findUnique({ where: { id } });
    if (!c) throw new NotFoundException();
    if (b.code && b.code !== c.code && (await this.prisma.chargeMaster.findUnique({ where: { code: b.code } }))) throw new BadRequestException(`Charge ${b.code} already exists`);
    const u = await this.prisma.chargeMaster.update({ where: { id }, data: b });
    await audit(this.prisma, user.id, 'chargeMaster', id, 'update', b);
    return u;
  }

  /** Adds the common charges that are not in the master yet. */
  @Post('charge-master/load-defaults')
  @RequirePermission('contracts:create')
  async loadDefaults() {
    const before = await this.prisma.chargeMaster.count();
    for (const [i, c] of DEFAULT_CHARGES.entries()) {
      await this.prisma.chargeMaster.upsert({ where: { code: c.code }, create: { ...c, sortOrder: i }, update: {} });
    }
    return { added: (await this.prisma.chargeMaster.count()) - before };
  }

  /** Sales billing worked out on the server (same code as saving), for the booking form. */
  @Post('rates/sales-billing/preview')
  @RequirePermission('awb:view')
  preview(@ZodBody(PreviewSchema) b: z.infer<typeof PreviewSchema>) {
    try {
      return applySalesBilling(b.base, b.override ?? null, Number(process.env.GST_RATE ?? 18));
    } catch (e) {
      if (e instanceof RateError) throw new BadRequestException(e.message);
      throw e;
    }
  }
}

@Module({ controllers: [ChargesController] })
export class ChargesModule {}
