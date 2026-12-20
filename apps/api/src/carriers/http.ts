import { CarrierError, CarrierHttp } from './types';

export interface HttpCall {
  method: string;
  url: string;
  status?: number;
  request?: unknown;
  response?: unknown;
  error?: string;
  durationMs: number;
}

/** fetch-based client that records every call so CarriersService can log it. */
export class RecordingHttp implements CarrierHttp {
  readonly calls: HttpCall[] = [];

  constructor(private readonly carrier: string) {}

  async request<T>(opts: Parameters<CarrierHttp['request']>[0]): Promise<{ status: number; data: T }> {
    const started = Date.now();
    const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) };
    let body: string | undefined;
    if (opts.form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(opts.form).toString();
    } else if (opts.body !== undefined) {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
      body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    }
    const call: HttpCall = { method: opts.method, url: opts.url, request: opts.form ?? opts.body, durationMs: 0 };
    this.calls.push(call);
    try {
      const res = await fetch(opts.url, {
        method: opts.method,
        headers,
        body,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      });
      const text = await res.text();
      let data: unknown = text;
      try {
        data = JSON.parse(text);
      } catch {
        /* keep text */
      }
      call.status = res.status;
      call.response = typeof data === 'string' && data.length > 5000 ? data.slice(0, 5000) + '...' : data;
      call.durationMs = Date.now() - started;
      if (!res.ok) throw new CarrierError(`${this.carrier} API returned HTTP ${res.status}`, this.carrier, data);
      return { status: res.status, data: data as T };
    } catch (e) {
      call.durationMs = Date.now() - started;
      call.error = (e as Error).message;
      if (e instanceof CarrierError) throw e;
      throw new CarrierError(`${this.carrier} API call failed: ${(e as Error).message}`, this.carrier);
    }
  }
}
