import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// DATABASE_URL="file:./local.db" = SQLite for local testing (schema made by prisma/sqlite-schema.mjs,
// tables created with `prisma db push`). Anything else = PostgreSQL with migrations.
const sqlite = (process.env.DATABASE_URL ?? '').startsWith('file:');

export default defineConfig({
  schema: sqlite ? 'prisma/sqlite/schema.prisma' : 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env['DATABASE_URL'] },
});
