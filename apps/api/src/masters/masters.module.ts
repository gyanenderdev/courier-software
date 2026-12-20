import { Controller, Delete, Get, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { audit } from '../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { ZodBody, ZodQuery } from '../common/zod';
import { PageQuery, pageArgs } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { ci } from '../common/db';

const code = z.string().trim().min(1).max(40).transform((s) => s.toUpperCase());
const opt = z.string().trim().max(500).optional().nullable();
const country = z.string().trim().length(2).transform((s) => s.toUpperCase());
const ListQuery = PageQuery.extend({ q: z.string().optional(), active: z.enum(['true', 'false']).optional() });
type ListQ = z.infer<typeof ListQuery>;

const CompanySchema = z.object({
  code, name: z.string().min(1), gstin: opt, pan: opt, address: opt, state: z.string().min(1), stateCode: opt,
  bankName: opt, bankAccNo: opt, bankIfsc: opt, active: z.boolean().optional(),
});
const HubSchema = z.object({ code, name: z.string().min(1), city: opt, country: country.optional(), active: z.boolean().optional() });
const CustomerSchema = z.object({
  code, name: z.string().min(1), contactPerson: opt, email: z.string().email().optional().nullable(), phone: opt,
  address: opt, city: opt, state: opt, pincode: opt, country: country.optional(), gstin: opt, pan: opt, iec: opt, adCode: opt, lutNo: opt,
  lutValidTill: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => (v ? new Date(`${v}T00:00:00Z`) : v)),
  creditLimit: z.coerce.number().min(0).optional(), settings: z.record(z.string(), z.unknown()).optional(),
  billingCompanyId: z.string().optional().nullable(), active: z.boolean().optional(),
});
const VendorSchema = z.object({ code, name: z.string().min(1), carrierCode: z.string().min(1).optional(), active: z.boolean().optional() });
const ServiceSchema = z.object({
  code, name: z.string().min(1), vendorId: z.string(), carrierServiceCode: opt,
  credentialProfile: z.string().regex(/^[A-Za-z0-9_]+$/).optional().nullable(),
  mode: z.enum(['AIR', 'SURFACE', 'OCEAN']).optional(), volumetricDivisor: z.coerce.number().int().positive().optional(),
  weightRounding: z.coerce.number().min(0).optional(), minWeightPerPiece: z.coerce.number().optional().nullable(),
  maxWeightPerPiece: z.coerce.number().optional().nullable(), maxPieces: z.coerce.number().int().optional().nullable(),
  autoBook: z.boolean().optional(), active: z.boolean().optional(),
});
const ZoneSchema = z.object({ code, name: z.string().min(1), countries: z.array(country).default([]) });
const FuelSchema = z.object({ vendorId: z.string(), percent: z.coerce.number().min(0).max(100), effectiveFrom: z.coerce.date() });

function textFilter(q: string | undefined, fields: string[]) {
  if (!q) return {};
  return { OR: fields.map((f) => ({ [f]: { contains: q, ...ci() } })) };
}
function activeFilter(a?: string) {
  return a === undefined ? {} : { active: a === 'true' };
}
async function paged<T>(q: ListQ, count: () => Promise<number>, rows: () => Promise<T[]>) {
  const [total, items] = await Promise.all([count(), rows()]);
  return { total, page: q.page, pageSize: q.pageSize, items };
}

@Controller('companies')
export class CompaniesController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('companies:view')
  list() { return this.prisma.company.findMany({ orderBy: { code: 'asc' }, include: { series: true } }); }
  @Post() @RequirePermission('companies:create')
  create(@ZodBody(CompanySchema) b: z.infer<typeof CompanySchema>) { return this.prisma.company.create({ data: b }); }
  @Patch(':id') @RequirePermission('companies:update')
  update(@Param('id') id: string, @ZodBody(CompanySchema.partial()) b: Partial<z.infer<typeof CompanySchema>>) {
    return this.prisma.company.update({ where: { id }, data: b });
  }
  @Post(':id/invoice-series') @RequirePermission('companies:update')
  addSeries(@Param('id') companyId: string, @ZodBody(z.object({ prefix: z.string().min(1), nextNo: z.number().int().min(1).default(1), width: z.number().int().min(1).max(10).default(5) })) b: { prefix: string; nextNo: number; width: number }) {
    return this.prisma.invoiceSeries.create({ data: { companyId, ...b } });
  }
}

@Controller('hubs')
export class HubsController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('hubs:view')
  list() { return this.prisma.hub.findMany({ orderBy: { code: 'asc' } }); }
  @Post() @RequirePermission('hubs:create')
  create(@ZodBody(HubSchema) b: z.infer<typeof HubSchema>) { return this.prisma.hub.create({ data: b }); }
  @Patch(':id') @RequirePermission('hubs:update')
  update(@Param('id') id: string, @ZodBody(HubSchema.partial()) b: Partial<z.infer<typeof HubSchema>>) {
    return this.prisma.hub.update({ where: { id }, data: b });
  }
}

@Controller('customers')
export class CustomersController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('customers:view')
  list(@ZodQuery(ListQuery) q: ListQ) {
    const where = { ...textFilter(q.q, ['code', 'name', 'gstin', 'email']), ...activeFilter(q.active) } as any;
    return paged(q, () => this.prisma.customer.count({ where }), () =>
      this.prisma.customer.findMany({ where, orderBy: { name: 'asc' }, ...pageArgs(q) }));
  }
  @Get(':id') @RequirePermission('customers:view')
  async get(@Param('id') id: string) {
    const c = await this.prisma.customer.findUnique({ where: { id }, include: { billingCompany: true } });
    if (!c) throw new NotFoundException();
    return c;
  }
  @Post() @RequirePermission('customers:create')
  async create(@ZodBody(CustomerSchema) b: z.infer<typeof CustomerSchema>, @CurrentUser() u: AuthUser) {
    const c = await this.prisma.customer.create({ data: b as any });
    await audit(this.prisma, u.id, 'customer', c.id, 'create');
    return c;
  }
  @Patch(':id') @RequirePermission('customers:update')
  async update(@Param('id') id: string, @ZodBody(CustomerSchema.partial()) b: any, @CurrentUser() u: AuthUser) {
    const c = await this.prisma.customer.update({ where: { id }, data: b });
    await audit(this.prisma, u.id, 'customer', id, 'update', b);
    return c;
  }
}

@Controller('vendors')
export class VendorsController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('vendors:view')
  list() { return this.prisma.vendor.findMany({ orderBy: { code: 'asc' }, include: { services: true } }); }
  @Post() @RequirePermission('vendors:create')
  create(@ZodBody(VendorSchema) b: z.infer<typeof VendorSchema>) { return this.prisma.vendor.create({ data: b }); }
  @Patch(':id') @RequirePermission('vendors:update')
  update(@Param('id') id: string, @ZodBody(VendorSchema.partial()) b: Partial<z.infer<typeof VendorSchema>>) {
    return this.prisma.vendor.update({ where: { id }, data: b });
  }
  @Get(':id/fuel') @RequirePermission('vendors:view')
  fuel(@Param('id') vendorId: string) {
    return this.prisma.fuelSurcharge.findMany({ where: { vendorId }, orderBy: { effectiveFrom: 'desc' } });
  }
  @Post('fuel') @RequirePermission('vendors:update')
  addFuel(@ZodBody(FuelSchema) b: z.infer<typeof FuelSchema>) { return this.prisma.fuelSurcharge.create({ data: b }); }
}

@Controller('services')
export class ServicesController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('services:view')
  list() { return this.prisma.service.findMany({ orderBy: { code: 'asc' }, include: { vendor: true } }); }
  @Post() @RequirePermission('services:create')
  create(@ZodBody(ServiceSchema) b: z.infer<typeof ServiceSchema>) { return this.prisma.service.create({ data: b }); }
  @Patch(':id') @RequirePermission('services:update')
  update(@Param('id') id: string, @ZodBody(ServiceSchema.partial()) b: Partial<z.infer<typeof ServiceSchema>>) {
    return this.prisma.service.update({ where: { id }, data: b });
  }
}

@Controller('zones')
export class ZonesController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('zones:view')
  list() { return this.prisma.zone.findMany({ orderBy: { code: 'asc' }, include: { countries: true } }); }
  @Post() @RequirePermission('zones:create')
  create(@ZodBody(ZoneSchema) b: z.infer<typeof ZoneSchema>) {
    return this.prisma.zone.create({
      data: { code: b.code, name: b.name, countries: { create: b.countries.map((countryCode) => ({ countryCode })) } },
      include: { countries: true },
    });
  }
  @Patch(':id') @RequirePermission('zones:update')
  async update(@Param('id') id: string, @ZodBody(ZoneSchema.partial()) b: Partial<z.infer<typeof ZoneSchema>>) {
    return this.prisma.$transaction(async (tx) => {
      if (b.countries) {
        await tx.zoneCountry.deleteMany({ where: { zoneId: id } });
        await tx.zoneCountry.createMany({ data: b.countries.map((countryCode) => ({ zoneId: id, countryCode })) });
      }
      return tx.zone.update({ where: { id }, data: { code: b.code, name: b.name }, include: { countries: true } });
    });
  }
  @Delete(':id') @RequirePermission('zones:delete')
  remove(@Param('id') id: string) { return this.prisma.zone.delete({ where: { id } }); }
}

@Module({
  controllers: [CompaniesController, HubsController, CustomersController, VendorsController, ServicesController, ZonesController],
})
export class MastersModule {}
