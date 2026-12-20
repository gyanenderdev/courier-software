'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { ErrorBox, useAction } from '@/components/ui';
import { api, session } from '@/lib/api';
import { isFieldUser } from '@/lib/field';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await run(() => api('/auth/login', { body: { email, password } }));
    if (r) {
      session.set(r.accessToken, r.user);
      router.replace(r.user.permissions?.includes('portal:use') ? '/portal' : isFieldUser(r.user.permissions ?? []) ? '/field' : '/');
    }
  }

  return (
    <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
      <form className="panel" onSubmit={submit} style={{ width: 340 }}>
        <h1>Sign in</h1>
        <ErrorBox error={error} />
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus /></label>
        <div style={{ height: 10 }} />
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
        <div style={{ height: 16 }} />
        <button className="primary" disabled={busy} style={{ width: '100%' }}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
