'use client';

export type Addr = { name: string; company: string; phone: string; email: string; line1: string; line2: string; city: string; state: string; pincode: string; country: string; taxId: string };
export const emptyAddr = (country = ''): Addr => ({ name: '', company: '', phone: '', email: '', line1: '', line2: '', city: '', state: '', pincode: '', country, taxId: '' });
export type BoxRow = { length: string; breadth: string; height: string; weight: string; pcs?: string };
export type ItemRow = { description: string; hsCode: string; quantity: string; unitValue: string };

export function AddressFields({ title, value, onChange, tone }: { title: string; value: Addr; onChange: (a: Addr) => void; tone?: string }) {
  const f = (k: keyof Addr, label: string, props: Record<string, unknown> = {}) => (
    <label>{label}<input value={value[k]} onChange={(e) => onChange({ ...value, [k]: k === 'country' ? e.target.value.toUpperCase() : e.target.value })} {...props} /></label>
  );
  return (
    <div className={tone ? `panel sec ${tone}` : 'panel'}>
      <h2>{title}</h2>
      <div className="addr-grid">
        {f('name', 'Name *', { required: true })}
        {f('company', 'Company')}
        {f('phone', 'Phone *', { required: true })}
        {f('email', 'Email', { type: 'email' })}
        <div className="span2">{f('line1', 'Address line 1 *', { required: true })}</div>
        <div className="span2">{f('line2', 'Address line 2')}</div>
        {f('city', 'City *', { required: true })}
        {f('state', 'State')}
        {f('pincode', 'Pincode / ZIP')}
        {f('country', 'Country *', { required: true, maxLength: 2, minLength: 2, placeholder: 'AU', title: '2-letter country code' })}
        <div className="span2">{f('taxId', 'GSTIN / KYC / VAT no.')}</div>
      </div>
    </div>
  );
}

export const clean = (a: Addr) => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== '')) as Partial<Addr>;


/** Volumetric weight of one box (cm, divisor 5000), for display only. */
export const volKg = (b: BoxRow) => {
  const v = (Number(b.length) || 0) * (Number(b.breadth) || 0) * (Number(b.height) || 0) / 5000;
  return v ? Math.round(v * 100) / 100 : 0;
};
