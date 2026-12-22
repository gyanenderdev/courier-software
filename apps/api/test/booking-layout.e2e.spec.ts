/** Booking form layout: sections the company hides on the New booking page. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('booking form layout (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('lists sections, saves hidden ones, checks names and permission', async () => {
    const cat = (await h.api('get', '/shipments/booking-fields')).body;
    expect(cat.hidden).toEqual([]);
    expect(cat.sections).toEqual(expect.arrayContaining(['Customs', 'Other details', 'Shipper / consignee more details', 'Carrier API details']));
    expect((await h.api('put', '/shipments/booking-fields/layout').send({ hidden: ['Nope'] })).status).toBe(400);
    const r = await h.api('put', '/shipments/booking-fields/layout').send({ hidden: ['Customs', 'Carrier API details', 'Customs'] });
    expect(r.status).toBe(200);
    expect(r.body.hidden).toEqual(['Customs', 'Carrier API details']);
    expect((await h.api('get', '/shipments/booking-fields')).body.hidden).toEqual(['Customs', 'Carrier API details']);

    const clerk = await h.userWithRole('Data Entry', 'layout.clerk@test.local');
    expect((await h.api('get', '/shipments/booking-fields', clerk.token)).body.hidden).toEqual(['Customs', 'Carrier API details']);
    expect((await h.api('put', '/shipments/booking-fields/layout', clerk.token).send({ hidden: [] })).status).toBe(403);
    // not a normal master: it does not show in the masters screens
    expect((await h.api('get', '/masters/app-setting')).status).toBe(404);
  });
});
