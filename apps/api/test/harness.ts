import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { Client } from 'pg';
import request from 'supertest';

export const TEST_DB = process.env.TEST_DATABASE_URL;

/**
 * Empties the *_test database, seeds demo data and boots the API in-process.
 * Refuses any database whose name doesn't end in _test.
 */
export async function bootTestApp() {
  const DB = TEST_DB!;
  process.env.DATABASE_URL = DB;
  process.env.JWT_SECRET = 'test-secret-test-secret';
  process.env.CARRIER_MOCK_ENABLED = 'true';
  process.env.TRACKING_POLL_MINUTES = '0';
  process.env.NOTIFY_WORKER = 'false';
  process.env.AUTO_INVOICE_WORKER = 'false';
  process.env.UPLOAD_DIR = process.env.UPLOAD_DIR ?? '/tmp/courier-test-uploads';
  const env = { ...process.env, DATABASE_URL: DB, SEED_ADMIN_EMAIL: 'admin@test.local', SEED_ADMIN_PASSWORD: 'admin-password-1' };
  if (DB.startsWith('file:')) {
    // SQLite (local testing): a fresh file per run, tables from the schema
    const file = DB.slice('file:'.length);
    if (!/_test\.db$/.test(file)) throw new Error(`TEST_DATABASE_URL must point at a *_test.db file (got ${file})`);
    rmSync(file, { force: true });
    execSync('node prisma/sqlite-schema.mjs && npx prisma db push', { env, stdio: 'pipe' });
  } else {
    const dbName = new URL(DB).pathname.slice(1);
    if (!dbName.endsWith('_test')) throw new Error(`TEST_DATABASE_URL must point at a *_test database (got ${dbName})`);
    execSync('npx prisma migrate deploy', { env, stdio: 'pipe' });
    const pg = new Client({ connectionString: DB });
    await pg.connect();
    const { rows } = await pg.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`);
    await pg.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} CASCADE`);
    await pg.end();
  }
  execSync('npx tsx prisma/seed.ts --demo', { env, stdio: 'pipe' });

  const { AppModule } = await import('../src/app.module');
  const { PrismaErrorFilter } = await import('../src/common/prisma-error.filter');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app: INestApplication = mod.createNestApplication({ rawBody: true });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new PrismaErrorFilter());
  await app.init();
  const http = request(app.getHttpServer());

  const login = async (email: string, password: string) => {
    const r = await http.post('/api/auth/login').send({ email, password });
    if (r.status !== 201) throw new Error(`login failed for ${email}: ${r.status}`);
    return r.body.accessToken as string;
  };
  const admin = await login('admin@test.local', 'admin-password-1');
  const api = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, token = admin) =>
    (http as any)[method](`/api${path}`).set('Authorization', `Bearer ${token}`);

  /** Creates a user with a built-in role and returns their token. */
  const userWithRole = async (roleName: string, email: string, extra: Record<string, unknown> = {}) => {
    const roles = await api('get', '/roles');
    const role = roles.body.find((r: any) => r.name === roleName);
    const password = 'user-password-123';
    const u = await api('post', '/users').send({ email, name: roleName, password, roleId: role.id, ...extra });
    if (u.status !== 201) throw new Error(`user create failed: ${JSON.stringify(u.body)}`);
    return { id: u.body.id as string, token: await login(email, password) };
  };

  return { app, http, api, admin, login, userWithRole };
}
