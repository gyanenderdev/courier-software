'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import CustomerAlerts from '@/components/CustomerAlerts';
import CustomerBilling from '@/components/CustomerBilling';
import PortalLogins from '@/components/PortalLogins';
import CustomerKyc from '@/components/CustomerKyc';
import SettingsForm, { Group } from '@/components/SettingsForm';
import HistoryButton from '@/components/History';
import Shell from '@/components/Shell';
import SwitchGrid from '@/components/SwitchGrid';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

/** ITD Customer master form, split into the same tabs: general, contacts & billing, booking rules, portal, rates, alerts, logins. */
const BASIC = [
  ['code', 'Code *'], ['name', 'Name *'], ['contactPerson', 'Contact person'], ['email', 'Email'], ['phone', 'Phone'],
  ['address', 'Address'], ['city', 'City'], ['state', 'State (for GST)'], ['pincode', 'Pincode'], ['country', 'Country (ISO)'], ['gstin', 'GSTIN'],
  ['pan', 'PAN'], ['iec', 'IEC'], ['adCode', 'AD code (export bank)'], ['lutNo', 'LUT no.'], ['lutValidTill', 'LUT valid till'], ['creditLimit', 'Credit limit'],
] as const;
const TABS = ['General', 'Contacts & billing', 'Booking rules', 'Portal', 'SMS / WhatsApp / email / other', 'Options & schedules', 'Rates & charges', 'Alerts', 'Portal logins'] as const;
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
  const reports = useApi<any[]>(can('reports:view') ? '/report-builder/reports' : null);
  const layouts = useApi<any[]>('/custom-invoices');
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

  const o = (v: string[]) => v.map((x) => ({ value: x, label: x.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) }));
  const CYCLE = o(['MANUALLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'TWICE_A_DAY']);
  const DAY = o(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);
  const TIME = ['06:00', '08:00', '11:00', '14:00', '16:00', '17:00', '19:00', '23:00'].map((x) => ({ value: x, label: x }));
  const REPORTS = (reports.data ?? []).map((r: any) => ({ value: r.id, label: r.name }));
  const LAYOUTS = (layouts.data ?? []).filter((l: any) => l.active).map((l: any) => ({ value: l.code, label: `${l.code} · ${l.name}` }));
  const VENDORS = (vendors.data ?? []).map((v) => ({ value: v.id, label: v.code ?? v.name }));
  const sched = (k: string, title: string, extra: Group['fields'] = [], times = true): Group => ({ title, fields: [
    { k: `${k}.cycle`, label: 'Cycle', options: CYCLE }, ...(times ? [{ k: `${k}.time1`, label: 'Time 1', options: TIME }, { k: `${k}.time2`, label: 'Time 2', options: TIME }] : []), { k: `${k}.day`, label: 'Day', options: DAY }, ...extra,
  ] });
  const OPTIONS: Group[] = [
    { title: 'AWB and weight', fields: [
      { k: 'awbNoPrefix', label: 'AWB no. prefix', hint: 'with "AWB no. auto generate" switch on' }, { k: 'volumetricWtDiscount', label: 'Volumetric wt discount %', type: 'number' },
      { k: 'checkCreditLimitOn', label: 'Check credit limit on', options: o(['BOOKING', 'INSCAN', 'MANIFEST', 'CONNECTION']) },
      { k: 'nonInscanDays', label: 'Non in-scan days', type: 'number' }, { k: 'invoiceCycle', label: 'Invoice cycle', options: o(['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY']) },
      { k: 'customInvoice', label: 'Custom invoice', options: LAYOUTS }, { k: 'pickupVendorId', label: 'Default pickup vendor', options: VENDORS },
    ] },
    { title: 'Carrier API rate markup (portal)', fields: [
      { k: 'fedexPercent', label: 'FedEx %', type: 'number' }, { k: 'fedexMin', label: 'FedEx min', type: 'number' }, { k: 'dhlPercent', label: 'DHL %', type: 'number' }, { k: 'dhlMin', label: 'DHL min', type: 'number' },
      { k: 'upsPercent', label: 'UPS %', type: 'number' }, { k: 'upsMin', label: 'UPS min', type: 'number' }, { k: 'inexpressPercent', label: 'Inexpress %', type: 'number' }, { k: 'inexpressMin', label: 'Inexpress min', type: 'number' },
      { k: 'nimbuspostPercent', label: 'Nimbuspost %', type: 'number' }, { k: 'hyperglobalPercent', label: 'Hyperglobal %', type: 'number' },
    ] },
    { title: 'Attachments and views', fields: [
      { k: 'portalInvoiceView', label: 'Portal invoice grid', options: o(['BOTH', 'EXCEL', 'PDF']) }, { k: 'showInvoice', label: 'Show invoice as', options: o(['BOTH', 'PDF', 'EXCEL']) },
      { k: 'whatsappAttachment', label: 'WhatsApp attachment', options: o(['PDF1', 'PDF2', 'SHIPMENT_INVOICE', 'ESTIMATE']) }, { k: 'ledgerWhatsappAttachment', label: 'Ledger on WhatsApp', options: o(['PDF']) },
      { k: 'outstandingEmailAttachment', label: 'Outstanding email', options: o(['BOTH', 'PDF', 'EXCEL', 'PDF_FLAT']) }, { k: 'invoiceEmailAttachment', label: 'Invoice email', options: o(['BOTH', 'PDF', 'EXCEL', 'PDF_FLAT']) },
      { k: 'shipperBookingAttachment', label: 'Booking email to shipper', options: o(['SHIPPER_COPY', 'BOX_LABEL', 'SHIPMENT_INVOICE']) },
      { k: 'consigneeBookingAttachment', label: 'Booking email to consignee', options: o(['SHIPPER_COPY', 'BOX_LABEL', 'SHIPMENT_INVOICE']) },
      { k: 'customerBookingAttachment', label: 'Booking email to customer', options: o(['SHIPPER_COPY', 'BOX_LABEL', 'SHIPMENT_INVOICE']) },
      { k: 'weightChangePerAwb', label: 'Weight change per AWB', options: o(['BOTH', 'HIGHER', 'LOWER']) }, { k: 'weightChangeDaily', label: 'Weight change daily', options: o(['BOTH', 'HIGHER', 'LOWER']) },
      { k: 'weightChangeTwiceDaily', label: 'Weight change twice daily', options: o(['BOTH', 'HIGHER', 'LOWER']) }, { k: 'yesterdayInscanReportId', label: 'Yesterday in-scan report', options: REPORTS },
    ] },
    { title: 'Place of supply (when different)', fields: [{ k: 'placeOfSupplyName', label: 'Name' }, { k: 'placeOfSupplyState', label: 'State' }, { k: 'placeOfSupplyAddress', label: 'Address', type: 'textarea' }] },
  ];
  const SCHEDULES: Group[] = [
    sched('misEmail', 'MIS email', [{ k: 'misEmail.reportId', label: 'Report', options: REPORTS }, { k: 'misEmail.range', label: 'Shipments', options: o(['MONTHLY', 'LAST_TWO_MONTHS']) }, { k: 'misEmail.onceIfDelivered', label: 'Only once if delivered', type: 'bool' }, { k: 'misEmail.skipIfAllDelivered', label: "Skip if last month's all delivered", type: 'bool' }]),
    sched('outstandingEmail', 'Outstanding email', [{ k: 'outstandingEmail.range', label: 'Range', options: o(['LAST_TWO_MONTHS', 'LAST_MONTH', 'DAYS']) }, { k: 'outstandingEmail.days', label: 'No. of days', type: 'number' }, { k: 'outstandingEmail.ifNegative', label: 'If negative', type: 'bool' }, { k: 'outstandingEmail.ifPositive', label: 'If positive', type: 'bool' }, { k: 'outstandingEmail.ifZero', label: 'If zero', type: 'bool' }]),
    sched('awbLedgerEmail', 'AWB-wise ledger email', [{ k: 'awbLedgerEmail.range', label: 'Range', options: o(['LAST_TWO_MONTHS', 'LAST_MONTH']) }]),
    sched('inventoryEmail', 'Inventory email'),
    sched('outstandingSms', 'Outstanding SMS', [], false), sched('outstandingWhatsapp', 'Outstanding WhatsApp', [], false),
    sched('agingEmail', 'Aging limit email', [], false), sched('agingWhatsapp', 'Aging limit WhatsApp', [], false),
    { title: 'Billing (auto invoice)', fields: [
      { k: 'billing.cycle', label: 'Cycle', options: o(['MANUALLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'FORTNIGHT', 'THRICE_A_MONTH']) },
      { k: 'billing.time', label: 'Time', options: Array.from({ length: 24 }, (_, h) => ({ value: `${String(h).padStart(2, '0')}:00`, label: `${String(h).padStart(2, '0')}:00` })) },
      { k: 'billing.everyWeekday', label: 'Every weekday', type: 'bool' }, { k: 'billing.weekDay', label: 'Week day', options: DAY }, { k: 'billing.monthDay', label: 'Day of month', type: 'number' },
    ] },
  ];

  const customer = form.data?.customer;
  return (
    <Shell title="Customer">
      <div className="cust-head">
        <div className="row"><h1 style={{ margin: 0 }}>{customer ? `${customer.code} · ${customer.name}` : 'New customer'}</h1><div className="spacer" />{customer && <HistoryButton entity="customer" id={customer.id} title={`Customer ${customer.code}`} label="History of changes" />}</div>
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
      {id && tab === 'Portal' && <><div className="panel compact"><SettingsForm groups={PORTAL} value={form.data?.portal ?? null} path={`/customers/${id}/form/portal`} canEdit={can('customers:update')} /></div><CustomerKyc id={id} /></>}
      {id && tab === 'SMS / WhatsApp / email / other' && <div className="panel compact"><SwitchGrid kind="customer" value={form.data?.switches} canEdit={can('customers:update')} save={async (v) => { const r = await api(`/customers/${id}/form/switches`, { method: 'PUT', body: v }); await form.reload(); return r; }} /></div>}
      {id && tab === 'Options & schedules' && (
        <div className="panel compact">
          <SettingsForm groups={OPTIONS} value={form.data?.options ?? null} path={`/customers/${id}/form/options`} canEdit={can('customers:update')} />
          <SettingsForm groups={SCHEDULES} value={form.data?.schedules ?? null} path={`/customers/${id}/form/schedules`} canEdit={can('customers:update')} />
        </div>
      )}
      {id && customer && tab === 'Rates & charges' && <CustomerBilling customer={customer} onClose={() => setTab('General')} />}
      {id && customer && tab === 'Alerts' && <CustomerAlerts customer={customer} onClose={() => setTab('General')} />}
      {id && customer && tab === 'Portal logins' && <PortalLogins customer={customer} onClose={() => setTab('General')} />}
    </Shell>
  );
}
