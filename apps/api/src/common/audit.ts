import { PrismaService } from '../prisma/prisma.service';

export async function audit(
  prisma: Pick<PrismaService, 'auditLog'>,
  userId: string | undefined,
  entity: string,
  entityId: string,
  action: string,
  data?: unknown,
) {
  await prisma.auditLog.create({ data: { userId, entity, entityId, action, data: (data ?? undefined) as any } });
}
