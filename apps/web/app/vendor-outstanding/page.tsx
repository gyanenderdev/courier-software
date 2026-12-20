'use client';

import Link from 'next/link';
import Shell from '@/components/Shell';
import { ErrorBox, useApi } from '@/components/ui';
import { fmt } from '@/lib/api';

/** ITD Report > Vendor Outstanding: what we owe each vendor (bills + credit notes + opening - payments - debit notes). */
export default function VendorOutstanding() {
  const r = useApi<any>('/vendor-outstanding');
  return (
    <Shell title="Vendor outstanding">
      <h1>Vendor outstanding</h1>
      <ErrorBox error={r.error} />
      <div className="panel">
        <table>
          <thead><tr><th>Vendor code</th><th>Vendor</th><th className="num">Billed (credit)</th><th className="num">Paid / debited</th><th className="num">Payable</th><th /></tr></thead>
          <tbody>
            {(r.data?.rows ?? []).map((x: any) => (
              <tr key={x.vendor.id}>
                <td><b>{x.vendor.code}</b></td><td>{x.vendor.name}</td><td className="num">{fmt.money(x.billed)}</td><td className="num">{fmt.money(x.paid)}</td>
                <td className={`num ${Number(x.payable) < 0 ? 'neg' : ''}`}><b>{fmt.money(x.payable)}</b></td>
                <td><Link href={`/vendor-payments?vendor=${x.vendor.id}`}>Ledger</Link></td>
              </tr>
            ))}
            {r.data && <tr><td colSpan={4}><b>Total payable</b></td><td className="num"><b>{fmt.money(r.data.total)}</b></td><td /></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
