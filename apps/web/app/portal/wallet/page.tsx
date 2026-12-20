'use client';

import PortalShell from '@/components/PortalShell';
import WalletStatement from '@/components/WalletStatement';

export default function PortalWallet() {
  return (
    <PortalShell title="Wallet">
      <h1>Wallet</h1>
      <p className="muted" style={{ marginTop: -6 }}>Bookings are paid from this balance. To add money, pay us by UPI / NEFT and share the UTR; we add it the same day.</p>
      <WalletStatement base="/portal/wallet" csv="/portal/wallet/statement.csv" />
    </PortalShell>
  );
}
