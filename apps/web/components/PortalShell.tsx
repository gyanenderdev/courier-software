'use client';

import Link from 'next/link';
import FieldRules from '@/components/FieldRules';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, session, SessionUser } from '@/lib/api';
import { isPortalUser } from '@/lib/portal';

/** `need` = switch on the customer form's Portal tab that opens the page. */
const NAV: { href: string; label: string; need?: string }[] = [
  { href: '/portal', label: 'Dashboard' },
  { href: '/portal/book', label: 'Book shipment', need: 'allowBooking' },
  { href: '/portal/shipments', label: 'My shipments' },
  { href: '/portal/pickups', label: 'Pickups', need: 'allowPickupRequest' },
  { href: '/portal/manifests', label: 'Handover manifests', need: 'allowBooking' },
  { href: '/portal/spot-rates', label: 'Spot rates', need: 'allowSpotRate' },
  { href: '/portal/invoices', label: 'Invoices & ledger', need: 'showInvoices' },
  { href: '/portal/reports', label: 'Reports' },
  { href: '/portal/wallet', label: 'Wallet' },
  { href: '/portal/complaints', label: 'Complaints' },
  { href: '/portal/kyc', label: 'KYC' },
];

/** Layout for customer logins. Staff who open /portal are sent back to the admin. */
export default function PortalShell({ children, title }: { children: React.ReactNode; title?: string }) {
  const path = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [features, setFeatures] = useState<Record<string, boolean> | null>(null);

  useEffect(() => {
    const u = session.user();
    if (!u || !session.token()) router.replace('/login');
    else if (!isPortalUser()) router.replace('/');
    else {
      setUser(u);
      const load = () => api<any>('/portal/me').then((m) => {
        setFeatures(m.features ?? null);
        // Switch "Show KYC page in customer portal after login": KYC first, until it is submitted.
        if (m.kycRequired && window.location.pathname !== '/portal/kyc') router.replace('/portal/kyc');
      }).catch(() => setFeatures(null));
      void load();
      window.addEventListener('portal-me-changed', load);
      return () => window.removeEventListener('portal-me-changed', load);
    }
  }, [router]);

  useEffect(() => {
    if (title) document.title = `${title} · Customer portal`;
  }, [title]);

  if (!user) return null;
  const active = (href: string) => (href === '/portal' ? path === href : path === href || path.startsWith(href + '/'));

  return (
    <div className="shell portal">
      <nav className="side">
        <div className="brand">Customer portal</div>
        {NAV.filter((i) => !i.need || !features || features[i.need] !== false).map((i) => (
          <Link key={i.href} href={i.href} className={active(i.href) ? 'on' : ''}>{i.label}</Link>
        ))}
        <div className="who">
          {user.name}
          <br />
          <span className="muted">{user.email}</span>
          <br />
          <button className="link" style={{ color: '#9cc8e8', marginTop: 6 }} onClick={() => { session.clear(); router.replace('/login'); }}>
            Log out
          </button>
        </div>
      </nav>
      <main className="main">{children}</main>
      <FieldRules />
    </div>
  );
}
