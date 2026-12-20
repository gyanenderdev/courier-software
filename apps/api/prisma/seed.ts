/**
 * Seeds roles, a first Superadmin, and (with --demo) sample masters + rates so
 * the app can be tried end to end. Safe to run more than once.
 *
 *   SEED_ADMIN_EMAIL=you@company.com SEED_ADMIN_PASSWORD='...' npm run db:seed
 *   npm run db:seed -- --demo
 *   npm run db:seed -- --sync-roles   (after an upgrade that adds permissions)
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcryptjs';
import { DEFAULT_ROLES } from '../src/auth/permissions';
import { DEFAULT_CHARGES } from '../src/rates/default-charges';
import { PrismaClient } from '../src/generated/prisma/client';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

async function main() {
  for (const [name, r] of Object.entries(DEFAULT_ROLES)) {
    await prisma.role.upsert({
      where: { name },
      create: { name, description: r.description, permissions: r.permissions, system: true },
      update: {}, // never overwrite roles edited in the app
    });
  }
  // Charge master: add the common charges that are missing (never changes edited ones)
  for (const [i, c] of DEFAULT_CHARGES.entries()) {
    await prisma.chargeMaster.upsert({ where: { code: c.code }, create: { ...c, sortOrder: i }, update: {} });
  }
  // After an upgrade adds new permissions: `npm run db:seed -- --sync-roles`
  // adds the missing default permissions to the built-in roles (never removes any).
  if (process.argv.includes('--sync-roles')) {
    for (const [name, r] of Object.entries(DEFAULT_ROLES)) {
      const role = await prisma.role.findUnique({ where: { name } });
      if (!role?.system) continue;
      const missing = r.permissions.filter((p) => !role.permissions.includes(p));
      if (missing.length) {
        await prisma.role.update({ where: { id: role.id }, data: { permissions: [...role.permissions, ...missing] } });
        console.log(`${name}: +${missing.length} permissions`);
      }
    }
  }
  console.log(`Roles: ${Object.keys(DEFAULT_ROLES).length}`);

  const email = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (email && password) {
    if (password.length < 10) throw new Error('SEED_ADMIN_PASSWORD must be at least 10 characters');
    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'Superadmin' } });
    const exists = await prisma.user.findUnique({ where: { email } });
    if (!exists) {
      await prisma.user.create({ data: { email, name: 'Administrator', roleId: role.id, passwordHash: await bcrypt.hash(password, 12) } });
      console.log(`Created Superadmin ${email}`);
    }
  } else {
    console.log('SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set: no admin user created');
  }

  if (process.argv.includes('--demo')) await demo();
}

async function demo() {
  const company = await prisma.company.upsert({
    where: { code: 'DEMO' },
    create: { code: 'DEMO', name: 'Demo Cargo Pvt Ltd', state: 'Delhi', gstin: '07AAAAA0000A1Z5', address: 'New Delhi' },
    update: {},
  });
  await prisma.invoiceSeries.upsert({
    where: { companyId_prefix: { companyId: company.id, prefix: 'DEMO/26-27/' } },
    create: { companyId: company.id, prefix: 'DEMO/26-27/' },
    update: {},
  });
  const hub = await prisma.hub.upsert({ where: { code: 'DEL' }, create: { code: 'DEL', name: 'Delhi Hub', city: 'New Delhi' }, update: {} });
  await prisma.hub.upsert({ where: { code: 'BOM' }, create: { code: 'BOM', name: 'Mumbai Hub', city: 'Mumbai' }, update: {} });
  const vendors = [
    { code: 'HPL', name: 'HPL Logistics', carrierCode: 'hpl' },
    { code: 'SKYNET', name: 'Skynet Worldwide', carrierCode: 'skynet' },
    { code: 'STARD2D', name: 'Star Door to Door', carrierCode: 'stardoortodoor' },
    { code: 'MOCK', name: 'Mock Carrier (testing)', carrierCode: 'mock' },
  ];
  const v: Record<string, string> = {};
  for (const x of vendors) v[x.code] = (await prisma.vendor.upsert({ where: { code: x.code }, create: x, update: {} })).id;
  const services = [
    { code: 'HPL-FEDEX-IP', name: 'FedEx International Priority (via HPL)', vendorId: v.HPL, credentialProfile: 'HPL', carrierServiceCode: 'FEDEX_IP' },
    { code: 'SKY-AU-SAVER', name: 'Skynet AU Sky Saver', vendorId: v.SKYNET, credentialProfile: 'SKYNET', carrierServiceCode: 'AU_SAVER' },
    { code: 'STAR-UPS-SAVER', name: 'UPS Saver (via Star Door to Door)', vendorId: v.STARD2D, credentialProfile: 'STARD2D', carrierServiceCode: 'UPS_SAVER' },
    { code: 'MOCK-EXP', name: 'Mock Express (testing)', vendorId: v.MOCK, credentialProfile: 'MOCK', carrierServiceCode: 'EXP' },
  ];
  const s: Record<string, string> = {};
  for (const x of services) s[x.code] = (await prisma.service.upsert({ where: { code: x.code }, create: x, update: {} })).id;
  const zone = await prisma.zone.upsert({
    where: { code: 'Z-AUNZ' },
    create: { code: 'Z-AUNZ', name: 'Australia & New Zealand', countries: { create: [{ countryCode: 'AU' }, { countryCode: 'NZ' }] } },
    update: {},
  });
  await prisma.zone.upsert({
    where: { code: 'Z-NA' },
    create: { code: 'Z-NA', name: 'USA & Canada', countries: { create: [{ countryCode: 'US' }, { countryCode: 'CA' }] } },
    update: {},
  });
  const customer = await prisma.customer.upsert({
    where: { code: 'C0001' },
    create: { code: 'C0001', name: 'Demo Exports', state: 'Delhi', city: 'New Delhi', billingCompanyId: company.id, email: 'billing@example.com' },
    update: {},
  });
  for (const svc of Object.values(s)) {
    const vendorId = (await prisma.service.findUniqueOrThrow({ where: { id: svc } })).vendorId;
    await prisma.fuelSurcharge.create({ data: { vendorId, percent: 20, effectiveFrom: new Date('2026-01-01') } }).catch(() => undefined);
    const exists = await prisma.rateContract.findFirst({ where: { serviceId: svc, destZoneId: zone.id } });
    if (exists) continue;
    const slabs = (base: number) => [
      { fromWeight: 0, toWeight: 0.5, type: 'FLAT' as const, rate: base },
      { fromWeight: 0.5, toWeight: 5, type: 'ADDITIONAL' as const, rate: base / 4, step: 0.5 },
      { fromWeight: 5, toWeight: 70, type: 'PER_KG' as const, rate: base / 2 },
    ];
    await prisma.rateContract.create({
      data: { name: 'General tariff', kind: 'CUSTOMER', serviceId: svc, destZoneId: zone.id, effectiveFrom: new Date('2026-01-01'), slabs: { create: slabs(1400) } },
    });
    await prisma.rateContract.create({
      data: { name: 'Vendor rate', kind: 'VENDOR', vendorId, serviceId: svc, destZoneId: zone.id, effectiveFrom: new Date('2026-01-01'), slabs: { create: slabs(1000) } },
    });
  }
  console.log(`Demo data ready: company ${company.code}, hub ${hub.code}, customer ${customer.code}, ${services.length} services`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
