/**
 * The API runs on PostgreSQL (server) and on SQLite (local testing on a PC,
 * DATABASE_URL="file:./local.db"). These helpers cover the few places where
 * the two differ.
 */
export const isSqlite = (url = process.env.DATABASE_URL ?? '') => url.startsWith('file:');

/** Case-insensitive `contains`: PostgreSQL needs mode; SQLite LIKE already ignores case. */
export const ci = (): Record<string, never> => (isSqlite() ? {} : ({ mode: 'insensitive' } as unknown as Record<string, never>));

/** Search inside a JSON address by name (path syntax differs between PostgreSQL and SQLite). */
export const jsonNameContains = (field: string, term: string): object[] => [{ [field]: { path: isSqlite() ? '$.name' : ['name'], string_contains: term } }];

/** Customer settings flag such as billing.autoInvoice, for where JSON filters can't run (SQLite). */
export function settingOn(settings: unknown, path: string[]) {
  let v: any = settings;
  for (const k of path) v = v && typeof v === 'object' ? v[k] : undefined;
  return v === true;
}

/** Row lock inside a transaction (PostgreSQL). SQLite writes are already one at a time. */
export async function lockRows(tx: { $executeRawUnsafe: (q: string, ...v: unknown[]) => Promise<number> }, table: 'Shipment' | 'Invoice', ids: string[]) {
  if (!ids.length || isSqlite()) return;
  await tx.$executeRawUnsafe(`SELECT 1 FROM "${table}" WHERE "id" = ANY($1) FOR UPDATE`, ids);
}
