'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import CustomerAlerts from '@/components/CustomerAlerts';
import CustomerBilling from '@/components/CustomerBilling';
import PortalLogins from '@/components/PortalLogins';
import SettingsForm, { Group } from '@/components/SettingsForm';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

/** ITD Customer master form, split into the same tabs: general, contacts & billing, booking rules, portal, rates, alerts, logins. */
const BASIC = [
  ['code', 'Code *'], ['name', 'Name *'], ['contactPerson', 'Contact person'], ['email', 'Email'], ['phone', 'Phone'],
  ['address', 'Address'], ['city', 'City'], ['state', 'State (for GST)'], ['pincode', 'Pincode'], ['country', 'Country (ISO)'], ['gstin', 'GSTIN'],
  ['pan', 'PAN'], ['iec', 'IEC'], ['adCode', 'AD code (export bank)'], ['lutNo', 'LUT no.'], ['lutValidTill', 'LUT valid till'], ['creditLimit', 'Credit limit'],
] as const;
const TABS = ['General', 'Contacts & billing', 'Booking rules', 'Portal', 'Rates & charges', 'Alerts', 'Portal logins'] as const;
type Tab = (typeof TABS)[number];

export default function CustomerForm() {
  const router = useRouter();
  const [id, setId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('General');
  useEffect(() => { setId(new URLSearchParams(window.location.search).get('id')); }, []);
  const form = useApi<any>(id ? `/customers/${id}/form` : null);
  const hubs = useApi<any[]>('/hubs');
  const staff = useApi<any[]>(can('awb:view') ? '/staff' : null);
  const vendors = useApi<any[]>(can('services:view') ? '/vendors' : null);
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const parents = useApi<{ items: any[] }>('/customers?pageSize=500');
  const [f, setF] = useState<Record<string, string>>({});
  const act = useAction();
  const edit = can(id ? 'customers:update' : 'customers:create');

  useEffect(() => {
    const c = form.data?.customer;
    if (c) setF(Object.fromEntries(Object.entries(c).filter(([, v]) => typeof v !== 'object' || v === null).map(([k, v]) => [k, v === null ? '' : String(v)])) as any);
  }, [form.data]);

  const opts = useMemo(() => ({
    hubs: (hubs.data ?? []).map((h) => ({ value: h.id, label: `${h.code} · ${h.name}` })),
    staff: (staff.data ?? []).map((u) => ({ value: u.id, label: `${u.name} (${u.role?.name ?? ''})` })),
    services: (vendors.data ?? []).flatMap((v) => v.services.map((s: any) => ({ value: s.id, label: `${s.code} · ${s.name}` }))),
    parents: (parents.data?.items ?? []).filter((c) => c.id !== id).map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` })),
  }), [hubs.data, staff.data, vendors.data, parents.data, id]);

  async function saveBasic(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {};
    for (const [k] of BASIC) body[k] = f[k] === '' || f[k] === undefined ? null : f[k];
    body.creditLimit = Number(f.creditLimit || 0);
    if (typeof body.lutValidTill === 'string') body.lutValidTill = (body.lutValidTill as string).slice(0, 10);
    if (!body.country) delete body.country;
    body.billingCompanyId = f.billingCompanyId || null;
    body.active = f.active !== 'false';
    const r: any = await act.run(() => (id ? api(`/customers/${id}`, { method: 'PATCH', body }) : api('/customers', { body })));
    if (!r) return;
    if (!id) { router.replace(`/customers/form?id=${r.id}`); setId(r.id); } else await form.reload();
  }

  const MAIN: Group[] = [{ title: 'Account', fields: [
    { k: 'accountCode', label: 'Account code' },
    { k: 'customerType', label: 'Customer type', options: ['Corporate', 'Retail', 'Franchise', 'Agent', 'E-commerce'].map((x) => ({ value: x, label: x })) },
    { k: 'customerCategory', label: 'Category', options: ['A', 'B', 'C', 'Key account'].map((x) => ({ value: x, label: x })) },
    { k: 'parentCustomerId', label: 'Parent customer', options: opts.parents },
    { k: 'originHubId', label: 'Origin hub', options: opts.hubs },
    { k: 'salesmanId', label: 'Salesman', options: opts.staff, hint: 'Filled on every new AWB' },
    { k: 'currency', label: 'Currency', hint: '3 letters, e.g. INR' },
  ] }];
  const PROFILE: Group[] = [
    { title: 'Emails & phone', fields: [
      { k: 'phone2', label: 'Phone 2' }, { k: 'dialCode', label: 'Dial code' },
      { k: 'billingEmail', label: 'Billing email', hint: 'Bills go here; comma for many' }, { k: 'operationEmail', label: 'Operation email' },
      { k: 'misEmail', label: 'MIS email' }, { k: 'misCc', label: 'MIS CC' }, { k: 'inventoryEmail', label: 'Inventory email' }, { k: 'inventoryCc', label: 'Inventory CC' },
    ] },
    { title: 'Bill to / ship to', fields: [
      { k: 'billToAddress', label: 'Bill to address', type: 'textarea' }, { k: 'shipToAddress', label: 'Ship to address', type: 'textarea' },
      { k: 'differentShipTo', label: 'Ship to differs from bill to', type: 'bool' }, { k: 'placeOfSupply', label: 'Place of supply' },
      { k: 'invoiceHead', label: 'Invoice head' }, { k: 'mailerHead', label: 'Mailer head' },
      { k: 'paymentType', label: 'Payment type', options: ['Credit', 'Cash', 'Advance', 'To pay'].map((x) => ({ value: x, label: x })) },
      { k: 'poNumber', label: 'PO number' }, { k: 'eoriNumber', label: 'EORI no.' }, { k: 'iecBranchCode', label: 'IEC branch code' },
    ] },
    { title: 'People', fields: [
      { k: 'salesman2Id', label: 'Salesman 2', options: opts.staff }, { k: 'salesman3Id', label: 'Salesman 3', options: opts.staff },
      { k: 'csPersonId', label: 'CS person', options: opts.staff }, { k: 'billingPersonId', label: 'Billing person', options: opts.staff },
    ] },
    { title: 'Bank, TDS & deposit', fields: [
      { k: 'bankAccountNo', label: 'Bank account no.' }, { k: 'bankIfsc', label: 'IFSC' }, { k: 'tdsPercent', label: 'TDS %', type: 'number' }, { k: 'depositAmount', label: 'Deposit amount', type: 'number' },
      { k: 'instructions', label: 'Instructions', type: 'textarea' },
    ] },
  ];
  const BOOKING: Group[] = [
    { title: 'Checked on every new AWB', fields: [
      { k: 'allowedServiceIds', label: 'Allowed services', multi: true, options: opts.services, hint: 'none ticked = all services' },
      { k: 'defaultServiceId', label: 'Default service', options: opts.services },
      { k: 'defaultProductCode', label: 'Default product code' },
      { k: 'defaultPaymentMode', label: 'Default payment mode', options: ['CREDIT', 'CASH', 'TOPAY', 'WALLET'].map((x) => ({ value: x, label: x })) },
      { k: 'maxDeclaredValue', label: 'Max declared value', type: 'number', hint: 'empty = no limit' },
      { k: 'requireReferenceNo', label: 'Reference no. required', type: 'bool' },
      { k: 'requireContents', label: 'Contents required', type: 'bool' },
      { k: 'blockDox', label: 'Block document (DOX) bookings', type: 'bool' },
    ] },
  ];
  const PORTAL: Group[] = [
    { title: 'What the customer sees in the portal', fields: [
      { k: 'allowBooking', label: 'Can book AWBs', type: 'bool' }, { k: 'allowPickupRequest', label: 'Can request pickups', type: 'bool' },
      { k: 'allowSpotRate', label: 'Can ask spot rates', type: 'bool' }, { k: 'showRates', label: 'Show rates', type: 'bool' },
      { k: 'showInvoices', label: 'Show invoices', type: 'bool' }, { k: 'showForwardingNo', label: 'Show forwarding no.', type: 'bool' },
      { k: 'pickupHubId', label: 'Pickup hub', options: opts.hubs },
    ] },
  ];

  const customer = form.data?.customer;
  return (
    <Shell title="Customer">
      <div className="cust-head">
        <h1>{customer ? `${customer.code} · ${customer.name}` : 'New customer'}</h1>
        <div className="spacer" />
        <Link href="/customers">← All customers</Link>
      </div>
      <ErrorBox error={form.error} />
      <div className="tabs-inline">
        {TABS.map((t) => <button key={t} type="button" className={tab === t ? 'on' : ''} disabled={!id && t !== 'General'} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      {tab === 'General' && (
        <div className="panel compact">
          <form className="sf" onSubmit={saveBasic}>
            <fieldset disabled={!edit}>
              <legend>Basic details</legend>
              <div className="form-grid">
                {BASIC.map(([k, label]) => (
                  <label key={k}>{label}<input type={k === 'lutValidTill' ? 'date' : k === 'creditLimit' ? 'number' : 'text'} value={k === 'lutValidTill' ? (f[k] ?? '').slice(0, 10) : (f[k] ?? '')} required={label.endsWith('*')} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
                ))}
                <label>Billing company<select value={f.billingCompanyId ?? ''} onChange={(e) => setF({ ...f, billingCompanyId: e.target.value })}><option value="">–</option>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
                <label>Status<select value={f.active === 'false' ? 'false' : 'true'} onChange={(e) => setF({ ...f, active: e.target.value })}><option value="true">Active</option><option value="false">Inactive</option></select></label>
              </div>
            </fieldset>
            <ErrorBox error={act.error} />
            {edit && <div className="row"><div className="spacer" /><button className="primary" disabled={act.busy}>{id ? 'Save basic details' : 'Create customer'}</button></div>}
          </form>
          {id && <SettingsForm groups={MAIN} value={form.data?.main ?? null} path={`/customers/${id}/form/main`} canEdit={can('customers:update')} />}
        </div>
      )}
      {id && tab === 'Contacts & billing' && <div className="panel compact"><SettingsForm groups={PROFILE} value={form.data?.profile ?? null} path={`/customers/${id}/form/profile`} canEdit={can('customers:update')} /></div>}
      {id && tab === 'Booking rules' && <div className="panel compact"><SettingsForm groups={BOOKING} value={form.data?.booking ?? null} path={`/customers/${id}/form/booking`} canEdit={can('customers:update')} /></div>}
      {id && tab === 'Portal' && <div className="panel compact"><SettingsForm groups={PORTAL} value={form.data?.portal ?? null} path={`/customers/${id}/form/portal`} canEdit={can('customers:update')} /></div>}
      {id && customer && tab === 'Rates & charges' && <CustomerBilling customer={customer} onClose={() => setTab('General')} />}
      {id && customer && tab === 'Alerts' && <CustomerAlerts customer={customer} onClose={() => setTab('General')} />}
      {id && customer && tab === 'Portal logins' && <PortalLogins customer={customer} onClose={() => setTab('General')} />}
    </Shell>
  );
}
