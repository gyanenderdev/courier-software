import { BadRequestException } from '@nestjs/common';
import { D, Decimal, money } from '../common/money';
import { yymmdd } from '../common/scope';
import { nextNumber } from '../common/sequence';
import { isSqlite } from '../common/db';
import { Prisma } from '../generated/prisma/client';

type Tx = Prisma.TransactionClient;
type TxnType = 'RECHARGE' | 'DEBIT' | 'REFUND' | 'ADJUST';

const gstRate = () => Number(process.env.GST_RATE ?? 18);

/** What a wallet booking costs: taxable + GST. */
/** What the customer pays for an AWB: taxable + GST + charges outside GST. */
export const walletCharge = (taxable: Prisma.Decimal | number | string, nonTaxable: Prisma.Decimal | number | string = 0) => money(D(taxable).mul(1 + gstRate() / 100).add(D(nonTaxable)));

export interface MoveInput {
  customerId: string;
  type: TxnType;
  /** + adds to the balance, - takes from it */
  amount: Decimal;
  shipmentId?: string | null;
  awbNo?: string | null;
  receiptId?: string | null;
  remarks?: string | null;
  userId?: string | null;
  /** Let the balance go below zero (staff with accounts:credit_override, refunds, corrections). */
  allowNegative?: boolean;
}

/**
 * Moves money in or out of a wallet in one row-level update, so two bookings
 * at the same moment can't both spend the same balance.
 */
export async function moveWallet(tx: Tx, m: MoveInput) {
  const amount = money(m.amount);
  if (amount.isZero()) return null;
  type Row = { balance: Prisma.Decimal | number; low: Prisma.Decimal | number; code: string };
  const rows = isSqlite()
    ? await tx.$queryRawUnsafe<Row[]>(
        `UPDATE "Customer" SET "walletBalance" = ROUND("walletBalance" + ?, 2)
         WHERE "id" = ? AND (? >= 0 OR ? OR "walletBalance" + ? >= 0)
         RETURNING "walletBalance" AS balance, "walletLowAlert" AS low, "code"`,
        amount.toNumber(), m.customerId, amount.toNumber(), m.allowNegative ? 1 : 0, amount.toNumber(),
      )
    : await tx.$queryRaw<Row[]>`
    UPDATE "Customer" SET "walletBalance" = "walletBalance" + ${amount}::numeric
    WHERE "id" = ${m.customerId} AND (${amount}::numeric >= 0 OR ${!!m.allowNegative} OR "walletBalance" + ${amount}::numeric >= 0)
    RETURNING "walletBalance" AS balance, "walletLowAlert" AS low, "code"`;
  if (!rows.length) {
    const c = await tx.customer.findUnique({ where: { id: m.customerId }, select: { code: true, walletBalance: true } });
    if (!c) throw new BadRequestException('Customer not found');
    throw new BadRequestException(`Wallet balance too low for ${c.code}: balance ₹${money(c.walletBalance)}, this booking needs ₹${amount.neg()}. Recharge the wallet first.`);
  }
  const after = D(rows[0].balance);
  const before = after.sub(amount);
  const low = D(rows[0].low);
  const lowAlert = low.gt(0) && amount.lt(0) && before.gte(low) && after.lt(low);
  const txnNo = await nextNumber(tx, `WT${yymmdd()}`, 4);
  return tx.walletTxn.create({
    data: {
      txnNo, customerId: m.customerId, type: m.type, amount, balanceAfter: after, shipmentId: m.shipmentId ?? null, awbNo: m.awbNo ?? null,
      receiptId: m.receiptId ?? null, remarks: m.remarks ?? null, lowAlert, createdById: m.userId ?? null,
    },
  });
}

/**
 * Brings what the wallet has paid for one AWB in line with what it should
 * have paid: full price while it is a live WALLET booking, nothing once it
 * is cancelled or moved to credit / cash / to-pay. Call after every change.
 */
export async function settleShipment(tx: Tx, shipmentId: string, userId: string | null, allowNegative = false) {
  const s = await tx.shipment.findUnique({ where: { id: shipmentId }, select: { id: true, awbNo: true, customerId: true, paymentMode: true, status: true, taxableAmount: true, nonTaxableAmount: true } });
  if (!s) return null;
  const paid = await tx.walletTxn.aggregate({ where: { shipmentId }, _sum: { amount: true } });
  const charged = D(paid._sum.amount ?? 0).neg(); // debits are negative
  const due = s.paymentMode === 'WALLET' && s.status !== 'CANCELLED' ? walletCharge(s.taxableAmount, s.nonTaxableAmount) : D(0);
  const diff = money(due.sub(charged));
  if (diff.isZero()) return null;
  return moveWallet(tx, {
    customerId: s.customerId,
    type: diff.gt(0) ? 'DEBIT' : 'REFUND',
    amount: diff.neg(),
    shipmentId: s.id,
    awbNo: s.awbNo,
    remarks: diff.gt(0) ? (charged.isZero() ? 'AWB booked' : 'AWB re-priced') : s.status === 'CANCELLED' ? 'AWB cancelled' : due.isZero() ? 'Moved off wallet' : 'AWB re-priced',
    userId,
    // Refunds always go through; a re-price upwards on an old AWB may take the balance below zero.
    allowNegative: allowNegative || diff.lt(0) || !charged.isZero(),
  });
}

export interface RechargeInput {
  customerId: string;
  companyId: string;
  companyCode: string;
  amount: Decimal;
  mode: 'CASH' | 'CHEQUE' | 'NEFT' | 'UPI' | 'CARD' | 'OTHER';
  reference?: string | null;
  notes?: string | null;
  receiptDate?: Date;
  userId: string | null;
  remarks: string;
}

/** Adds money to a wallet and books the same money as an on-account receipt (ledger + Tally). */
export async function rechargeWallet(tx: Tx, r: RechargeInput) {
  const receiptNo = await nextNumber(tx, `RC/${r.companyCode}/`, 5);
  const receipt = await tx.receipt.create({
    data: {
      receiptNo, receiptDate: r.receiptDate ?? new Date(), companyId: r.companyId, customerId: r.customerId, amount: money(r.amount), tdsAmount: 0,
      mode: r.mode, reference: r.reference ?? null, notes: ['Wallet recharge', r.notes].filter(Boolean).join(': '), createdById: r.userId,
    },
  });
  const txn = await moveWallet(tx, { customerId: r.customerId, type: 'RECHARGE', amount: money(r.amount), receiptId: receipt.id, remarks: `${r.remarks} · ${receiptNo}`, userId: r.userId });
  return { ...txn!, receiptNo, receiptId: receipt.id };
}
