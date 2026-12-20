import { CarrierNotConfiguredError, Credentials } from './types';

/**
 * Reads CARRIER_<PROFILE>_* environment variables. Credentials never come from
 * the database or the code, so they can be rotated without a deploy.
 */
export function loadCredentials(
  profile: string,
  required: string[],
  carrier: string,
  env: NodeJS.ProcessEnv = process.env,
): Credentials {
  const prefix = `CARRIER_${profile.toUpperCase()}_`;
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith(prefix) && value) values[key.slice(prefix.length).toLowerCase()] = value;
  }
  const missing = required.filter((r) => !values[r.toLowerCase()]);
  if (missing.length) {
    throw new CarrierNotConfiguredError(
      `Carrier credentials missing: ${missing.map((m) => prefix + m).join(', ')}`,
      carrier,
    );
  }
  return { profile, baseUrl: values['base_url'], values };
}

const SECRET_KEYS = /pass|secret|token|apikey|api_key|authorization|key$/i;

/** Deep-copies a value replacing anything that looks like a secret with "***". */
export function maskSecrets(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => maskSecrets(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) && typeof v !== 'object' ? '***' : maskSecrets(v, depth + 1);
    }
    return out;
  }
  return value;
}
