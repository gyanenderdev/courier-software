'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, can, session, SessionUser } from '@/lib/api';
import { isPortalUser } from '@/lib/portal';
import { isFieldUser } from '@/lib/field';

const NAV: { group: string; items: { href: string; label: string; perm: string }[] }[] = [
  { group: 'Operations', items: [
    { href: '/', label: 'Dashboard', perm: 'awb:view' },
    { href: '/pickups', label: 'Pickups', perm: 'pickup:view' },
    { href: '/shipments/new', label: 'New booking', perm: 'awb:create' },
    { href: '/spot-rates', label: 'Spot rate requests', perm: 'awb:view' },
    { href: '/shipments/import', label: 'Bulk import', perm: 'awb:import' },
    { href: '/shipments', label: 'All AWBs', perm: 'awb:view' },
    { href: '/inscan', label: 'In-scan', perm: 'awb:inscan' },
    { href: '/transfers', label: 'Hub transfers', perm: 'transfer:view' },
    { href: '/customer-manifests', label: 'Customer incoming manifests', perm: 'transfer:view' },
    { href: '/bags', label: 'Bagging', perm: 'manifest:view' },
    { href: '/manifests', label: 'Manifests', perm: 'manifest:view' },
    { href: '/master-events', label: 'Master tracking events', perm: 'tracking:view' },
    { href: '/weight-bags', label: 'Weight bags', perm: 'manifest:view' },
    { href: '/drs', label: 'Delivery (DRS)', perm: 'drs:view' },
    { href: '/field', label: 'Field app (phone)', perm: 'drs:update' },
  ] },
  { group: 'Customs', items: [
    { href: '/customs', label: 'CSB / CBE worklist', perm: 'customs:view' },
    { href: '/customs/batches', label: 'Filing batches', perm: 'customs:view' },
    { href: '/customs/settings', label: 'Customs settings', perm: 'companies:update' },
  ] },
  { group: 'Billing', items: [
    { href: '/invoices', label: 'Invoices', perm: 'invoice:view' },
    { href: '/invoices/layouts', label: 'Custom invoice', perm: 'invoice:view' },
    { href: '/einvoice', label: 'E-invoice (IRN)', perm: 'invoice:view' },
    { href: '/einvoice/settings', label: 'E-invoice settings', perm: 'companies:update' },
    { href: '/rates', label: 'Rate calculator', perm: 'contracts:view' },
    { href: '/contracts', label: 'Rate contracts', perm: 'contracts:view' },
    { href: '/charges', label: 'Charge master', perm: 'contracts:view' },
    { href: '/weight-rules', label: 'Weight rules (CFT)', perm: 'contracts:view' },
    { href: '/fsc', label: 'FSC (fuel surcharge)', perm: 'contracts:view' },
  ] },
  { group: 'CRM', items: [
    { href: '/crm', label: 'CRM dashboard', perm: 'crm:view' },
    { href: '/tickets', label: 'Complaints', perm: 'crm:view' },
    { href: '/inquiries', label: 'Sales inquiries', perm: 'crm:view' },
    { href: '/follow-ups', label: 'Follow-ups', perm: 'crm:view' },
    { href: '/tasks', label: 'Tasks', perm: 'crm:view' },
  ] },
  { group: 'Accounts', items: [
    { href: '/accounts', label: 'Outstanding', perm: 'accounts:view' },
    { href: '/receipts', label: 'Receipts', perm: 'accounts:view' },
    { href: '/refunds', label: 'Refunds', perm: 'accounts:view' },
    { href: '/opening-balances', label: 'Opening balances', perm: 'accounts:view' },
    { href: '/bank-accounts', label: 'Bank accounts & ledger', perm: 'accounts:view' },
    { href: '/bank-transfers', label: 'Bank transfer', perm: 'accounts:view' },
    { href: '/wallet', label: 'Prepaid wallets', perm: 'accounts:view' },
    { href: '/online-payments', label: 'Online payments', perm: 'accounts:view' },
    { href: '/notes', label: 'Credit / debit notes', perm: 'accounts:view' },
    { href: '/purchase', label: 'Vendor bills', perm: 'purchase:view' },
    { href: '/purchase/vendor-costs', label: 'Vendor cost import', perm: 'purchase:import' },
    { href: '/vendor-comparisons', label: 'Weight / charge comparison', perm: 'purchase:view' },
    { href: '/vendor-payments', label: 'Vendor payments', perm: 'purchase:view' },
    { href: '/vendor-notes', label: 'Vendor credit / debit notes', perm: 'purchase:view' },
    { href: '/vendor-outstanding', label: 'Vendor outstanding', perm: 'purchase:view' },
    { href: '/field-cash', label: 'Field cash', perm: 'accounts:view' },
    { href: '/tally', label: 'Tally export', perm: 'accounts:export' },
    { href: '/tally/settings', label: 'Tally ledgers', perm: 'accounts:view' },
  ] },
  { group: 'Reports', items: [
    { href: '/reports', label: 'MIS summary', perm: 'reports:view' },
    { href: '/reports/register', label: 'AWB register', perm: 'reports:view' },
    { href: '/reports/sales', label: 'Sales register', perm: 'reports:view' },
    { href: '/reports/pending', label: 'Pending AWBs', perm: 'reports:view' },
    { href: '/reports/fixed', label: 'All reports (billing, aging, history…)', perm: 'reports:view' },
    { href: '/reports/custom', label: 'Custom reports', perm: 'reports:view' },
    { href: '/reports/builder', label: 'Report builder', perm: 'reports:update' },
  ] },
  { group: 'Alerts', items: [
    { href: '/alerts', label: 'Alert log', perm: 'notifications:view' },
    { href: '/alerts/templates', label: 'Message templates', perm: 'notifications:view' },
  ] },
  { group: 'Masters', items: [
    { href: '/customers', label: 'Customers', perm: 'customers:view' },
    { href: '/address-book', label: 'Address book', perm: 'awb:view' },
    { href: '/pincodes', label: 'Pincodes', perm: 'hubs:view' },
    { href: '/services', label: 'Vendors & services', perm: 'services:view' },
    { href: '/companies', label: 'Companies & invoice ranges', perm: 'companies:view' },
    { href: '/hubs', label: 'Hubs', perm: 'hubs:view' },
    { href: '/masters', label: 'Other masters', perm: 'masters:view' },
    { href: '/users', label: 'Users & roles', perm: 'users:view' },
  ] },
];

export default function Shell({ children, title }: { children: React.ReactNode; title?: string }) {
  const path = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    const u = session.user();
    if (!u || !session.token()) router.replace('/login');
    else if (isPortalUser()) router.replace('/portal');
    else if (isFieldUser()) router.replace('/field');
    else setUser(u);
  }, [router]);

  useEffect(() => {
    if (title) document.title = `${title} · Courier Admin`;
  }, [title]);

  if (!user) return null;
  const active = (href: string) => (href === '/' ? path === '/' : path === href || (path.startsWith(href + '/') && href !== '/shipments' && href !== '/reports' && href !== '/alerts' && href !== '/customs' && href !== '/tally' && href !== '/einvoice' && !(href === '/purchase' && path.startsWith('/purchase/vendor-costs'))) || (href === '/shipments' && /^\/shipments\/(?!new|import)/.test(path)));

  return (
    <div className="shell">
      <nav className="side">
        <div className="brand">Courier Admin</div>
        {NAV.map((g) => {
          const items = g.items.filter((i) => can(i.perm));
          if (!items.length) return null;
          return (
            <div key={g.group}>
              <div className="group">{g.group}</div>
              {items.map((i) => (
                <Link key={i.href} href={i.href} className={active(i.href) ? 'on' : ''}>
                  {i.label}
                </Link>
              ))}
            </div>
          );
        })}
        <div className="who">
          {user.name}
          <br />
          <span className="muted">{user.role}</span>
          <br />
          <button className="link" style={{ color: '#9cc8e8', marginTop: 6 }} onClick={async () => { await api('/auth/logout', { method: 'POST' }).catch(() => undefined); session.clear(); router.replace('/login'); }}>
            Log out
          </button>
        </div>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
