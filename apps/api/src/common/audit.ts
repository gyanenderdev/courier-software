import { PrismaService } from '../prisma/prisma.service';

type AuditDb = Pick<PrismaService, 'auditLog'>;

/**
 * The audit log is append-only: rows are only ever created here, never
 * updated or deleted by the application.
 */
export async function audit(prisma: AuditDb, userId: string | undefined, entity: string, entityId: string, action: string, data?: unknown) {
  await prisma.auditLog.create({ data: { userId, entity, entityId, action, data: (data ?? undefined) as any } });
}

/** Fields never written to the history (timestamps, secrets, big blobs). */
const SKIP = /^(updatedAt|createdAt|passwordHash|password|refreshToken|token|secret|labelData|.*Secret|.*ApiKey)$/i;

export type Change = { from: unknown; to: unknown };
export type Changes = Record<string, Change>;

/** Plain JSON value for comparing and storing: Decimal -> number, Date -> ISO text. */
export function plain(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'object') {
    const o = v as { toNumber?: () => number; toFixed?: unknown };
    if (typeof o.toNumber === 'function' && typeof o.toFixed === 'function') return o.toNumber();
    if (Array.isArray(v)) return v.map(plain);
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = plain(x);
    return out;
  }
  return v;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const empty = (v: unknown) => v === null || v === undefined || v === '';

/**
 * Field-by-field difference between two versions of a record. Nested objects
 * (settings, addresses...) are compared key by key and named "settings.gstNo".
 * Only fields present in `after` are compared, so a partial update reports
 * just what it touched; an empty string and null count as the same.
 */
export function diff(before: unknown, after: unknown, prefix = '', depth = 0): Changes {
  const out: Changes = {};
  const b = isObj(before) ? (plain(before) as Record<string, unknown>) : {};
  const a = isObj(after) ? (plain(after) as Record<string, unknown>) : {};
  for (const key of Object.keys(a)) {
    if (SKIP.test(key)) continue;
    const name = prefix + key;
    const from = b[key];
    const to = a[key];
    if (depth < 2 && isObj(to) && (isObj(from) || empty(from))) {
      Object.assign(out, diff(from ?? {}, to, `${name}.`, depth + 1));
      continue;
    }
    if (empty(from) && empty(to)) continue;
    if (!same(from ?? null, to ?? null)) out[name] = { from: from ?? null, to: to ?? null };
  }
  return out;
}

/** Saves an update as old -> new per field. Nothing is saved when nothing changed. */
export async function auditChange(prisma: AuditDb, userId: string | undefined, entity: string, entityId: string, before: unknown, after: unknown, action = 'update', extra?: Record<string, unknown>) {
  const changes = diff(before, after);
  if (!Object.keys(changes).length && !extra) return changes;
  await audit(prisma, userId, entity, entityId, action, { changes, ...(extra ?? {}) });
  return changes;
}

/** Saves the whole record as it was when it was deleted. */
export async function auditDelete(prisma: AuditDb, userId: string | undefined, entity: string, entityId: string, record: unknown) {
  const snap = plain(record) as Record<string, unknown>;
  for (const k of Object.keys(snap ?? {})) if (SKIP.test(k)) delete snap[k];
  await audit(prisma, userId, entity, entityId, 'delete', { deleted: snap });
}
