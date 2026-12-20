import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { isSqlite } from '../common/db';

/** PostgreSQL adapter, or SQLite for a "file:" DATABASE_URL (local testing). */
export function prismaAdapter(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is not set');
  return isSqlite(url) ? new PrismaBetterSqlite3({ url }) : new PrismaPg({ connectionString: url });
}
