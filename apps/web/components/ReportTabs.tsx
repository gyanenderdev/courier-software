'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { can } from '@/lib/api';

const TABS = [
  { href: '/reports', label: 'MIS summary', perm: 'reports:view' },
  { href: '/reports/register', label: 'AWB register', perm: 'reports:view' },
  { href: '/reports/sales', label: 'Sales register', perm: 'reports:view' },
  { href: '/reports/pending', label: 'Pending AWBs', perm: 'reports:view' },
  { href: '/reports/deleted', label: 'Cancelled / deleted', perm: 'reports:view' },
  { href: '/reports/awb-profit', label: 'AWB-wise profit', perm: 'reports:profitability' },
  { href: '/reports/weight-difference', label: 'Weight difference', perm: 'purchase:view' },
  { href: '/reports/purchase-unbilled', label: 'Purchase unbilled', perm: 'purchase:view' },
  { href: '/accounts', label: 'Outstanding', perm: 'accounts:view' },
];

export default function ReportTabs() {
  const path = usePathname();
  return (
    <div className="tabs">
      {TABS.filter((t) => can(t.perm)).map((t) => <Link key={t.href} href={t.href} className={path === t.href ? 'on' : ''}>{t.label}</Link>)}
    </div>
  );
}
