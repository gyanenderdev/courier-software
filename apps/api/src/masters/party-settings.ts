/**
 * The big ITD forms (Customer ~295 fields, Service ~189, Vendor ~156). Fields that lists filter on
 * are columns; the rest live in the `settings` JSON, one validated section per tab of the form.
 * Booking rules here are enforced when an AWB is booked (see checkBookingRules).
 */
import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, Put } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { ZodBody } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';

const s = (n = 200) => z.string().trim().max(n).optional().nullable().or(z.literal('').transform(() => null));
const email = z.string().trim().email().optional().nullable().or(z.literal('').transform(() => null));
const emails = z.string().trim().max(500).optional().nullable()
  .refine((v) => !v || v.split(/[,;\s]+/).filter(Boolean).every((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)), 'Use valid emails separated by commas')
  .or(z.literal('').transform(() => null));
const n = (max = 100_000_000) => z.coerce.number().min(0).max(max).optional().nullable();
const pct = z.coerce.number().min(0).max(100).optional().nullable();
const id = z.string().optional().nullable().or(z.literal('').transform(() => null));
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').optional().nullable().or(z.literal('').transform(() => null));

// ---------------------------------------------------------------- customer

/** Customer columns from the ITD form (top of the form, used by list filters). */
export const CustomerMainSchema = z.object({
  accountCode: s(40), customerType: s(60), customerCategory: s(60), parentCustomerId: id, originHubId: id, salesmanId: id,
  currency: z.string().trim().length(3).transform((v) => v.toUpperCase()).optional(),
});

export const CUSTOMER_SECTIONS = {
  profile: z.object({
    phone2: s(20), dialCode: s(6), billingEmail: emails, operationEmail: emails, misEmail: emails, misCc: emails, inventoryEmail: emails, inventoryCc: emails,
    billToAddress: s(500), shipToAddress: s(500), differentShipTo: z.boolean().optional(), placeOfSupply: s(60),
    salesman2Id: id, salesman3Id: id, csPersonId: id, billingPersonId: id, invoiceHead: s(120), mailerHead: s(120), paymentType: s(30),
    eoriNumber: s(30), poNumber: s(40), iecBranchCode: s(10), bankAccountNo: s(30), bankIfsc: s(15), tdsPercent: pct, depositAmount: n(), instructions: s(1000),
  }),
  booking: z.object({
    /** Only these services can be booked for the customer (empty = all). */
    allowedServiceIds: z.array(z.string()).max(200).default([]),
    defaultServiceId: id,
    defaultProductCode: s(60),
    requireReferenceNo: z.boolean().default(false),
    requireContents: z.boolean().default(false),
    blockDox: z.boolean().default(false),
    /** Declared value above this is refused (0 / empty = no limit). */
    maxDeclaredValue: n(),
    /** Default payment mode on new bookings. */
    defaultPaymentMode: z.enum(['CREDIT', 'CASH', 'TOPAY', 'WALLET']).optional().nullable(),
  }),
  portal: z.object({
    showForwardingNo: z.boolean().default(false),
    pickupHubId: id,
    allowBooking: z.boolean().default(true),
    allowPickupRequest: z.boolean().default(true),
    allowSpotRate: z.boolean().default(true),
    showRates: z.boolean().default(true),
    showInvoices: z.boolean().default(true),
  }),
} as const;
export type CustomerSection = keyof typeof CUSTOMER_SECTIONS;

export function customerSection<K extends CustomerSection>(settings: unknown, k: K): z.infer<(typeof CUSTOMER_SECTIONS)[K]> {
  const raw = (settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[k] : undefined) ?? {};
  // Older keys lived at the top of settings (portal: showForwardingNo, pickupHubId; billingEmail).
  const legacy = k === 'portal' || k === 'profile' ? (settings as Record<string, unknown>) ?? {} : {};
  const merged = k === 'portal' ? { showForwardingNo: legacy.showForwardingNo, pickupHubId: legacy.pickupHubId, ...(raw as object) } : k === 'profile' ? { billingEmail: legacy.billingEmail, ...(raw as object) } : raw;
  const r = CUSTOMER_SECTIONS[k].safeParse(merged);
  return (r.success ? r.data : CUSTOMER_SECTIONS[k].parse({})) as any;
}

// ---------------------------------------------------------------- service

export const ServiceSettingsSchema = z.object({
  serviceType: s(60),
  hubId: id,
  minActualWtPerAwb: n(100_000), maxActualWtPerAwb: n(100_000),
  minChargeableWtPerAwb: n(100_000), maxChargeableWtPerAwb: n(100_000),
  minPiecesPerAwb: z.coerce.number().int().min(0).max(9999).optional().nullable(),
  maxPiecesPerAwb: z.coerce.number().int().min(0).max(9999).optional().nullable(),
  minVolWtPerAwb: n(100_000), maxVolWtPerAwb: n(100_000),
  minActualWtPerPcs: n(100_000), maxActualWtPerPcs: n(100_000), minVolWtPerPcs: n(100_000), maxVolWtPerPcs: n(100_000),
  /** Longest side allowed for one box / line item (cm). */
  maxDimPerLine: n(10_000),
  /** ITD "Do not check weight / dims / value / pcs": skips the limits above. */
  skipLimitChecks: z.boolean().default(false),
  maxShipmentValue: n(),
  checkMaxShipmentValue: z.boolean().default(false),
  /** Words not allowed in the contents / description (e.g. "battery, liquid"). */
  blockDescription: s(500),
  cutoffTime: hhmm,
  trackingUrl: z.string().trim().url().optional().nullable().or(z.literal('').transform(() => null)),
  trackingWebsite: s(120),
  labelSize: z.enum(['A4', '4x6', '4x4', 'A5']).optional().nullable(),
  currency: z.string().trim().length(3).optional().nullable().or(z.literal('').transform(() => null)),
  gstApplicable: z.boolean().default(true),
  gstNo: s(20),
  csPersonId: id, billingPersonId: id,
  returnAddress: s(500),
  hideForwardingNoOnWebsite: z.boolean().default(false),
  sendForwardingNo2: z.boolean().default(false),
  isHouseNoMandatory: z.boolean().default(false),
  // Carrier / label details
  serviceCode: s(40), receiverServiceCode: s(40), licenseLocation: s(60), invoiceHead: s(120), authLetterHead: s(120),
  apiProfile: s(40), pickupApiProfile: s(40), accountNumbers: s(200),
  bluedartProductCode: s(10), bluedartSubProductCode: s(10), packType: s(30), logoUrl: s(300),
  supportedVendorIds: z.array(z.string()).max(50).default([]),
  // Weight and zone switches
  chargeableWtPerLineSales: z.boolean().default(false), chargeableWtPerLinePurchase: z.boolean().default(false), roundOffPerLine: z.boolean().default(false),
  parcelWiseDiscountedChgWt: z.boolean().default(false), skipManifestEventForDrs: z.boolean().default(false),
  zonesFromLocation: z.boolean().default(false), zonesFromState: z.boolean().default(false), originZoneFromShipperCountry: z.boolean().default(false),
  customerOriginZoneBy: z.enum(['STATE', 'PINCODE']).optional().nullable(),
  notes: s(1000),
});
export type ServiceSettings = z.infer<typeof ServiceSettingsSchema>;
export const serviceSettings = (v: unknown): ServiceSettings => {
  const r = ServiceSettingsSchema.safeParse(v ?? {});
  return r.success ? r.data : ServiceSettingsSchema.parse({});
};

// ---------------------------------------------------------------- vendor

export const VendorSettingsSchema = z.object({
  email, phone: s(20), address: s(500), vendorType: s(60), expenseType: s(60), destinationHubId: id,
  tdsPercent: pct, agingLimitDays: z.coerce.number().int().min(0).max(365).optional().nullable(),
  gstApplicable: z.boolean().default(true), gstNo: s(20), gstPercent: pct, adminCharge: n(), vatPercent: pct,
  currency: z.string().trim().length(3).optional().nullable().or(z.literal('').transform(() => null)), incoterms: s(20), isSaleVendor: z.boolean().default(false),
  accountNo: s(40), boxLabelName: s(60), forwarder: s(60),
  bankAccountName: s(120), bankAccountNo: s(30), bankName: s(120), bankIfsc: s(15),
  trackingUrl: z.string().trim().url().optional().nullable().or(z.literal('').transform(() => null)),
  maxAddressLineLength: z.coerce.number().int().min(10).max(200).optional().nullable(),
  maxAddressLine2Length: z.coerce.number().int().min(10).max(200).optional().nullable(),
  maxAddressLine3Length: z.coerce.number().int().min(10).max(200).optional().nullable(),
  preAlertEmail: emails, preAlertCc: emails, reportHead: s(120),
  // Same booking limits as the service form
  minActualWtPerPcs: n(100_000), maxActualWtPerPcs: n(100_000), minVolWtPerPcs: n(100_000), maxVolWtPerPcs: n(100_000),
  minActualWtPerAwb: n(100_000), maxActualWtPerAwb: n(100_000), minChargeableWtPerAwb: n(100_000), maxChargeableWtPerAwb: n(100_000),
  minPiecesPerAwb: z.coerce.number().int().min(0).max(9999).optional().nullable(), maxPiecesPerAwb: z.coerce.number().int().min(0).max(9999).optional().nullable(),
  maxShipmentValue: n(),
  // Carrier / label
  vendorHead: s(120), authLetterHead: s(120), apiProfile: s(40), pickupApiProfile: s(40), receiverVendorCode: s(40),
  bluedartProductCode: s(10), bluedartSubProductCode: s(10), logoUrl: s(300), vatPercentAwb: pct,
  // Automatic emails to the vendor
  fromEmail: email,
  sendCustomReport: z.boolean().default(false), customReportId: id,
  customEmailCycle: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']).optional().nullable(), customEmailDay: z.coerce.number().int().min(0).max(31).optional().nullable(), customEmailTime: hhmm,
  sendPreAlertReport: z.boolean().default(false), preAlertReportId: id,
  preAlertCycle: z.enum(['ON_MANIFEST', 'DAILY', 'WEEKLY']).optional().nullable(), preAlertDay: z.coerce.number().int().min(0).max(31).optional().nullable(), preAlertTime: hhmm,
  notes: s(1000),
});

// ---------------------------------------------------------------- booking rules

/** Customer + service rules from the forms above, checked on every new AWB. */
export function checkBookingRules(
  customer: { code: string; settings: unknown },
  service: { id: string; code: string; settings: unknown },
  a: {
    referenceNo?: string | null; contents?: string | null; docType?: string; declaredValue?: number; pieces: number; actualWeight: number; chargeableWeight?: number; consigneeLine1?: string | null;
    volumetricWeight?: number; boxes?: { length: number; breadth: number; height: number; weight: number; count?: number }[]; volumetricDivisor?: number;
  },
) {
  const b = customerSection(customer.settings, 'booking');
  if (b.allowedServiceIds.length && !b.allowedServiceIds.includes(service.id)) throw new BadRequestException(`${service.code} is not allowed for customer ${customer.code}`);
  if (b.requireReferenceNo && !a.referenceNo?.trim()) throw new BadRequestException(`Reference no. is required for customer ${customer.code}`);
  if (b.requireContents && !a.contents?.trim()) throw new BadRequestException(`Contents are required for customer ${customer.code}`);
  if (b.blockDox && a.docType === 'DOX') throw new BadRequestException(`Document (DOX) bookings are blocked for customer ${customer.code}`);
  if (b.maxDeclaredValue && (a.declaredValue ?? 0) > b.maxDeclaredValue) throw new BadRequestException(`Declared value is above ${b.maxDeclaredValue} allowed for customer ${customer.code}`);

  const v = serviceSettings(service.settings);
  if (v.skipLimitChecks) return checkWords(service.code, v, a);
  const w = a.actualWeight;
  if (v.maxPiecesPerAwb && a.pieces > v.maxPiecesPerAwb) throw new BadRequestException(`${service.code}: at most ${v.maxPiecesPerAwb} pieces per AWB`);
  if (a.volumetricWeight !== undefined) {
    if (v.minVolWtPerAwb && a.volumetricWeight < v.minVolWtPerAwb) throw new BadRequestException(`${service.code}: volumetric weight must be at least ${v.minVolWtPerAwb} kg`);
    if (v.maxVolWtPerAwb && a.volumetricWeight > v.maxVolWtPerAwb) throw new BadRequestException(`${service.code}: volumetric weight must be at most ${v.maxVolWtPerAwb} kg`);
  }
  const div = a.volumetricDivisor || 5000;
  for (const b of a.boxes ?? []) {
    const vol = (b.length * b.breadth * b.height) / div;
    if (v.minActualWtPerPcs && b.weight < v.minActualWtPerPcs) throw new BadRequestException(`${service.code}: each piece must weigh at least ${v.minActualWtPerPcs} kg`);
    if (v.maxActualWtPerPcs && b.weight > v.maxActualWtPerPcs) throw new BadRequestException(`${service.code}: each piece must weigh at most ${v.maxActualWtPerPcs} kg`);
    if (v.minVolWtPerPcs && vol < v.minVolWtPerPcs) throw new BadRequestException(`${service.code}: each piece needs volumetric weight of at least ${v.minVolWtPerPcs} kg`);
    if (v.maxVolWtPerPcs && vol > v.maxVolWtPerPcs) throw new BadRequestException(`${service.code}: each piece can have volumetric weight of at most ${v.maxVolWtPerPcs} kg`);
    if (v.maxDimPerLine && Math.max(b.length, b.breadth, b.height) > v.maxDimPerLine) throw new BadRequestException(`${service.code}: a box side is over ${v.maxDimPerLine} cm`);
  }
  if (v.minActualWtPerAwb && w < v.minActualWtPerAwb) throw new BadRequestException(`${service.code}: actual weight must be at least ${v.minActualWtPerAwb} kg`);
  if (v.maxActualWtPerAwb && w > v.maxActualWtPerAwb) throw new BadRequestException(`${service.code}: actual weight must be at most ${v.maxActualWtPerAwb} kg`);
  if (a.chargeableWeight !== undefined) {
    if (v.minChargeableWtPerAwb && a.chargeableWeight < v.minChargeableWtPerAwb) throw new BadRequestException(`${service.code}: chargeable weight must be at least ${v.minChargeableWtPerAwb} kg`);
    if (v.maxChargeableWtPerAwb && a.chargeableWeight > v.maxChargeableWtPerAwb) throw new BadRequestException(`${service.code}: chargeable weight must be at most ${v.maxChargeableWtPerAwb} kg`);
  }
  if (v.minPiecesPerAwb && a.pieces < v.minPiecesPerAwb) throw new BadRequestException(`${service.code}: at least ${v.minPiecesPerAwb} pieces per AWB`);
  if (v.checkMaxShipmentValue && v.maxShipmentValue && (a.declaredValue ?? 0) > v.maxShipmentValue) throw new BadRequestException(`${service.code}: shipment value is above ${v.maxShipmentValue}`);
  checkWords(service.code, v, a);
}

/** Blocked contents words and house number: checked even when the service skips weight limits. */
function checkWords(code: string, v: ServiceSettings, a: { contents?: string | null; consigneeLine1?: string | null }) {
  const service = { code };
  if (v.blockDescription && a.contents) {
    const hit = v.blockDescription.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).find((word) => a.contents!.toLowerCase().includes(word));
    if (hit) throw new BadRequestException(`${service.code} does not carry "${hit}"`);
  }
  if (v.isHouseNoMandatory && !/\d/.test(a.consigneeLine1 ?? '')) throw new BadRequestException(`${service.code}: consignee address needs a house / building number`);
}

// ---------------------------------------------------------------- API

@Injectable()
class PartySettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async customer(id: string) {
    const c = await this.prisma.customer.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Customer not found');
    return c;
  }

  async checkIds(ids: { users?: (string | null | undefined)[]; hubs?: (string | null | undefined)[]; customers?: (string | null | undefined)[]; services?: (string | null | undefined)[] }) {
    const clean = (a?: (string | null | undefined)[]) => [...new Set((a ?? []).filter((x): x is string => !!x))];
    const [u, h, c, sv] = [clean(ids.users), clean(ids.hubs), clean(ids.customers), clean(ids.services)];
    if (u.length && (await this.prisma.user.count({ where: { id: { in: u }, customerId: null } })) !== u.length) throw new BadRequestException('Unknown staff user');
    if (h.length && (await this.prisma.hub.count({ where: { id: { in: h } } })) !== h.length) throw new BadRequestException('Unknown hub');
    if (c.length && (await this.prisma.customer.count({ where: { id: { in: c } } })) !== c.length) throw new BadRequestException('Unknown customer');
    if (sv.length && (await this.prisma.service.count({ where: { id: { in: sv } } })) !== sv.length) throw new BadRequestException('Unknown service');
  }
}

@Controller('customers')
export class CustomerSettingsController {
  constructor(private readonly svc: PartySettingsService, private readonly prisma: PrismaService) {}

  @Get(':id/form') @RequirePermission('customers:view')
  async form(@Param('id') id: string) {
    const c = await this.svc.customer(id);
    const { settings: _s, ...basic } = c;
    return {
      customer: basic,
      main: { accountCode: c.accountCode, customerType: c.customerType, customerCategory: c.customerCategory, parentCustomerId: c.parentCustomerId, originHubId: c.originHubId, salesmanId: c.salesmanId, currency: c.currency },
      profile: customerSection(c.settings, 'profile'), booking: customerSection(c.settings, 'booking'), portal: customerSection(c.settings, 'portal'),
    };
  }

  @Put(':id/form/main') @RequirePermission('customers:update')
  async main(@Param('id') id: string, @ZodBody(CustomerMainSchema) b: z.infer<typeof CustomerMainSchema>, @CurrentUser() u: AuthUser) {
    await this.svc.customer(id);
    if (b.parentCustomerId === id) throw new BadRequestException('A customer cannot be its own parent');
    await this.svc.checkIds({ users: [b.salesmanId], hubs: [b.originHubId], customers: [b.parentCustomerId] });
    await this.prisma.customer.update({ where: { id }, data: b });
    await audit(this.prisma, u.id, 'customer', id, 'form_main', b);
    return this.form(id);
  }

  @Put(':id/form/:section') @RequirePermission('customers:update')
  async section(@Param('id') id: string, @Param('section') section: string, @Body() raw: unknown, @CurrentUser() u: AuthUser) {
    if (!(section in CUSTOMER_SECTIONS)) throw new NotFoundException('Unknown section');
    const parsed = CUSTOMER_SECTIONS[section as CustomerSection].safeParse(raw);
    if (!parsed.success) throw new BadRequestException({ message: 'Validation failed', errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    const b = parsed.data as Record<string, any>;
    if (section === 'profile') await this.svc.checkIds({ users: [b.salesman2Id, b.salesman3Id, b.csPersonId, b.billingPersonId] });
    if (section === 'booking') await this.svc.checkIds({ services: [...b.allowedServiceIds, b.defaultServiceId] });
    if (section === 'portal') await this.svc.checkIds({ hubs: [b.pickupHubId] });
    const c = await this.svc.customer(id);
    const old = (c.settings as Record<string, unknown>) ?? {};
    const next: Record<string, unknown> = { ...old, [section]: b };
    // keep the older top-level keys in step for code that still reads them
    if (section === 'portal') { next.showForwardingNo = b.showForwardingNo; next.pickupHubId = b.pickupHubId ?? undefined; }
    if (section === 'profile') next.billingEmail = b.billingEmail ?? undefined;
    await this.prisma.customer.update({ where: { id }, data: { settings: next as any } });
    await audit(this.prisma, u.id, 'customer', id, `form_${section}`, b);
    return this.form(id);
  }
}

@Controller('services')
export class ServiceSettingsController {
  constructor(private readonly svc: PartySettingsService, private readonly prisma: PrismaService) {}
  @Get(':id/settings') @RequirePermission('services:view')
  async get(@Param('id') id: string) {
    const x = await this.prisma.service.findUnique({ where: { id } });
    if (!x) throw new NotFoundException('Service not found');
    return serviceSettings(x.settings);
  }
  @Put(':id/settings') @RequirePermission('services:update')
  async put(@Param('id') id: string, @ZodBody(ServiceSettingsSchema) b: z.infer<typeof ServiceSettingsSchema>, @CurrentUser() u: AuthUser) {
    await this.get(id);
    if (b.minActualWtPerAwb && b.maxActualWtPerAwb && b.minActualWtPerAwb > b.maxActualWtPerAwb) throw new BadRequestException('Min actual weight is above max');
    if (b.minChargeableWtPerAwb && b.maxChargeableWtPerAwb && b.minChargeableWtPerAwb > b.maxChargeableWtPerAwb) throw new BadRequestException('Min chargeable weight is above max');
    await this.svc.checkIds({ hubs: [b.hubId], users: [b.csPersonId, b.billingPersonId] });
    await this.prisma.service.update({ where: { id }, data: { settings: b as any } });
    await audit(this.prisma, u.id, 'service', id, 'settings', b);
    return b;
  }
}

@Controller('vendors')
export class VendorSettingsController {
  constructor(private readonly svc: PartySettingsService, private readonly prisma: PrismaService) {}
  @Get(':id/settings') @RequirePermission('vendors:view')
  async get(@Param('id') id: string) {
    const x = await this.prisma.vendor.findUnique({ where: { id } });
    if (!x) throw new NotFoundException('Vendor not found');
    const r = VendorSettingsSchema.safeParse(x.settings ?? {});
    return r.success ? r.data : VendorSettingsSchema.parse({});
  }
  @Put(':id/settings') @RequirePermission('vendors:update')
  async put(@Param('id') id: string, @ZodBody(VendorSettingsSchema) b: z.infer<typeof VendorSettingsSchema>, @CurrentUser() u: AuthUser) {
    await this.get(id);
    await this.svc.checkIds({ hubs: [b.destinationHubId] });
    await this.prisma.vendor.update({ where: { id }, data: { settings: b as any } });
    await audit(this.prisma, u.id, 'vendor', id, 'settings', b);
    return b;
  }
}

@Module({ providers: [PartySettingsService], controllers: [CustomerSettingsController, ServiceSettingsController, VendorSettingsController] })
export class PartySettingsModule {}
