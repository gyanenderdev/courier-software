'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { can } from '@/lib/api';

export default function UsersTabs() {
  const path = usePathname();
  const tabs = [
    { href: '/users', label: 'All users', perm: 'users:view' },
    { href: '/users/form', label: 'New user', perm: 'users:create' },
    { href: '/users/roles', label: 'Roles & rights', perm: 'roles:view' },
  ];
  return <div className="tabs">{tabs.filter((t) => can(t.perm)).map((t) => <Link key={t.href} href={t.href} className={path === t.href ? 'on' : ''}>{t.label}</Link>)}</div>;
}
