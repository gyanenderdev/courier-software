import { z } from 'zod';
import { fmtRequired, fmtU, isGstin, pincodeIssue } from '../common/validators';
import { EWAY_RE, parseEmailList } from './validation';
import { CSB_FORMS, EXPORT_TYPES, INCOTERMS } from './export-rules';
import { BoxSchema, WeightOverrideSchema } from '../rates/rates.module';
import { BookingExtraSchema, MaterialSchema } from './materials';

/**
 * The booking form sends a date only (YYYY-MM-DD). It is a day in India, booked at the
 * current India time of day, so it never shows as "5:30 am" (UTC midnight) and stays on
 * the right IST day.
 */
export function bookingDateInput(v: unknown, now = new Date()) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const time = new Date(now.getTime() + 330 * 60_000).toISOString().slice(11, 23);
  return new Date(`${v}T${time}+05:30`);
}

export const AddressFields = z.object({
  name: z.string().trim().min(1).max(120),
  company: z.string().trim().max(120).optional(),
  phone: fmtRequired('phone'),
  email: z.string().trim().email('Email is not valid').optional().or(z.literal('')),
  // ITD (and most carrier APIs) take address lines up to 60 characters
  line1: z.string().trim().min(1).max(60, 'Address line can be at most 60 characters'),
  line2: z.string().trim().max(60, 'Address line can be at most 60 characters').optional(),
  city: z.string().trim().min(1).max(80),
  state: z.string().trim().max(80).optional(),
  pincode: z.string().trim().max(20).optional(),
  country: fmtRequired('country'),
  taxId: z.string().trim().max(40).optional(),
  // ITD shipper / consignee extras
  line3: z.string().trim().max(60, 'Address line can be at most 60 characters').optional(),
  houseNumber: z.string().trim().max(20).optional(),
  dialCode: z.string().trim().max(6).optional(),
  phone2: fmtU('phone'),
  whatsapp: fmtU('phone'),
  dob: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  partyType: z.enum(['INDIVIDUAL', 'BUSINESS', 'GOVERNMENT']).optional(),
  gstinType: z.string().trim().max(30).optional(),
  taxId2Type: z.string().trim().max(30).optional(),
  taxId2: z.string().trim().max(40).optional(),
  iec: fmtU('iec'),
  eori: z.string().trim().max(20).optional(),
  vatNo: z.string().trim().max(30).optional(),
});
/** Shipper / consignee: pincode is 6 digits in India; an Indian 15-character tax id must be a real GSTIN. */
export const addressRefine = (a: { country: string; pincode?: string; taxId?: string }, ctx: z.RefinementCtx) => {
  const pin = pincodeIssue(a.country, a.pincode);
  if (pin) ctx.addIssue({ code: 'custom', path: ['pincode'], message: pin });
  const tax = a.taxId?.replace(/\s/g, '').toUpperCase();
  if (a.country === 'IN' && tax && tax.length === 15 && !isGstin(tax)) ctx.addIssue({ code: 'custom', path: ['taxId'], message: 'GSTIN is not valid (check the last character)' });
};
export const AddressSchema = AddressFields.superRefine(addressRefine);

export const ItemSchema = z.object({
  description: z.string().trim().min(1).max(200),
  hsCode: fmtU('hsCode'),
  quantity: z.coerce.number().int().positive().default(1),
  unitValue: z.coerce.number().min(0).default(0),
  unit: z.string().trim().max(10).default('PCS'),
  weight: z.coerce.number().min(0).max(100_000).optional(),
  countryOfOrigin: fmtU('country'),
  igstRate: z.coerce.number().min(0).max(28).optional(),
  igstAmount: z.coerce.number().min(0).optional(),
  // ITD free-form invoice line extras
  boxNo: z.coerce.number().int().min(1).max(999).optional(),
  commodityCode: z.string().trim().max(20).optional(),
  gstRate: z.coerce.number().min(0).max(28).optional(),
});

const opt = (max: number) => z.string().trim().max(max).optional();
/** ITD booking header fields, shared by create and update. */
const BookingHeader = {
  exportType: z.enum(EXPORT_TYPES).optional(),
  csbForm: z.enum(CSB_FORMS).optional(),
  incoterm: z.enum(INCOTERMS).optional(),
  exportReason: z.string().trim().max(200).optional(),
  igstPaid: z.boolean().optional(),
  /** declared value is above the ITD confirm limit for its currency and the user said yes */
  confirmValue: z.boolean().optional(),
  companyId: z.string().optional(),
  forwardingNo2: opt(40),
  forwardingNo3: opt(40),
  mawbNo: opt(30),
  commercialInvoiceNo: opt(40),
  commercialInvoiceDate: z.coerce.date().optional(),
  ewayBillNo: z.string().trim().regex(EWAY_RE, 'E-way bill no. must be 12 digits').optional().or(z.literal('').transform(() => undefined)),
  salesmanId: z.string().optional(),
  /** accepted spot rate request to bill this AWB at */
  spotRequestNo: opt(30),
  poNumber: opt(40),
  projectCode: opt(40),
  productCode: opt(60),
  dispatchType: opt(60),
  insuranceBy: opt(60),
  remarks: opt(500),
  codAmount: z.coerce.number().min(0).max(10_000_000).optional(),
  insuredValue: z.coerce.number().min(0).max(100_000_000).optional(),
  pickupAt: z.coerce.date().optional(),
  appointmentAt: z.coerce.date().nullable().optional(),
  bookingExtra: BookingExtraSchema.optional(),
  materials: z.array(MaterialSchema).max(100).optional(),
  pickupRequestId: z.string().optional(),
  alertEmails: z
    .string()
    .trim()
    .max(500)
    .transform((v, ctx) => {
      if (!v) return undefined;
      const r = parseEmailList(v);
      if (!r.ok) {
        ctx.addIssue({ code: 'custom', message: r.error });
        return z.NEVER;
      }
      return r.emails.join(', ');
    })
    .optional(),
};

export const ShipmentFields = z.object({
  awbNo: z.string().trim().regex(/^[A-Za-z0-9-]{4,30}$/).optional(), // omit to auto-generate
  customerId: z.string(),
  serviceId: z.string(),
  hubId: z.string().optional(),
  bookingDate: z.preprocess((v) => bookingDateInput(v), z.coerce.date()).optional(),
  docType: z.enum(['DOX', 'NDOX']).default('NDOX'),
  referenceNo: z.string().trim().max(60).optional(),
  shipper: AddressSchema,
  consignee: AddressSchema,
  pieces: z.coerce.number().int().positive().optional(), // defaults to number of boxes
  actualWeight: z.coerce.number().min(0).optional(),
  consignerWeight: z.coerce.number().min(0).max(100_000).optional(),
  addWeight: z.coerce.number().min(0).max(100_000).optional(),
  weightOverride: WeightOverrideSchema.optional(),
  boxes: z.array(BoxSchema).default([]),
  items: z.array(ItemSchema).default([]),
  declaredValue: z.coerce.number().min(0).default(0),
  currency: z.string().length(3).default('INR'),
  contents: z.string().trim().max(300).optional(),
  paymentMode: z.enum(['CREDIT', 'CASH', 'TOPAY', 'WALLET']).default('CREDIT'),
  bookWithCarrier: z.boolean().optional(),
  salesBilling: z.lazy(() => SalesBillingSchema).optional(),
  ...BookingHeader,
  /** go ahead although the customer is over the credit / aging limit (customers set to "ask") */
  confirmOverLimit: z.boolean().optional(),
  /** save the shipper / consignee to the customer's address book under this code */
  saveShipperAs: z.string().trim().min(1).max(20).optional(),
  saveConsigneeAs: z.string().trim().min(1).max(20).optional(),
});
const hasWeight = (s: { boxes: unknown[]; actualWeight?: number }) => s.boxes.length > 0 || (s.actualWeight ?? 0) > 0;
const weightMsg = { message: 'Enter weight or at least one box', path: ['actualWeight'] };
export const CreateShipmentSchema = ShipmentFields.refine(hasWeight, weightMsg);
/** What a customer can send from the portal: no customer, hub, AWB no., date, carrier push or payment mode. */
export const PortalBookingSchema = ShipmentFields.omit({ customerId: true, hubId: true, awbNo: true, bookingDate: true, bookWithCarrier: true, paymentMode: true, salesBilling: true, addWeight: true, weightOverride: true, companyId: true, forwardingNo2: true, forwardingNo3: true, mawbNo: true, salesmanId: true, confirmOverLimit: true }).refine(hasWeight, weightMsg);

export type CreateShipmentInput = z.infer<typeof CreateShipmentSchema>;

export const UpdateShipmentSchema = z.object({
  /** New AWB no.: only for customers with the switch "Enable edited AWB no. in AWB". */
  awbNo: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{4,30}$/, 'AWB no.: 4 to 30 letters / digits').optional(),
  serviceId: z.string().optional(),
  hubId: z.string().optional(),
  docType: z.enum(['DOX', 'NDOX']).optional(),
  referenceNo: z.string().trim().max(60).optional(),
  shipper: AddressSchema.optional(),
  consignee: AddressSchema.optional(),
  pieces: z.coerce.number().int().positive().optional(),
  actualWeight: z.coerce.number().min(0).optional(),
  consignerWeight: z.coerce.number().min(0).max(100_000).nullable().optional(),
  addWeight: z.coerce.number().min(0).max(100_000).nullable().optional(),
  /** null clears the manual weights */
  weightOverride: WeightOverrideSchema.nullable().optional(),
  boxes: z.array(BoxSchema).optional(),
  items: z.array(ItemSchema).optional(),
  declaredValue: z.coerce.number().min(0).optional(),
  currency: z.string().length(3).optional(),
  contents: z.string().trim().max(300).optional(),
  paymentMode: z.enum(['CREDIT', 'CASH', 'TOPAY', 'WALLET']).optional(),
  ...BookingHeader,
});
export type UpdateShipmentInput = z.infer<typeof UpdateShipmentSchema>;

export const ListShipmentsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
  q: z.string().trim().optional(), // AWB / forwarding / reference / consignee name
  customerId: z.string().optional(),
  serviceId: z.string().optional(),
  hubId: z.string().optional(),
  status: z.string().optional(), // comma-separated
  destCountry: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  invoiced: z.enum(['true', 'false']).optional(),
  manifested: z.enum(['true', 'false']).optional(),
  onHold: z.enum(['true', 'false']).optional(),
  // ITD "All AWB Entry" filters
  awbFrom: z.string().trim().max(30).optional(),
  awbTo: z.string().trim().max(30).optional(),
  parentCustomerId: z.string().optional(),
  vendorId: z.string().optional(),
  productCode: z.string().trim().optional(),
  mode: z.enum(['AIR', 'SURFACE', 'OCEAN']).optional(),
  docType: z.enum(['DOX', 'NDOX']).optional(),
  paymentMode: z.enum(['CREDIT', 'CASH', 'TOPAY', 'WALLET']).optional(),
  companyId: z.string().optional(),
  salesmanId: z.string().optional(),
  createdById: z.string().optional(),
  forwardingNo: z.string().trim().optional(),
  referenceNo: z.string().trim().optional(),
  mawbNo: z.string().trim().optional(),
  destCity: z.string().trim().optional(),
  destPincode: z.string().trim().optional(),
  shipperName: z.string().trim().optional(),
  shipperCity: z.string().trim().optional(),
  shipperPhone: z.string().trim().optional(),
  consigneeName: z.string().trim().optional(),
  consigneePhone: z.string().trim().optional(),
  contents: z.string().trim().optional(),
  inscanFrom: z.coerce.date().optional(),
  inscanTo: z.coerce.date().optional(),
  invoiceFrom: z.coerce.date().optional(),
  invoiceTo: z.coerce.date().optional(),
  createdFrom: z.coerce.date().optional(),
  createdTo: z.coerce.date().optional(),
  inscanned: z.enum(['true', 'false']).optional(),
  delivered: z.enum(['true', 'false']).optional(),
  oda: z.enum(['true', 'false']).optional(),
  sort: z.enum(['booking_desc', 'booking_asc', 'awb_asc', 'awb_desc']).default('booking_desc'),
});

const amt = z.coerce.number().min(0).max(10_000_000);
/** Manual sales billing of an AWB; every field is optional, null = use the contract. */
export const SalesBillingSchema = z.object({
  freight: amt.nullish(),
  freightPerKg: amt.nullish(),
  fscPercent: z.coerce.number().min(0).max(100).nullish(),
  charges: z
    .array(z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(1).max(100), amount: amt, applyFsc: z.boolean().default(false), taxable: z.boolean().default(true) }))
    .max(50)
    .nullish(),
  discountPercent: z.coerce.number().min(0).max(100).nullish(),
  discountAmount: amt.nullish(),
  grandTotal: amt.nullish(),
});
export type SalesBillingInput = z.infer<typeof SalesBillingSchema>;
