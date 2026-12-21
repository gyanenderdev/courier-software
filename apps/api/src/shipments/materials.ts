/**
 * ITD booking: the Inventory / Material grid and the smaller header fields
 * (appointment delivery, token / job / entry / run no., shipping bill, USPS no. ...).
 *
 * Materials can come from the customer's Inventory master (Master > Inventory):
 * booking takes the quantity out of the available stock, cancelling puts it back.
 */
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { BookingFieldsShape, CarrierFieldsSchema } from './booking-fields';

const r2 = (n: number) => Math.round(n * 100) / 100;

export const MaterialSchema = z.object({
  inventoryId: z.string().optional(),
  inventoryNo: z.string().trim().max(40).optional(),
  name: z.string().trim().min(1).max(200),
  hsCode: z.string().trim().max(20).optional(),
  quantity: z.coerce.number().positive().max(1_000_000),
  unitRate: z.coerce.number().min(0).max(100_000_000).default(0),
  gstType: z.enum(['IGST', 'CGST_SGST', 'NONE']).default('NONE'),
  taxPercent: z.coerce.number().min(0).max(28).default(0),
});
export type MaterialInput = z.infer<typeof MaterialSchema>;
export type Material = MaterialInput & { igst: number; cgst: number; sgst: number; amount: number };

/** Taxable = qty x rate; IGST or CGST+SGST half each; amount = taxable + tax. */
export function priceMaterials(list: MaterialInput[]): Material[] {
  return list.map((m) => {
    const taxable = r2(m.quantity * m.unitRate);
    const tax = m.gstType === 'NONE' ? 0 : r2((taxable * m.taxPercent) / 100);
    const half = r2(tax / 2);
    const igst = m.gstType === 'IGST' ? tax : 0;
    const cgst = m.gstType === 'CGST_SGST' ? half : 0;
    const sgst = m.gstType === 'CGST_SGST' ? r2(tax - half) : 0;
    return { ...m, igst, cgst, sgst, amount: r2(taxable + igst + cgst + sgst) };
  });
}

/** ITD header fields that are only stored and shown (and searched in reports). */
const str = (n: number) => z.string().trim().max(n).optional();
const date = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional();
export const SideAddressSchema = z.object({
  code: str(20), company: str(120), name: str(120), line1: str(60), line2: str(60), line3: str(60), city: str(80), state: str(80), pincode: str(20),
  country: z.string().trim().length(2).transform((x) => x.toUpperCase()).optional(), dialCode: str(6), phone: str(30), email: z.string().trim().email().optional().or(z.literal('').transform(() => undefined)),
  gstinType: str(30), gstin: str(20),
});
export const CsbvSchema = z.object({
  isEcommerce: z.boolean().optional(), isScheme: z.boolean().optional(), bondUt: z.enum(['BOND_UT', 'IGST_PAID']).optional(), igstAmount: z.coerce.number().min(0).optional(),
  lutNo: str(40), lutFrom: date, lutTill: date, iec: z.string().trim().regex(/^[A-Z0-9]{10}$/i, 'IEC is 10 characters').optional().or(z.literal('').transform(() => undefined)),
  gstinType: str(30), gstin: str(20), bankAdCode: str(20), bankAccount: str(30), bankIfsc: z.string().trim().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/i, 'IFSC is 11 characters like HDFC0001234').optional().or(z.literal('').transform(() => undefined)),
  freightAmount: z.coerce.number().min(0).optional(), insuranceAmount: z.coerce.number().min(0).optional(), govType: z.enum(['GOVERNMENT', 'NON_GOVERNMENT']).optional(),
});
export const InvoiceHeaderSchema = z.object({
  create: z.boolean().optional(), useOwnInvoice: z.boolean().optional(), invoiceType: str(40), currency: z.string().trim().length(3).optional(),
  note: str(60), noteDescription: str(300), discount: z.coerce.number().min(0).optional(), totalWeight: z.coerce.number().min(0).optional(),
});
export const PickupModalSchema = z.object({
  date, slot: str(40), fromType: z.enum(['SHIPPER', 'PICKUP_ADDRESS', 'OTHER']).optional(), remarks: str(300), name: str(120),
  line1: str(200), line2: str(200), line3: str(200), city: str(80), state: str(80), pincode: str(20), country: str(2), phone: str(30), email: str(120),
});

export const BookingExtraSchema = z
  .object({
    isDraft: z.boolean(),
    shipmentType: z.string().trim().max(40),
    collectDateFrom: z.coerce.date(),
    tokenNo: z.string().trim().max(40),
    jobNo: z.string().trim().max(40),
    shippingBillNo: z.string().trim().max(40),
    shippingBillDate: z.coerce.date(),
    pickupCount: z.coerce.number().int().min(0).max(10_000),
    entryNo: z.string().trim().max(40),
    signatureRequired: z.boolean(),
    totalQuantity: z.coerce.number().int().min(0).max(1_000_000),
    uspsNo: z.string().trim().max(40),
    forwarder: z.string().trim().max(80),
    runNo: z.string().trim().max(40),
    projectName: z.string().trim().max(120),
    estimateNo: z.string().trim().max(40),
    brand: z.string().trim().max(80),
    // the rest of the ITD docket / docket_extra / field_extra fields (see booking-fields.ts)
    ...BookingFieldsShape,
    /** ITD "seller and pick up / shipper location are different" */
    pickupAddress: SideAddressSchema,
    /** ITD bill-to address (with its own billing weights) */
    billingAddress: SideAddressSchema.and(z.object({ billingChargeableWeight: z.coerce.number().min(0).max(100_000).optional(), billingActualWeight: z.coerce.number().min(0).max(100_000).optional() })),
    /** ITD CSB V block: AWB-level IEC / GST / LUT / bank details (override the customer's) */
    csbv: CsbvSchema,
    /** carrier API blocks, e.g. { fedex: { shippingChargePayor: 'SENDER' } } */
    carrier: CarrierFieldsSchema,
    /** ITD shipment (commercial) invoice header */
    invoice: InvoiceHeaderSchema,
    /** ITD pickup modal: used to raise a pickup request when "Pick up request" is yes */
    pickup: PickupModalSchema,
  })
  .partial();
/** catalog fields (booking-fields.ts) are typed loosely: their keys come from the list */
export type BookingExtra = z.infer<typeof BookingExtraSchema> & Record<string, any>;

type Tx = { masterRecord: { findFirst: (a: any) => Promise<any>; findUnique: (a: any) => Promise<any>; update: (a: any) => Promise<any> } };

/** Finds the inventory record of a material line (by id or by inventory no.) for this customer. */
async function stockOf(tx: Tx, customerId: string, m: { inventoryId?: string; inventoryNo?: string }) {
  if (!m.inventoryId && !m.inventoryNo) return null;
  const rec = m.inventoryId
    ? await tx.masterRecord.findUnique({ where: { id: m.inventoryId } })
    : await tx.masterRecord.findFirst({ where: { type: 'inventory', code: m.inventoryNo!.toUpperCase() } });
  if (!rec || rec.type !== 'inventory') throw new BadRequestException(`Inventory ${m.inventoryNo ?? m.inventoryId} not found`);
  const d = (rec.data ?? {}) as Record<string, unknown>;
  if (d.customer && d.customer !== customerId) throw new BadRequestException(`Inventory ${rec.code} belongs to another customer`);
  return rec;
}

/** Moves stock: sign -1 takes the booked quantity out, +1 puts it back. Fills inventoryId / no. on the lines. */
export async function moveStock(tx: Tx, customerId: string, lines: Material[], sign: 1 | -1) {
  for (const m of lines) {
    const rec = await stockOf(tx, customerId, m);
    if (!rec) continue;
    const d = { ...((rec.data ?? {}) as Record<string, unknown>) };
    const avail = Number(d.availableQty ?? 0);
    const next = r2(avail + sign * m.quantity);
    if (next < 0) throw new BadRequestException(`Only ${avail} of ${rec.name} (${rec.code}) in stock`);
    d.availableQty = next;
    await tx.masterRecord.update({ where: { id: rec.id }, data: { data: d } });
    m.inventoryId = rec.id;
    m.inventoryNo = rec.code ?? undefined;
  }
  return lines;
}
