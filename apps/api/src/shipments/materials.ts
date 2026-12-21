/**
 * ITD booking: the Inventory / Material grid and the smaller header fields
 * (appointment delivery, token / job / entry / run no., shipping bill, USPS no. ...).
 *
 * Materials can come from the customer's Inventory master (Master > Inventory):
 * booking takes the quantity out of the available stock, cancelling puts it back.
 */
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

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
  })
  .partial();
export type BookingExtra = z.infer<typeof BookingExtraSchema>;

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
