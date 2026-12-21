import { BadRequestException, Controller, Delete, Get, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { audit, auditChange, auditDelete, plain } from '../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { ZodBody, ZodQuery, patchOf } from '../common/zod';
import { PageQuery, pageArgs } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { ci } from '../common/db';
import { fieldErrors, fmt, fmtRequired, pincodeIssue } from '../common/validators';

const code = z.string().trim().min(1).max(40).transform((s) => s.toUpperCase());
const opt = z.string().trim().max(500).optional().nullable();
const country = fmtRequired('country');
const email = z.string().trim().email('Email is not valid').optional().nullable().or(z.literal('').transform(() => null));
const ListQuery = PageQuery.extend({ q: z.string().optional(), active: z.enum(['true', 'false']).optional() });
type ListQ = z.infer<typeof ListQuery>;
const CustomerListQuery = ListQuery.extend({ customerType: z.string().optional(), salesmanId: z.string().optional(), parentCustomerId: z.string().optional(), originHubId: z.string().optional(), accountCode: z.string().optional() });

const CompanySchema = z.object({
  code, name: z.string().min(1), gstin: fmt('gstin'), pan: fmt('pan'), address: opt, state: z.string().min(1), stateCode: fmt('stateCode'),
  bankName: opt, bankAccNo: z.string().trim().regex(/^[0-9A-Z]{6,20}$/i, 'Bank account no. must be 6 to 20 letters/digits').optional().nullable().or(z.literal('').transform(() => null)), bankIfsc: fmt('ifsc'), email, phone: fmt('phone'), website: opt,
  city: opt, pincode: fmt('pincodeIN'), cin: fmt('cin'), sacCode: z.string().trim().regex(/^\d{4,8}$/, 'SAC code must be 4 to 8 digits').optional().nullable().or(z.literal('').transform(() => null)), active: z.boolean().optional(),
});
const HubSchema = z.object({
  code, name: z.string().min(1), city: opt, country: country.optional(), active: z.boolean().optional(),
  type: z.enum(['ORIGIN', 'TRANSIT', 'DESTINATION', 'BRANCH', 'FRANCHISE']).optional().nullable(), contractHead: opt, phone: fmt('phone'),
  email, address: opt, state: opt, stateCode: fmt('stateCode'), airportCode: opt, airportName: opt,
  trackingName: opt, isDestination: z.boolean().optional(), companyId: z.string().optional().nullable(),
  cashAwbRange: z.string().regex(/^\d+-\d+$/, 'Use from-to, e.g. 1000-1999').optional().nullable().or(z.literal('').transform(() => null)),
  otherAwbRange: z.string().regex(/^\d+-\d+$/, 'Use from-to, e.g. 1000-1999').optional().nullable().or(z.literal('').transform(() => null)),
});
const SeriesSchema = z.object({
  prefix: z.string().min(1).max(40), suffix: z.string().max(20).optional(), name: opt, code: opt, invoiceHead: opt,
  nextNo: z.number().int().min(1).optional(), width: z.number().int().min(1).max(10).optional(), active: z.boolean().optional(),
});
const CustomerSchema = z.object({
  code, name: z.string().min(1), contactPerson: opt, email, phone: fmt('phone'),
  address: opt, city: opt, state: opt, pincode: opt, country: country.optional(), gstin: fmt('gstin'), pan: fmt('pan'), iec: fmt('iec'),
  adCode: z.string().trim().regex(/^\d{7,14}$/, 'AD code must be 7 to 14 digits').optional().nullable().or(z.literal('').transform(() => null)), lutNo: opt,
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

/** Update a row and keep the old -> new value of every changed field in the audit log. */
async function trackedUpdate<T extends Record<string, unknown>>(prisma: PrismaService, u: AuthUser, entity: string, id: string, find: () => Promise<unknown>, update: () => Promise<T>, b: Record<string, unknown>) {
  const before = await find();
  if (!before) throw new NotFoundException();
  const after = await update();
  const touched = Object.fromEntries(Object.keys(b).filter((k) => k in after).map((k) => [k, after[k]]));
  await auditChange(prisma, u.id, entity, id, before, touched);
  return after;
}
const created = (prisma: PrismaService, u: AuthUser, entity: string, row: { id: string }) => audit(prisma, u.id, entity, row.id, 'create', { created: plain(row) });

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
  async create(@ZodBody(CompanySchema) b: z.infer<typeof CompanySchema>, @CurrentUser() u: AuthUser) {
    const row = await this.prisma.company.create({ data: b });
    await created(this.prisma, u, 'company', row);
    return row;
  }
  @Patch(':id') @RequirePermission('companies:update')
  update(@Param('id') id: string, @ZodBody(patchOf(CompanySchema)) b: Partial<z.infer<typeof CompanySchema>>, @CurrentUser() u: AuthUser) {
    return trackedUpdate(this.prisma, u, 'company', id, () => this.prisma.company.findUnique({ where: { id } }), () => this.prisma.company.update({ where: { id }, data: b }), b);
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
    await auditChange(this.prisma, u.id, 'invoice_series', sid, cur, Object.fromEntries(Object.keys(b).map((k) => [k, (row as Record<string, unknown>)[k]])));
    return row;
  }
}

@Controller('hubs')
export class HubsController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('hubs:view')
  list() { return this.prisma.hub.findMany({ orderBy: { code: 'asc' } }); }
  @Post() @RequirePermission('hubs:create')
  async create(@ZodBody(HubSchema) b: z.infer<typeof HubSchema>, @CurrentUser() u: AuthUser) {
    const row = await this.prisma.hub.create({ data: b });
    await created(this.prisma, u, 'hub', row);
    return row;
  }
  @Patch(':id') @RequirePermission('hubs:update')
  update(@Param('id') id: string, @ZodBody(patchOf(HubSchema)) b: Partial<z.infer<typeof HubSchema>>, @CurrentUser() u: AuthUser) {
    return trackedUpdate(this.prisma, u, 'hub', id, () => this.prisma.hub.findUnique({ where: { id } }), () => this.prisma.hub.update({ where: { id }, data: b }), b);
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
    const pin = pincodeIssue(b.country ?? 'IN', b.pincode);
    if (pin) throw fieldErrors([{ path: 'pincode', message: pin }]);
    const c = await this.prisma.customer.create({ data: b as any });
    await created(this.prisma, u, 'customer', c);
    return c;
  }
  @Patch(':id') @RequirePermission('customers:update')
  async update(@Param('id') id: string, @ZodBody(patchOf(CustomerSchema)) b: any, @CurrentUser() u: AuthUser) {
    if (b.pincode || b.country) {
      const cur = await this.prisma.customer.findUnique({ where: { id }, select: { country: true, pincode: true } });
      const pin = pincodeIssue(b.country ?? cur?.country ?? 'IN', b.pincode ?? cur?.pincode);
      if (pin) throw fieldErrors([{ path: 'pincode', message: pin }]);
    }
    if (b.settings) {
      // KYC from the portal lives in settings.kyc and is changed only by its own routes.
      const cur = await this.prisma.customer.findUnique({ where: { id }, select: { settings: true } });
      const kyc = (cur?.settings as { kyc?: unknown } | null)?.kyc;
      b.settings = { ...b.settings, kyc };
      if (kyc === undefined) delete b.settings.kyc;
    }
    return trackedUpdate(this.prisma, u, 'customer', id, () => this.prisma.customer.findUnique({ where: { id } }), () => this.prisma.customer.update({ where: { id }, data: b }), b);
  }
}

@Controller('vendors')
export class VendorsController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('vendors:view')
  list() { return this.prisma.vendor.findMany({ orderBy: { code: 'asc' }, include: { services: true } }); }
  @Post() @RequirePermission('vendors:create')
  async create(@ZodBody(VendorSchema) b: z.infer<typeof VendorSchema>, @CurrentUser() u: AuthUser) {
    const row = await this.prisma.vendor.create({ data: b });
    await created(this.prisma, u, 'vendor', row);
    return row;
  }
  @Patch(':id') @RequirePermission('vendors:update')
  update(@Param('id') id: string, @ZodBody(patchOf(VendorSchema)) b: Partial<z.infer<typeof VendorSchema>>, @CurrentUser() u: AuthUser) {
    return trackedUpdate(this.prisma, u, 'vendor', id, () => this.prisma.vendor.findUnique({ where: { id } }), () => this.prisma.vendor.update({ where: { id }, data: b }), b);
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
  async create(@ZodBody(ServiceSchema) b: z.infer<typeof ServiceSchema>, @CurrentUser() u: AuthUser) {
    const row = await this.prisma.service.create({ data: b });
    await created(this.prisma, u, 'service', row);
    return row;
  }
  @Patch(':id') @RequirePermission('services:update')
  update(@Param('id') id: string, @ZodBody(patchOf(ServiceSchema)) b: Partial<z.infer<typeof ServiceSchema>>, @CurrentUser() u: AuthUser) {
    return trackedUpdate(this.prisma, u, 'service', id, () => this.prisma.service.findUnique({ where: { id } }), () => this.prisma.service.update({ where: { id }, data: b }), b);
  }
}

@Controller('zones')
export class ZonesController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() @RequirePermission('zones:view')
  list() { return this.prisma.zone.findMany({ orderBy: { code: 'asc' }, include: { countries: true } }); }
  @Post() @RequirePermission('zones:create')
  async create(@ZodBody(ZoneSchema) b: z.infer<typeof ZoneSchema>, @CurrentUser() u: AuthUser) {
    const row = await this.prisma.zone.create({
      data: { code: b.code, name: b.name, countries: { create: b.countries.map((countryCode) => ({ countryCode })) } },
      include: { countries: true },
    });
    await audit(this.prisma, u.id, 'zone', row.id, 'create', { created: { code: row.code, name: row.name, countries: b.countries } });
    return row;
  }
  @Patch(':id') @RequirePermission('zones:update')
  async update(@Param('id') id: string, @ZodBody(patchOf(ZoneSchema)) b: Partial<z.infer<typeof ZoneSchema>>, @CurrentUser() u: AuthUser) {
    const old = await this.prisma.zone.findUnique({ where: { id }, include: { countries: true } });
    if (!old) throw new NotFoundException();
    const shape = (z: { code: string; name: string; countries: { countryCode: string }[] }) => ({ code: z.code, name: z.name, countries: z.countries.map((c) => c.countryCode).sort().join(',') });
    const row = await this.prisma.$transaction(async (tx) => {
      if (b.countries) {
        await tx.zoneCountry.deleteMany({ where: { zoneId: id } });
        await tx.zoneCountry.createMany({ data: b.countries.map((countryCode) => ({ zoneId: id, countryCode })) });
      }
      return tx.zone.update({ where: { id }, data: { code: b.code, name: b.name }, include: { countries: true } });
    });
    await auditChange(this.prisma, u.id, 'zone', id, shape(old), shape(row));
    return row;
  }
  @Delete(':id') @RequirePermission('zones:delete')
  async remove(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const old = await this.prisma.zone.findUnique({ where: { id }, include: { countries: true } });
    if (!old) throw new NotFoundException();
    const row = await this.prisma.zone.delete({ where: { id } });
    await auditDelete(this.prisma, u.id, 'zone', id, { code: old.code, name: old.name, countries: old.countries.map((c) => c.countryCode) });
    return row;
  }
}

@Module({
  controllers: [CompaniesController, HubsController, CustomersController, VendorsController, ServicesController, ZonesController],
})
export class MastersModule {}
