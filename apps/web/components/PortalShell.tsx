'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { session, SessionUser } from '@/lib/api';
import { isPortalUser } from '@/lib/portal';

const NAV = [
  { href: '/portal', label: 'Dashboard' },
  { href: '/portal/book', label: 'Book shipment' },
  { href: '/portal/shipments', label: 'My shipments' },
  { href: '/portal/pickups', label: 'Pickups' },
  { href: '/portal/spot-rates', label: 'Spot rates' },
  { href: '/portal/invoices', label: 'Invoices & ledger' },
  { href: '/portal/reports', label: 'Reports' },
  { href: '/portal/wallet', label: 'Wallet' },
  { href: '/portal/complaints', label: 'Complaints' },
];

/** Layout for customer logins. Staff who open /portal are sent back to the admin. */
export default function PortalShell({ children, title }: { children: React.ReactNode; title?: string }) {
  const path = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    const u = session.user();
    if (!u || !session.token()) router.replace('/login');
    else if (!isPortalUser()) router.replace('/');
    else setUser(u);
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
        {NAV.map((i) => (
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
    </div>
  );
}
