import type { Metadata, Viewport } from 'next';
import { FieldProvider } from '@/components/FieldShell';

export const metadata: Metadata = {
  title: 'Courier Field',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Courier Field', statusBarStyle: 'default' },
  icons: { icon: '/icon-192.png', apple: '/icon-192.png' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0f5c8c' };

export default function FieldLayout({ children }: { children: React.ReactNode }) {
  return <FieldProvider>{children}</FieldProvider>;
}
