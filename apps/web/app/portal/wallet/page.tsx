'use client';

import { useState } from 'react';
import AddMoney from '@/components/AddMoney';
import PortalShell from '@/components/PortalShell';
import WalletStatement from '@/components/WalletStatement';

export default function PortalWallet() {
  const [k, setK] = useState(0);
  return (
    <PortalShell title="Wallet">
      <h1>Wallet</h1>
      <p className="muted" style={{ marginTop: -6 }}>Bookings are paid from this balance.</p>
      <AddMoney onPaid={() => setK((x) => x + 1)} />
      <WalletStatement base="/portal/wallet" csv="/portal/wallet/statement.csv" reloadKey={k} />
    </PortalShell>
  );
}
