/** ITD New User form: KYC, leave, service modes, per-user rights on top of the role, exports. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

run('Users: KYC and permission matrix (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let roles: any[];
  let user: any;

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    roles = (await h.api('get', '/roles')).body;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('creates a user with the full ITD form', async () => {
    const role = roles.find((r) => r.name === 'Data Entry');
    const r = await h.api('post', '/users').send({
      email: 'Kyc.User@test.local', name: 'Kyc User', password: 'kyc-password-1', roleId: role.id, phone: '9810000000',
      birthDate: '1990-05-01', joiningDate: '2024-04-01', kycType: 'PAN', kycNo: 'ABCDE1234F', awbServiceTypes: ['SURFACE'],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    user = r.body;
    expect(user).toMatchObject({ email: 'kyc.user@test.local', kycType: 'PAN', kycNo: 'ABCDE1234F', awbServiceTypes: ['SURFACE'], hasKycDoc: false });
    expect(user.passwordHash).toBeUndefined();
    expect((await h.api('post', '/users').send({ email: 'kyc.user@test.local', name: 'x', password: 'kyc-password-1', roleId: role.id })).status).toBe(400);
    expect((await h.api('post', '/users').send({ email: 'bad@test.local', name: 'x', password: 'kyc-password-1', roleId: role.id, extraPermissions: ['nope:view'] })).status).toBe(400);
  });

  it('adds and removes single rights on top of the role', async () => {
    const token = await h.login('kyc.user@test.local', 'kyc-password-1');
    expect((await h.api('get', '/fixed-reports', token)).status).toBe(403); // Data Entry has no reports
    await h.api('patch', `/users/${user.id}`).send({ extraPermissions: ['reports:view'], deniedPermissions: ['awb:create'] });
    expect((await h.api('get', '/fixed-reports', token)).status).toBe(200);
    const me = await h.api('get', '/auth/me', token);
    expect(me.body.permissions).toContain('reports:view');
    expect(me.body.permissions).not.toContain('awb:create');
    expect(me.body.permissions).toContain('awb:view');
    const services = (await h.api('get', '/services')).body;
    const customers = (await h.api('get', '/customers')).body.items;
    const b = await h.api('post', '/shipments', token).send({ customerId: customers[0].id, serviceId: services.find((s: any) => s.code === 'MOCK-EXP').id, shipper: { name: 'A', phone: '9999999999', line1: 'x', city: 'Delhi', pincode: '110020', country: 'IN' }, consignee: { name: 'B', phone: '+61400000000', line1: 'y', city: 'Sydney', pincode: '2000', country: 'AU' }, actualWeight: 1 });
    expect(b.status).toBe(403);
  });

  it('only books allowed service modes', async () => {
    await h.api('patch', `/users/${user.id}`).send({ deniedPermissions: [] });
    const token = await h.login('kyc.user@test.local', 'kyc-password-1');
    const services = (await h.api('get', '/services')).body;
    const air = services.find((s: any) => s.code === 'MOCK-EXP');
    expect(air.mode).toBe('AIR');
    const customers = (await h.api('get', '/customers')).body.items;
    const b = await h.api('post', '/shipments', token).send({ customerId: customers[0].id, serviceId: air.id, shipper: { name: 'A', phone: '9999999999', line1: 'x', city: 'Delhi', pincode: '110020', country: 'IN' }, consignee: { name: 'B', phone: '+61400000000', line1: 'y', city: 'Sydney', pincode: '2000', country: 'AU' }, actualWeight: 1 });
    expect(b.status, JSON.stringify(b.body)).toBe(403);
    expect(b.body.message).toContain('SURFACE');
  });

  it('blocks login while on leave, keeps KYC files, logs logout, exports', async () => {
    const up = await h.api('post', `/users/${user.id}/files/kyc`).attach('file', PNG, 'pan.png');
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect(up.body.hasKycDoc).toBe(true);
    expect((await h.api('get', `/users/${user.id}/files/kyc`)).status).toBe(200);

    const token = await h.login('kyc.user@test.local', 'kyc-password-1');
    expect((await h.api('post', '/auth/logout', token)).status).toBe(201);
    expect((await h.api('get', `/users/${user.id}`)).body.lastLogoutAt).toBeTruthy();

    await h.api('patch', `/users/${user.id}`).send({ onLeave: true });
    expect((await h.api('get', '/auth/me', token)).status).toBe(401);
    const login = await h.api('post', '/auth/login').send({ email: 'kyc.user@test.local', password: 'kyc-password-1' });
    expect(login.status).toBe(401);
    expect((await h.api('get', '/users?status=leave')).body.map((u: any) => u.id)).toContain(user.id);

    const csv = await h.api('get', '/users/export.csv?q=Kyc');
    expect(csv.text).toContain('kyc.user@test.local');
    const perms = await h.api('get', '/users/permissions.csv?q=Kyc');
    expect(perms.text.split('\n')[0]).toContain('reports:view');
  });
});
