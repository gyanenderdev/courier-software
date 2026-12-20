import { BadRequestException, Controller, Get, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';

const RuleSchema = z
  .object({
    customerId: z.string().nullish(),
    serviceId: z.string().nullish(),
    docType: z.enum(['ALL', 'DOX', 'NDOX']).default('ALL'),
    volumetricDivisor: z.coerce.number().int().min(0).max(100_000).nullish(),
    rounding: z.coerce.number().min(0).max(10).nullish(),
    multiplier: z.coerce.number().min(0.01).max(10).default(1),
    volDiscountPercent: z.coerce.number().min(0).max(100).default(0),
    halfWeight: z.boolean().default(false),
    lineWise: z.boolean().default(false),
    minWeight: z.coerce.number().min(0).max(100_000).nullish(),
    active: z.boolean().default(true),
    note: z.string().trim().max(200).nullish(),
  })
  .refine((r) => r.customerId || r.serviceId, { message: 'Pick a customer, a service or both', path: ['customerId'] });
type Rule = z.infer<typeof RuleSchema>;

/** Weight rules (CFT contracts) per customer and/or service. */
@Controller('weight-rules')
export class WeightRulesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermission('contracts:view')
  list(@ZodQuery(z.object({ customerId: z.string().optional(), serviceId: z.string().optional() })) q: { customerId?: string; serviceId?: string }) {
    return this.prisma.weightRule.findMany({
      where: q,
      include: { customer: { select: { code: true, name: true } }, service: { select: { code: true, name: true, volumetricDivisor: true, weightRounding: true } } },
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
    });
  }

  private async clash(b: Rule, exceptId?: string) {
    if (!b.active) return;
    const same = await this.prisma.weightRule.findFirst({ where: { active: true, customerId: b.customerId ?? null, serviceId: b.serviceId ?? null, docType: b.docType, id: exceptId ? { not: exceptId } : undefined } });
    if (same) throw new BadRequestException('An active rule already exists for this customer, service and document type. Edit that one or switch it off.');
  }

  @Post()
  @RequirePermission('contracts:create')
  async create(@ZodBody(RuleSchema) b: Rule, @CurrentUser() u: AuthUser) {
    await this.clash(b);
    const r = await this.prisma.weightRule.create({ data: { ...b, customerId: b.customerId ?? null, serviceId: b.serviceId ?? null } });
    await audit(this.prisma, u.id, 'weightRule', r.id, 'create', b);
    return r;
  }

  @Patch(':id')
  @RequirePermission('contracts:update')
  async update(@Param('id') id: string, @ZodBody(RuleSchema) b: Rule, @CurrentUser() u: AuthUser) {
    if (!(await this.prisma.weightRule.findUnique({ where: { id } }))) throw new NotFoundException();
    await this.clash(b, id);
    const r = await this.prisma.weightRule.update({ where: { id }, data: { ...b, customerId: b.customerId ?? null, serviceId: b.serviceId ?? null } });
    await audit(this.prisma, u.id, 'weightRule', id, 'update', b);
    return r;
  }
}

@Module({ controllers: [WeightRulesController] })
export class WeightRulesModule {}
