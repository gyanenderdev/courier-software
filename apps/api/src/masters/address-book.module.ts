import { BadRequestException, Controller, ForbiddenException, Get, Module, NotFoundException, Param, Patch, Post, Put, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { csvObjects } from '../common/csv';
import { ZodBody, ZodQuery, patchOf } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { fmtRequired, pincodeIssue } from '../common/validators';
import { AddressFields, addressRefine } from '../shipments/shipments.schemas';
import { customerExposure } from '../accounts/accounts.module';
import { billingSettings } from '../billing/billing';
import { checkKyc, KYC_TYPES } from '../shipments/validation';
import { MAX_UPLOAD_BYTES, StorageService } from '../storage/storage.service';
import { ci } from '../common/db';

const EntrySchema = AddressFields.extend({
  kind: z.enum(['SHIPPER', 'CONSIGNEE']),
  code: z.string().trim().min(1).max(20).transform((s) => s.toUpperCase()),
  kycType: z.enum(KYC_TYPES).nullish(),
  kycNumber: z.string().trim().max(40).nullish(),
}).superRefine(addressRefine);
type Entry = z.infer<typeof EntrySchema>;
const SearchQuery = z.object({ kind: z.enum(['SHIPPER', 'CONSIGNEE']).optional(), q: z.string().trim().max(60).optional() });

const PincodeSchema = z.object({
  country: z.preprocess((v) => (v === undefined || v === '' ? 'IN' : v), fmtRequired('country')),
  pincode: z.string().trim().min(3).max(12).transform((s) => s.toUpperCase()),
  city: z.string().trim().min(1).max(80),
  state: z.string().trim().max(80).nullish(),
  hubCode: z.string().trim().max(20).nullish(),
  oda: z.boolean().default(false),
  serviceable: z.boolean().default(true),
  code: z.string().trim().max(20).nullish(),
  district: z.string().trim().max(80).nullish(),
  brandingPickup: z.boolean().default(false),
  brandingDelivery: z.boolean().default(false),
  zoneCodes: z.string().trim().max(200).nullish(),
  active: z.boolean().default(true),
}).superRefine((p, ctx) => {
  const issue = pincodeIssue(p.country, p.pincode);
  if (issue) ctx.addIssue({ code: 'custom', path: ['pincode'], message: issue });
});
const yes = (v?: string) => /^(1|y|yes|true)$/i.test((v ?? '').trim());

function kyc(b: { kycType?: string | null; kycNumber?: string | null }) {
  if (!b.kycType && !b.kycNumber) return { kycType: null, kycNumber: null };
  if (!b.kycType || !b.kycNumber) throw new BadRequestException('Give both KYC type and number');
  const r = checkKyc(b.kycType, b.kycNumber);
  if (!r.ok) throw new BadRequestException(r.error);
  return { kycType: b.kycType, kycNumber: r.value };
}

/** Saved shippers / consignees per customer (with KYC), and the pincode master. */
@Controller()
export class AddressBookController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  private own(u: AuthUser, customerId: string) {
    if (u.customerId && u.customerId !== customerId) throw new ForbiddenException();
  }

  /** Autosuggest for the booking form: matches code, name, company, phone or city; most used first. */
  @Get('customers/:id/address-book')
  @RequirePermission('awb:view')
  list(@Param('id') id: string, @ZodQuery(SearchQuery) q: z.infer<typeof SearchQuery>, @CurrentUser() u: AuthUser) {
    this.own(u, id);
    const t = q.q;
    return this.prisma.addressBook.findMany({
      where: {
        customerId: id, kind: q.kind, active: true,
        OR: t ? ['code', 'name', 'company', 'phone', 'city'].map((f) => ({ [f]: { contains: t, ...ci() } })) : undefined,
      },
      orderBy: [{ useCount: 'desc' }, { name: 'asc' }],
      take: t ? 20 : 200,
    });
  }

  @Post('customers/:id/address-book')
  @RequirePermission('awb:create')
  async create(@Param('id') id: string, @ZodBody(EntrySchema) b: Entry, @CurrentUser() u: AuthUser) {
    this.own(u, id);
    if (await this.prisma.addressBook.findUnique({ where: { customerId_kind_code: { customerId: id, kind: b.kind, code: b.code } } })) {
      throw new BadRequestException(`Code ${b.code} is already used`);
    }
    const r = await this.prisma.addressBook.create({ data: { ...b, email: b.email || null, customerId: id, ...kyc(b) } });
    await audit(this.prisma, u.id, 'addressBook', r.id, 'create');
    return r;
  }

  private async entry(id: string, u: AuthUser) {
    const e = await this.prisma.addressBook.findUnique({ where: { id } });
    if (!e) throw new NotFoundException();
    this.own(u, e.customerId);
    return e;
  }

  @Patch('address-book/:id')
  @RequirePermission('awb:update')
  async update(@Param('id') id: string, @ZodBody(patchOf(EntrySchema).extend({ active: z.boolean().optional() })) b: Partial<Entry> & { active?: boolean }, @CurrentUser() u: AuthUser) {
    const e = await this.entry(id, u);
    const k = b.kycType !== undefined || b.kycNumber !== undefined ? kyc({ kycType: b.kycType ?? e.kycType, kycNumber: b.kycNumber ?? e.kycNumber }) : {};
    const r = await this.prisma.addressBook.update({ where: { id }, data: { ...b, ...(b.email !== undefined ? { email: b.email || null } : {}), ...k } });
    await audit(this.prisma, u.id, 'addressBook', id, 'update', b);
    return r;
  }

  /** KYC document: PDF or JPEG only, up to 5 MB. */
  @Post('address-book/:id/kyc-file')
  @RequirePermission('awb:update')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async kycFile(@Param('id') id: string, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() u: AuthUser) {
    await this.entry(id, u);
    if (!file) throw new BadRequestException('Attach a file');
    const name = await this.storage.save('kyc', file.buffer, ['pdf', 'jpg']);
    await audit(this.prisma, u.id, 'addressBook', id, 'kyc_file');
    return this.prisma.addressBook.update({ where: { id }, data: { kycFile: name } });
  }

  @Get('address-book/:id/kyc-file')
  @RequirePermission('awb:view')
  async kycDownload(@Param('id') id: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const e = await this.entry(id, u);
    if (!e.kycFile) throw new NotFoundException('No KYC file');
    const f = await this.storage.read(e.kycFile);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
  }

  /** Info box on the booking form when a customer is picked (ITD shows the same). */
  @Get('customers/:id/booking-info')
  @RequirePermission('awb:create')
  async bookingInfo(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    this.own(u, id);
    const c = await this.prisma.customer.findUnique({
      where: { id },
      select: {
        id: true, code: true, name: true, gstin: true, pan: true, iec: true, adCode: true, lutNo: true, lutValidTill: true, creditLimit: true, walletEnabled: true, walletBalance: true, settings: true,
        billingCompany: { select: { id: true, code: true, name: true } },
      },
    });
    if (!c) throw new NotFoundException();
    const now = new Date();
    const [contracts, rules, exposure] = await Promise.all([
      this.prisma.rateContract.findMany({
        where: { kind: 'CUSTOMER', customerId: id, active: true, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
        select: { id: true, name: true, service: { select: { code: true } }, destZone: { select: { name: true } }, fscPercent: true, effectiveTo: true },
        take: 50,
      }),
      this.prisma.weightRule.findMany({ where: { customerId: id, active: true }, select: { id: true, service: { select: { code: true } }, volumetricDivisor: true, halfWeight: true, minWeight: true } }),
      customerExposure(this.prisma, id),
    ]);
    const lutExpired = !!c.lutValidTill && c.lutValidTill < now;
    const { settings, ...rest } = c;
    return { ...rest, limitAction: billingSettings(settings).limitAction, lutExpired, contracts, weightRules: rules, outstanding: exposure.balance, unbilled: exposure.unbilled, exposure: exposure.exposure };
  }

  // ---------- pincode master ----------

  /** Booking form autofill: city, state, hub and ODA flag of a pincode. */
  @Get('pincodes/:country/:pincode')
  @RequirePermission('awb:view')
  async lookup(@Param('country') country: string, @Param('pincode') pincode: string) {
    const p = await this.prisma.pincode.findUnique({ where: { country_pincode: { country: country.toUpperCase(), pincode: pincode.trim().toUpperCase() } } });
    return p ?? { found: false };
  }

  @Get('pincodes')
  @RequirePermission('hubs:view')
  search(@ZodQuery(z.object({ q: z.string().trim().max(40).optional(), oda: z.enum(['true', 'false']).optional() })) q: { q?: string; oda?: string }) {
    return this.prisma.pincode.findMany({
      where: {
        oda: q.oda ? q.oda === 'true' : undefined,
        OR: q.q ? [{ pincode: { startsWith: q.q.toUpperCase() } }, { city: { contains: q.q, ...ci() } }] : undefined,
      },
      orderBy: [{ country: 'asc' }, { pincode: 'asc' }],
      take: 200,
    });
  }

  @Put('pincodes')
  @RequirePermission('hubs:update')
  async upsert(@ZodBody(PincodeSchema) b: z.infer<typeof PincodeSchema>, @CurrentUser() u: AuthUser) {
    const { country, pincode, ...rest } = b;
    const r = await this.prisma.pincode.upsert({ where: { country_pincode: { country, pincode } }, create: b, update: rest });
    await audit(this.prisma, u.id, 'pincode', r.id, 'upsert', b);
    return r;
  }

  /** CSV: pincode, city, state, hub, oda (yes/no), serviceable (yes/no), country (default IN), code, district, branding pickup / delivery (yes/no), zones. */
  @Post('pincodes/import')
  @RequirePermission('hubs:update')
  async import(@ZodBody(z.object({ csv: z.string().min(1).max(10_000_000) })) b: { csv: string }, @CurrentUser() u: AuthUser) {
    const rows = csvObjects(b.csv);
    const errors: { row: number; error: string }[] = [];
    let saved = 0;
    for (const [i, r] of rows.entries()) {
      const parsed = PincodeSchema.safeParse({
        country: r.country || 'IN', pincode: r.pincode ?? r.pin ?? '', city: r.city ?? '', state: r.state || null, hubCode: r.hub || r.hubcode || null,
        oda: yes(r.oda), serviceable: r.serviceable === undefined || r.serviceable === '' ? true : yes(r.serviceable),
        code: r.code || null, district: r.district || null, brandingPickup: yes(r.brandingpickup ?? r.branding_pickup), brandingDelivery: yes(r.brandingdelivery ?? r.branding_delivery),
        zoneCodes: r.zones || r.zone || null,
      });
      if (!parsed.success) {
        errors.push({ row: i + 2, error: parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
        continue;
      }
      const { country, pincode, ...rest } = parsed.data;
      await this.prisma.pincode.upsert({ where: { country_pincode: { country, pincode } }, create: parsed.data, update: rest });
      saved++;
    }
    await audit(this.prisma, u.id, 'pincode', 'bulk', 'import', { rows: rows.length, saved });
    return { rows: rows.length, saved, errors: errors.slice(0, 200) };
  }
}

@Module({ controllers: [AddressBookController] })
export class AddressBookModule {}
