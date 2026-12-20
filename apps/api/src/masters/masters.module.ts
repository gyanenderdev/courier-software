import { BadRequestException, Controller, Delete, Get, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { audit } from '../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { ZodBody, ZodQuery, patchOf } from '../common/zod';
import { PageQuery, pageArgs } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { ci } from '../common/db';

const code = z.string().trim().min(1).max(40).transform((s) => s.toUpperCase());
const opt = z.string().trim().max(500).optional().nullable();
const country = z.string().trim().length(2).transform((s) => s.toUpperCase());
const ListQuery = PageQuery.extend({ q: z.string().optional(), active: z.enum(['true', 'false']).optional() });
type ListQ = z.infer<typeof ListQuery>;
const CustomerListQuery = ListQuery.extend({ customerType: z.string().optional(), salesmanId: z.string().optional(), parentCustomerId: z.string().optional(), originHubId: z.string().optional(), accountCode: z.string().optional() });

const CompanySchema = z.object({
  code, name: z.string().min(1), gstin: opt, pan: opt, address: opt, state: z.string().min(1), stateCode: opt,
  bankName: opt, bankAccNo: opt, bankIfsc: opt, email: z.string().email().optional().nullable(), phone: opt, website: opt,
  city: opt, pincode: opt, cin: opt, sacCode: opt, active: z.boolean().optional(),
});
const HubSchema = z.object({
  code, name: z.string().min(1), city: opt, country: country.optional(), active: z.boolean().optional(),
  type: z.enum(['ORIGIN', 'TRANSIT', 'DESTINATION', 'BRANCH', 'FRANCHISE']).optional().nullable(), contractHead: opt, phone: opt,
  email: z.string().email().optional().nullable(), address: opt, state: opt, stateCode: opt, airportCode: opt, airportName: opt,
  trackingName: opt, isDestination: z.boolean().optional(), companyId: z.string().optional().nullable(),
  cashAwbRange: z.string().regex(/^\d+-\d+$/, 'Use from-to, e.g. 1000-1999').optional().nullable().or(z.literal('').transform(() => null)),
  otherAwbRange: z.string().regex(/^\d+-\d+$/, 'Use from-to, e.g. 1000-1999').optional().nullable().or(z.literal('').transform(() => null)),
});
const SeriesSchema = z.object({
  prefix: z.string().min(1).max(40), suffix: z.string().max(20).optional(), name: opt, code: opt, invoiceHead: opt,
  nextNo: z.number().int().min(1).optional(), width: z.number().int().min(1).max(10).optional(), active: z.boolean().optional(),
});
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
  update(@Param('id') id: string, @ZodBody(patchOf(CompanySchema)) b: Partial<z.infer<typeof CompanySchema>>) {
    return this.prisma.company.update({ where: { id }, data: b });
  }
  @Post(':id/invoice-series') @RequirePermission('companies:update')
  async addSeries(@Param('id') companyId: string, @ZodBody(SeriesSchema) b: z.infer<typeof SeriesSchema>, @CurrentUser() u: AuthUser) {
    const row = await this.prisma.invoiceSeries.create({ data: { companyId, nextNo: 1, width: 5, ...b } });
    await audit(this.prisma, u.id, 'invoice_series', row.id, 'create', b);
    return row;
  }
  /** Change a range. The next number can only move forward, so no invoice number is used twice. */
  @Patch(':id/invoice-series/:sid') @RequirePermission('companies:update')
  async updateSeries(@Param('id') companyId: string, @Param('sid') sid: string, @ZodBody(patchOf(SeriesSchema)) b: Partial<z.infer<typeof SeriesSchema>>, @CurrentUser() u: AuthUser) {
    const cur = await this.prisma.invoiceSeries.findFirst({ where: { id: sid, companyId } });
    if (!cur) throw new NotFoundException('Invoice range not found');
    if (b.nextNo !== undefined && b.nextNo < cur.nextNo) throw new BadRequestException(`Next number cannot go back below ${cur.nextNo}`);
    const used = cur.nextNo > 1 || (await this.prisma.invoice.count({ where: { companyId, invoiceNo: { startsWith: cur.prefix } } })) > 0;
    if (used && (b.prefix !== undefined && b.prefix !== cur.prefix || b.suffix !== undefined && b.suffix !== cur.suffix || b.width !== undefined && b.width !== cur.width)) {
      throw new BadRequestException('Prefix, suffix and width cannot change after invoices are made from this range. Add a new range instead.');
    }
    const row = await this.prisma.invoiceSeries.update({ where: { id: sid }, data: b });
    await audit(this.prisma, u.id, 'invoice_series', sid, 'update', { before: cur, after: b });
    return row;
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
  update(@Param('id') id: string, @ZodBody(patchOf(HubSchema)) b: Partial<z.infer<typeof HubSchema>>) {
    return this.prisma.hub.update({ where: { id }, data: b });
  }
}

@Controller('customers')
export class CustomersController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('customers:view')
  list(@ZodQuery(CustomerListQuery) q: z.infer<typeof CustomerListQuery>) {
    const where = {
      ...textFilter(q.q, ['code', 'name', 'gstin', 'email', 'accountCode', 'phone']), ...activeFilter(q.active),
      customerType: q.customerType || undefined, salesmanId: q.salesmanId || undefined, parentCustomerId: q.parentCustomerId || undefined, originHubId: q.originHubId || undefined,
      accountCode: q.accountCode || undefined,
    } as any;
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
  async update(@Param('id') id: string, @ZodBody(patchOf(CustomerSchema)) b: any, @CurrentUser() u: AuthUser) {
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
  update(@Param('id') id: string, @ZodBody(patchOf(VendorSchema)) b: Partial<z.infer<typeof VendorSchema>>) {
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
  update(@Param('id') id: string, @ZodBody(patchOf(ServiceSchema)) b: Partial<z.infer<typeof ServiceSchema>>) {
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
  async update(@Param('id') id: string, @ZodBody(patchOf(ZoneSchema)) b: Partial<z.infer<typeof ZoneSchema>>) {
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
