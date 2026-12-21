/**
 * The big ITD forms (Customer ~295 fields, Service ~189, Vendor ~156). Fields that lists filter on
 * are columns; the rest live in the `settings` JSON, one validated section per tab of the form.
 * Booking rules here are enforced when an AWB is booked (see checkBookingRules).
 */
import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, Put } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { auditChange } from '../common/audit';
import { fieldErrors, formatIssues } from '../common/validators';
import { ZodBody } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { CUSTOMER_SWITCHES, SERVICE_SWITCHES, Switch, VENDOR_SWITCHES } from './itd-switches';
import { switchStatus } from './switch-status';
import { APPLIES_SWITCHES, SERVICE_APPLIES_SWITCHES, SWITCHES_REV, switchesRev, VENDOR_APPLIES_SWITCHES } from '../notifications/switch-map';

const s = (n = 200) => z.string().trim().max(n).optional().nullable().or(z.literal('').transform(() => null));
const email = z.string().trim().email().optional().nullable().or(z.literal('').transform(() => null));
const emails = z.string().trim().max(500).optional().nullable()
  .refine((v) => !v || v.split(/[,;\s]+/).filter(Boolean).every((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)), 'Use valid emails separated by commas')
  .or(z.literal('').transform(() => null));
const n = (max = 100_000_000) => z.coerce.number().min(0).max(max).optional().nullable();
const pct = z.coerce.number().min(0).max(100).optional().nullable();
const id = z.string().optional().nullable().or(z.literal('').transform(() => null));
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').optional().nullable().or(z.literal('').transform(() => null));

/** On/off switches keyed by the ITD field name; unknown keys are dropped. */
const switchesOf = (list: readonly Switch[]) => z.object({ ...Object.fromEntries(list.map(([, k]) => [k, z.boolean().default(false)])), _rev: z.coerce.number().int().min(1).max(99).optional() }).default({} as any);
export const switchOn = (settings: unknown, key: string, section = 'switches') =>
  !!(settings && typeof settings === 'object' && ((settings as any)[section] ?? {})[key] === true);
const cycle = z.enum(['MANUALLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'TWICE_A_DAY']).optional().nullable();
const weekday = z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']).optional().nullable();
const time = z.enum(['06:00', '08:00', '11:00', '14:00', '16:00', '17:00', '19:00', '23:00']).optional().nullable();
const zoneBy = z.enum(['STATE', 'PINCODE', 'VENDOR']).optional().nullable();
const side = z.enum(['SALES', 'PURCHASE', 'BOTH']).optional().nullable();
const attach = z.enum(['BOTH', 'PDF', 'EXCEL', 'PDF_FLAT']).optional().nullable();
const docAttach = z.enum(['SHIPPER_COPY', 'BOX_LABEL', 'SHIPMENT_INVOICE']).optional().nullable();
const wtChange = z.enum(['BOTH', 'HIGHER', 'LOWER']).optional().nullable();
/** ITD "default shipper" block on service / vendor (used by carrier APIs when the AWB has none). */
const defaultShipper = z.object({ name: s(120), company: s(120), address1: s(60), address2: s(60), address3: s(60), pincode: s(12), city: s(60), state: s(60), countryCode: s(2), phone: s(20), email, consigneeEmail: email }).partial().default({});
const mail = z.object({ to: emails, subject: s(200), body: s(4000), cc: emails, config: z.enum(['BILLING', 'OPERATIONS']).optional().nullable() }).partial().default({});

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
  /** ITD SMS / Other / WhatsApp / OTP / Email switches. */
  switches: z.object({ ...Object.fromEntries(CUSTOMER_SWITCHES.map(([, k]) => [k, z.boolean().default(false)])), _rev: z.coerce.number().int().min(1).max(99).optional() }).default({} as any),
  /** ITD values next to the switches. */
  options: z.object({
    awbNoPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{0,8}$/, 'Prefix: up to 8 letters / digits').optional().nullable(),
    volumetricWtDiscount: pct,
    nimbuspostPercent: pct, hyperglobalPercent: pct, fedexPercent: pct, fedexMin: n(), dhlPercent: pct, dhlMin: n(), upsPercent: pct, upsMin: n(), inexpressPercent: pct, inexpressMin: n(),
    portalInvoiceView: z.enum(['BOTH', 'EXCEL', 'PDF']).optional().nullable(),
    checkCreditLimitOn: z.enum(['BOOKING', 'INSCAN', 'MANIFEST', 'CONNECTION']).optional().nullable(),
    showInvoice: z.enum(['BOTH', 'PDF', 'EXCEL']).optional().nullable(),
    pickupVendorId: id,
    whatsappAttachment: z.enum(['PDF1', 'PDF2', 'SHIPMENT_INVOICE', 'ESTIMATE']).optional().nullable(),
    ledgerWhatsappAttachment: z.enum(['PDF']).optional().nullable(),
    weightChangePerAwb: wtChange, weightChangeDaily: wtChange, weightChangeTwiceDaily: wtChange,
    outstandingEmailAttachment: attach, invoiceEmailAttachment: attach,
    shipperBookingAttachment: docAttach, consigneeBookingAttachment: docAttach, customerBookingAttachment: docAttach,
    nonInscanDays: z.coerce.number().int().min(0).max(365).optional().nullable(),
    yesterdayInscanReportId: id,
    invoiceCycle: z.enum(['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY']).optional().nullable(),
    customInvoice: s(60),
    placeOfSupplyName: s(120), placeOfSupplyAddress: s(500), placeOfSupplyState: s(60),
  }).default({} as any),
  /** ITD automatic SMS / WhatsApp / email schedules and the billing (auto invoice) cycle. */
  schedules: z.object({
    outstandingSms: z.object({ cycle, day: weekday }).partial().default({}),
    outstandingWhatsapp: z.object({ cycle, day: weekday }).partial().default({}),
    agingEmail: z.object({ cycle, day: weekday }).partial().default({}),
    agingWhatsapp: z.object({ cycle, day: weekday }).partial().default({}),
    misEmail: z.object({ reportId: id, cycle, time1: time, time2: time, day: weekday, range: z.enum(['MONTHLY', 'LAST_TWO_MONTHS']).optional().nullable(), onceIfDelivered: z.boolean(), skipIfAllDelivered: z.boolean() }).partial().default({}),
    outstandingEmail: z.object({ cycle, time1: time, time2: time, day: weekday, range: z.enum(['LAST_TWO_MONTHS', 'LAST_MONTH', 'DAYS']).optional().nullable(), days: z.coerce.number().int().min(1).max(3650).optional().nullable(), ifNegative: z.boolean(), ifPositive: z.boolean(), ifZero: z.boolean() }).partial().default({}),
    awbLedgerEmail: z.object({ cycle, time1: time, time2: time, day: weekday, range: z.enum(['LAST_TWO_MONTHS', 'LAST_MONTH']).optional().nullable() }).partial().default({}),
    inventoryEmail: z.object({ cycle, time1: time, time2: time, day: weekday }).partial().default({}),
    billing: z.object({
      cycle: z.enum(['MANUALLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'FORTNIGHT', 'THRICE_A_MONTH']).optional().nullable(),
      time: z.string().regex(/^([01]\d|2[0-3]):00$/).optional().nullable(), everyWeekday: z.boolean(), weekDay: weekday, monthDay: z.coerce.number().int().min(1).max(28).optional().nullable(),
    }).partial().default({}),
  }).default({} as any),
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

/** Switches as the form shows them: never-saved and older saves show the "applicable" switches ticked, as they still work that way. */
function switchesForForm(settings: unknown) {
  const sw = customerSection(settings, 'switches') as Record<string, unknown>;
  if (switchesRev(settings) < SWITCHES_REV) for (const k of APPLIES_SWITCHES) sw[k] = true;
  return sw;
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
  customerOriginZoneBy: z.enum(['STATE', 'PINCODE', 'VENDOR']).optional().nullable(),
  vendorOriginZoneBy: zoneBy, customerDestZoneBy: zoneBy, vendorDestZoneBy: zoneBy,
  parcelWiseFreightFor: side, averageWtFreightFor: side, pincodeZonesFor: side, singlePcRateWise: side, rateOriginPriorityCity: side, rateDestPriorityCity: side,
  masterServiceType: z.enum(['COMMERCIAL', 'COMMITTED', 'DUTY', 'IMPORT', 'OCEAN_FREIGHT', 'SELF']).optional().nullable(),
  internalApiServiceCode: s(40), bluedartPrinterLabelSize: z.enum(['1', '2', '3']).optional().nullable(),
  trackingDaysOnWebsite: z.coerce.number().int().min(0).max(3650).optional().nullable(),
  labelApiCurrency: z.string().trim().length(3).optional().nullable().or(z.literal('').transform(() => null)),
  defaultNote: s(60), defaultIncoterm: s(10), referenceName: s(120),
  /** States where this service cannot be booked (consignee state). */
  blockedStates: z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v ?? []), z.array(z.string().trim().max(60)).max(100)).default([]),
  apiEnvelopeCode: s(20), apiDoxCode: s(20), apiNonDoxCode: s(20),
  coVendorIds: z.array(z.string()).max(50).default([]),
  defaultShipper,
  switches: switchesOf(SERVICE_SWITCHES),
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
  reportEmailConfig: z.enum(['BILLING', 'OPERATIONS']).optional().nullable(), reportRange: z.enum(['MONTHLY', 'LAST_TWO_MONTHS']).optional().nullable(),
  /** Where the TAT comes from and which date it counts from. */
  tatSource: z.enum(['CUSTOMER_CONTRACT', 'VENDOR_CONTRACT', 'TAT_MASTER', 'EXPECTED_DELIVERY']).optional().nullable(),
  tatFrom: z.enum(['BOOKING', 'DISPATCH', 'CO_COURIER_DISPATCH', 'INSCAN', 'FIRST_MANIFEST', 'CONNECTION']).optional().nullable(),
  pickupEmail: mail, cancelPickupEmail: mail,
  minVolWtPerAwb: n(100_000), maxVolWtPerAwb: n(100_000), maxDimPerLine: n(10_000),
  customerOriginZoneBy: zoneBy, vendorOriginZoneBy: zoneBy, customerDestZoneBy: zoneBy, vendorDestZoneBy: zoneBy,
  averageWtFreightFor: side, singlePcRateWise: side, bluedartPackType: s(5), bluedartPrinterLabelSize: z.enum(['1', '2', '3']).optional().nullable(),
  apiEnvelopeCode: s(20), apiDoxCode: s(20), apiNonDoxCode: s(20), referenceName: s(120),
  defaultShipper,
  switches: switchesOf(VENDOR_SWITCHES),
  notes: s(1000),
});

// ---------------------------------------------------------------- booking rules

/** Customer + service rules from the forms above, checked on every new AWB. */
export function checkBookingRules(
  customer: { code: string; settings: unknown },
  service: { id: string; code: string; settings: unknown; vendor?: { settings: unknown } | null },
  a: {
    referenceNo?: string | null; contents?: string | null; docType?: string; declaredValue?: number; pieces: number; actualWeight: number; chargeableWeight?: number; consigneeLine1?: string | null;
    volumetricWeight?: number; boxes?: { length: number; breadth: number; height: number; weight: number; count?: number }[]; volumetricDivisor?: number;
    poNumber?: string | null; consigneeState?: string | null; items?: { hsCode?: string | null }[]; csbForm?: string | null;
  },
) {
  const b = customerSection(customer.settings, 'booking');
  if (switchOn(customer.settings, 'dont_allow_po_number_in_docket_entry_page') && !a.poNumber?.trim()) throw new BadRequestException(`PO number is required for customer ${customer.code}`);
  const sv = serviceSettings(service.settings);
  if (a.consigneeState && sv.blockedStates.some((x) => x.toLowerCase() === a.consigneeState!.trim().toLowerCase())) throw new BadRequestException(`${service.code} cannot be booked to ${a.consigneeState}`);
  if (a.docType !== 'DOX' && a.items) {
    const ten = switchOn(sv, 'mandate_10_digits_hs_code_for_this_service');
    if (ten || switchOn(sv, 'mandate_hs_code_for_this_service')) {
      if (!a.items.length) throw new BadRequestException(`${service.code}: add the items with HS codes`);
      const bad = a.items.find((i) => !i.hsCode?.trim() || (ten && !/^\d{10}$/.test(i.hsCode.trim())));
      if (bad) throw new BadRequestException(`${service.code}: every item needs ${ten ? 'a 10-digit' : 'an'} HS code`);
    }
  }
  if (b.allowedServiceIds.length && !b.allowedServiceIds.includes(service.id)) throw new BadRequestException(`${service.code} is not allowed for customer ${customer.code}`);
  if (b.requireReferenceNo && !a.referenceNo?.trim()) throw new BadRequestException(`Reference no. is required for customer ${customer.code}`);
  if (b.requireContents && !a.contents?.trim()) throw new BadRequestException(`Contents are required for customer ${customer.code}`);
  if (b.blockDox && a.docType === 'DOX') throw new BadRequestException(`Document (DOX) bookings are blocked for customer ${customer.code}`);
  if (b.maxDeclaredValue && (a.declaredValue ?? 0) > b.maxDeclaredValue) throw new BadRequestException(`Declared value is above ${b.maxDeclaredValue} allowed for customer ${customer.code}`);

  const v = serviceSettings(service.settings);
  const vs = service.vendor?.settings;
  // Switches: house no. mandatory and "check max shipment value" also work from the switch screen.
  if (switchOn(v, 'is_house_mandatory')) v.isHouseNoMandatory = true;
  if (switchOn(v, 'check_max_shipment_in_docket')) v.checkMaxShipmentValue = true;
  const csbV = a.csbForm === 'CSB_V' && (switchOn(v, 'csb_v_ignore_val') || switchOn(vs, 'csb_v_ignore_val'));
  if (v.skipLimitChecks || csbV) return checkWords(service.code, v, a);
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
      switches: switchesForForm(c.settings), options: customerSection(c.settings, 'options'), schedules: customerSection(c.settings, 'schedules'),
    };
  }

  @Put(':id/form/main') @RequirePermission('customers:update')
  async main(@Param('id') id: string, @ZodBody(CustomerMainSchema) b: z.infer<typeof CustomerMainSchema>, @CurrentUser() u: AuthUser) {
    const before = await this.svc.customer(id);
    if (b.parentCustomerId === id) throw new BadRequestException('A customer cannot be its own parent');
    await this.svc.checkIds({ users: [b.salesmanId], hubs: [b.originHubId], customers: [b.parentCustomerId] });
    await this.prisma.customer.update({ where: { id }, data: b });
    await auditChange(this.prisma, u.id, 'customer', id, before, b, 'form_main');
    return this.form(id);
  }

  @Put(':id/form/:section') @RequirePermission('customers:update')
  async section(@Param('id') id: string, @Param('section') section: string, @Body() raw: unknown, @CurrentUser() u: AuthUser) {
    if (!(section in CUSTOMER_SECTIONS)) throw new NotFoundException('Unknown section');
    const parsed = CUSTOMER_SECTIONS[section as CustomerSection].safeParse(raw);
    if (!parsed.success) throw new BadRequestException({ message: 'Validation failed', errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    const b = parsed.data as Record<string, any>;
    if (section === 'switches') b._rev = SWITCHES_REV;
    const bad = section === 'profile' ? formatIssues(b, { bankIfsc: 'ifsc', phone2: 'phone' }) : [];
    if (bad.length) throw fieldErrors(bad);
    if (section === 'profile') await this.svc.checkIds({ users: [b.salesman2Id, b.salesman3Id, b.csPersonId, b.billingPersonId] });
    if (section === 'booking') await this.svc.checkIds({ services: [...b.allowedServiceIds, b.defaultServiceId] });
    if (section === 'portal') await this.svc.checkIds({ hubs: [b.pickupHubId] });
    if (section === 'options' && b.pickupVendorId && !(await this.prisma.vendor.count({ where: { id: b.pickupVendorId } }))) throw new BadRequestException('Unknown vendor');
    const c = await this.svc.customer(id);
    const old = (c.settings as Record<string, unknown>) ?? {};
    const next: Record<string, unknown> = { ...old, [section]: b };
    // keep the older top-level keys in step for code that still reads them
    if (section === 'portal') { next.showForwardingNo = b.showForwardingNo; next.pickupHubId = b.pickupHubId ?? undefined; }
    if (section === 'profile') next.billingEmail = b.billingEmail ?? undefined;
    await this.prisma.customer.update({ where: { id }, data: { settings: next as any } });
    await auditChange(this.prisma, u.id, 'customer', id, { [section]: old[section] ?? {} }, { [section]: b }, `form_${section}`);
    return this.form(id);
  }
}

/** Switch lists for the web forms, each with what it does today (null = stored only). */
@Controller('party-settings')
export class SwitchCatalogController {
  @Get('switches') @RequirePermission('customers:view')
  switches() {
    const g = (kind: 'customer' | 'service' | 'vendor', l: readonly Switch[]) => l.map(([group, key, label]) => ({ group, key, label, does: switchStatus(kind, key) }));
    return { customer: g('customer', CUSTOMER_SWITCHES), service: g('service', SERVICE_SWITCHES), vendor: g('vendor', VENDOR_SWITCHES) };
  }
}

@Controller('services')
export class ServiceSettingsController {
  constructor(private readonly svc: PartySettingsService, private readonly prisma: PrismaService) {}
  @Get(':id/settings') @RequirePermission('services:view')
  async get(@Param('id') id: string) {
    const x = await this.prisma.service.findUnique({ where: { id } });
    if (!x) throw new NotFoundException('Service not found');
    const st = serviceSettings(x.settings);
    // Older saves: the "applicable / show" switches still work as on, so the form shows them ticked.
    if (switchesRev(x.settings) < SWITCHES_REV) for (const k of SERVICE_APPLIES_SWITCHES) (st.switches as Record<string, boolean>)[k] = true;
    return st;
  }
  @Put(':id/settings') @RequirePermission('services:update')
  async put(@Param('id') id: string, @ZodBody(ServiceSettingsSchema) b: z.infer<typeof ServiceSettingsSchema>, @CurrentUser() u: AuthUser, @Body() raw?: Record<string, unknown>) {
    const old = await this.get(id);
    // The switches have their own screen: a settings save without them keeps them.
    if (!raw || !('switches' in raw)) b.switches = old.switches;
    if (b.minActualWtPerAwb && b.maxActualWtPerAwb && b.minActualWtPerAwb > b.maxActualWtPerAwb) throw new BadRequestException('Min actual weight is above max');
    if (b.minChargeableWtPerAwb && b.maxChargeableWtPerAwb && b.minChargeableWtPerAwb > b.maxChargeableWtPerAwb) throw new BadRequestException('Min chargeable weight is above max');
    await this.svc.checkIds({ hubs: [b.hubId], users: [b.csPersonId, b.billingPersonId] });
    await this.prisma.service.update({ where: { id }, data: { settings: b as any } });
    await auditChange(this.prisma, u.id, 'service', id, { settings: old }, { settings: b }, 'settings');
    return b;
  }
  @Put(':id/switches') @RequirePermission('services:update')
  async switches(@Param('id') id: string, @Body() raw: unknown, @CurrentUser() u: AuthUser) {
    const old = await this.get(id);
    const sw = ServiceSettingsSchema.shape.switches.parse(raw ?? {});
    sw._rev = SWITCHES_REV;
    await this.prisma.service.update({ where: { id }, data: { settings: { ...old, switches: sw } as any } });
    await auditChange(this.prisma, u.id, 'service', id, { switches: old.switches }, { switches: sw }, 'switches');
    return { ...old, switches: sw };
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
    const st = r.success ? r.data : VendorSettingsSchema.parse({});
    // Older / never-saved vendors: "GST applicable" still applies, so the form shows it ticked.
    if (switchesRev(x.settings) < SWITCHES_REV) for (const k of VENDOR_APPLIES_SWITCHES) (st.switches as Record<string, boolean>)[k] = true;
    return st;
  }
  @Put(':id/settings') @RequirePermission('vendors:update')
  async put(@Param('id') id: string, @ZodBody(VendorSettingsSchema) b: z.infer<typeof VendorSettingsSchema>, @CurrentUser() u: AuthUser, @Body() raw?: Record<string, unknown>) {
    const bad = formatIssues(b as Record<string, unknown>, { gstNo: 'gstin', bankIfsc: 'ifsc', phone: 'phone' });
    if (bad.length) throw fieldErrors(bad);
    const old = await this.get(id);
    if (!raw || !('switches' in raw)) b.switches = old.switches;
    await this.svc.checkIds({ hubs: [b.destinationHubId] });
    await this.prisma.vendor.update({ where: { id }, data: { settings: b as any } });
    await auditChange(this.prisma, u.id, 'vendor', id, { settings: old }, { settings: b }, 'settings');
    return b;
  }
  @Put(':id/switches') @RequirePermission('vendors:update')
  async switches(@Param('id') id: string, @Body() raw: unknown, @CurrentUser() u: AuthUser) {
    const old = await this.get(id);
    const sw = VendorSettingsSchema.shape.switches.parse(raw ?? {});
    sw._rev = SWITCHES_REV;
    await this.prisma.vendor.update({ where: { id }, data: { settings: { ...old, switches: sw } as any } });
    await auditChange(this.prisma, u.id, 'vendor', id, { switches: old.switches }, { switches: sw }, 'switches');
    return { ...old, switches: sw };
  }
}

@Module({ providers: [PartySettingsService], controllers: [CustomerSettingsController, ServiceSettingsController, VendorSettingsController, SwitchCatalogController] })
export class PartySettingsModule {}
