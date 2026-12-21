'use client';

import Link from 'next/link';
import FieldRules from '@/components/FieldRules';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, can, session, SessionUser } from '@/lib/api';
import { isPortalUser } from '@/lib/portal';
import { isFieldUser } from '@/lib/field';

/** Always on top, outside the groups. */
const QUICK = [
  { href: '/', label: 'Dashboard', perm: 'awb:view' },
  { href: '/shipments/new', label: 'New booking', perm: 'awb:create' },
  { href: '/shipments', label: 'All AWBs', perm: 'awb:view' },
];
const OPEN_KEY = 'courier.navOpen';

const NAV: { group: string; items: { href: string; label: string; perm: string }[] }[] = [
  { group: 'AWB entries', items: [
    { href: '/pickups', label: 'Pickups', perm: 'pickup:view' },
    { href: '/spot-rates', label: 'Spot rate requests', perm: 'awb:view' },
    { href: '/shipments/import', label: 'Bulk import', perm: 'awb:import' },
    { href: '/inscan', label: 'In-scan', perm: 'awb:inscan' },
  ] },
  { group: 'Hub operations', items: [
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
    { href: '/audit-log', label: 'Audit log (edit history)', perm: 'audit:view' },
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
    { href: '/api-mapping', label: 'API mapping', perm: 'services:view' },
    { href: '/companies', label: 'Companies & invoice ranges', perm: 'companies:view' },
    { href: '/hubs', label: 'Hubs', perm: 'hubs:view' },
    { href: '/masters', label: 'Other masters', perm: 'masters:view' },
    { href: '/users', label: 'Users & roles', perm: 'users:view' },
  ] },
];

const groupOf = (path: string) => NAV.find((x) => x.items.some((i) => path === i.href || path.startsWith(i.href + '/')))?.group ?? null;
const SCROLL_KEY = 'courier.navScroll';

// The signed-in user, read straight from storage. On a page change inside the app the
// shell renders at once with the menu (no blank frame); only the very first load waits
// for hydration, as the server has no session.
const noop = () => () => undefined;
const userRaw = () => localStorage.getItem('courier.user');
const serverRaw = () => null;
let cached: { raw: string | null; user: SessionUser | null } = { raw: null, user: null };
const parseUser = (raw: string | null) => {
  if (raw !== cached.raw) cached = { raw, user: raw && session.token() ? (JSON.parse(raw) as SessionUser) : null };
  return cached.user;
};

export default function Shell({ children, title }: { children: React.ReactNode; title?: string }) {
  const path = usePathname();
  const router = useRouter();
  const user = parseUser(useSyncExternalStore(noop, userRaw, serverRaw));
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const allowed = !!user && !isPortalUser() && !isFieldUser();

  // Reads storage itself: on a full page load the first render uses the server's
  // empty session, and that must not send a signed-in user to the login page.
  useEffect(() => {
    if (!session.user() || !session.token()) router.replace('/login');
    else if (isPortalUser()) router.replace('/portal');
    else if (isFieldUser()) router.replace('/field');
  }, [router, user]);

  useEffect(() => {
    if (title) document.title = `${title} · Courier Admin`;
  }, [title]);

  // open the group of the page you are on (one group open at a time), from the first frame
  const [openGroup, setOpenGroup] = useState<string | null>(() => groupOf(path) ?? (hydrated ? localStorage.getItem(OPEN_KEY) : null));
  const [q, setQ] = useState('');
  useEffect(() => {
    const g = groupOf(path);
    if (g) setOpenGroup(g);
    else if (openGroup === null) setOpenGroup(localStorage.getItem(OPEN_KEY));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // keep the menu's scroll position across pages, so it doesn't jump to the top
  const side = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = side.current;
    if (!el) return;
    el.scrollTop = Number(sessionStorage.getItem(SCROLL_KEY) ?? 0);
    const save = () => sessionStorage.setItem(SCROLL_KEY, String(el.scrollTop));
    el.addEventListener('scroll', save, { passive: true });
    return () => el.removeEventListener('scroll', save);
  }, [allowed]);

  if (!user || !allowed) return null;
  const active = (href: string) => (href === '/' ? path === '/' : path === href || (path.startsWith(href + '/') && href !== '/shipments' && href !== '/reports' && href !== '/alerts' && href !== '/customs' && href !== '/tally' && href !== '/einvoice' && !(href === '/purchase' && path.startsWith('/purchase/vendor-costs'))) || (href === '/shipments' && /^\/shipments\/(?!new|import)/.test(path)));

  return (
    <div className="shell">
      <nav className="side" ref={side}>
        <div className="brand">Courier Admin</div>
        <input className="nav-search" placeholder="Find a menu…" value={q} onChange={(e) => setQ(e.target.value)} />
        {!q && QUICK.filter((i) => can(i.perm)).map((i) => (
          <Link key={i.href} href={i.href} className={`quick ${active(i.href) ? 'on' : ''}`}>{i.label}</Link>
        ))}
        {NAV.map((g) => {
          const needle = q.trim().toLowerCase();
          const items = g.items.filter((i) => can(i.perm) && (!needle || i.label.toLowerCase().includes(needle) || g.group.toLowerCase().includes(needle)));
          if (!items.length) return null;
          const here = items.some((i) => active(i.href));
          // one group open at a time: the searched ones, else the one picked, else the current page's
          const open = !!needle || openGroup === g.group;
          const toggle = () => {
            const next = openGroup === g.group ? '' : g.group;
            setOpenGroup(next);
            localStorage.setItem(OPEN_KEY, next);
          };
          return (
            <div key={g.group} className={`nav-group${open ? ' open' : ''}${here ? ' here' : ''}`}>
              <button type="button" className="group" onClick={toggle} aria-expanded={open}>
                <span>{g.group}</span><span className="count">{items.length}</span><span className="chev">{open ? '▾' : '▸'}</span>
              </button>
              {open && items.map((i) => (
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
      <FieldRules />
    </div>
  );
}
