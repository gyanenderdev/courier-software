'use client';

import EntryPage, { date, money } from '@/components/EntryPage';
import { useApi } from '@/components/ui';
import { can } from '@/lib/api';

/** ITD Accounts > Bank Transfer. */
export default function BankTransfers() {
  const banks = useApi<any[]>('/bank-accounts');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const acc = (banks.data ?? []).filter((b) => b.active).map((b) => ({ value: b.id, label: `${b.companyCode} · ${b.name} ${b.accountNo}` }));
  const name = (id: string) => { const b = banks.data?.find((x) => x.id === id); return b ? `${b.name} ${b.accountNo}` : ''; };
  return (
    <EntryPage
      title="Bank transfer" path="/bank-transfers" perm="accounts"
      fields={[
        { key: 'companyId', label: 'Company', type: 'select', required: true, options: (companies.data ?? []).map((c) => ({ value: c.id, label: c.code })) },
        { key: 'fromAccountId', label: 'From account', type: 'select', required: true, options: acc },
        { key: 'toAccountId', label: 'Send to account', type: 'select', required: true, options: acc },
        { key: 'amount', label: 'Amount', type: 'number', required: true },
        { key: 'transferDate', label: 'Date', type: 'date', required: true },
        { key: 'notes', label: 'Particulars' },
      ]}
      cols={[
        { label: 'No.', value: (r) => r.transferNo }, { label: 'Date', value: (r) => date(r.transferDate) },
        { label: 'From', value: (r) => name(r.fromAccountId) }, { label: 'To', value: (r) => name(r.toAccountId) },
        { label: 'Amount', value: (r) => money(r.amount), num: true }, { label: 'Particulars', value: (r) => r.notes ?? '' },
      ]}
    />
  );
}
