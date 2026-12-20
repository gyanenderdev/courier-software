import { Prisma } from '../generated/prisma/client';

/**
 * Atomically takes the next number of a named series (AWB, bag, manifest...).
 * Uses a row-level UPDATE ... RETURNING so two users never get the same number.
 */
export async function nextNumber(tx: Prisma.TransactionClient, prefix: string, width = 8): Promise<string> {
  await tx.awbSeries.upsert({ where: { prefix }, create: { prefix, width }, update: {} });
  const rows = await tx.$queryRaw<{ no: number; width: number }[]>`
    UPDATE "AwbSeries" SET "nextNo" = "nextNo" + 1 WHERE "prefix" = ${prefix} RETURNING "nextNo" - 1 AS no, "width"`;
  const { no, width: w } = rows[0];
  return prefix + String(Number(no)).padStart(Number(w), '0');
}
