import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';

/** The bank account must exist, be active and belong to the company of the entry. */
export async function checkBankAccount(db: Prisma.TransactionClient, id: string, companyId: string) {
  const a = await db.bankAccount.findUnique({ where: { id } });
  if (!a || !a.active) throw new BadRequestException('Bank account not found or inactive');
  if (a.companyId !== companyId) throw new BadRequestException('Bank account belongs to another company');
  return a;
}
