import { Logger } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';
import type { Channel } from './templates';

/**
 * Senders for each channel. Which one runs is set in .env only:
 *   NOTIFY_EMAIL_DRIVER    = smtp | log      (SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, NOTIFY_EMAIL_FROM)
 *   NOTIFY_SMS_DRIVER      = msg91 | log     (MSG91_AUTH_KEY; each SMS template needs its DLT-approved MSG91 template id)
 *   NOTIFY_WHATSAPP_DRIVER = meta | log      (WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_LANG; each template needs its approved name)
 * Unset means the channel is off: no messages are queued for it.
 * "log" is test mode: the message is written to the outbox and the server log, nothing leaves the server.
 * Keys and passwords are never stored in the database or shown in the admin.
 */

export interface SendInput {
  to: string; // email, or phone in international digits without "+"
  subject?: string | null;
  body: string;
  params: string[];
  providerTemplateId?: string | null;
}

export class SendError extends Error {
  /** permanent: retrying will not help (bad number, missing template id) */
  constructor(message: string, readonly permanent = false) {
    super(message);
  }
}

export interface Provider {
  name: string;
  testMode: boolean;
  send(input: SendInput): Promise<{ ref: string }>;
}

const logger = new Logger('Alerts');
const TIMEOUT = 15_000;

class LogProvider implements Provider {
  testMode = true;
  constructor(readonly name: string, private readonly channel: Channel) {}
  async send(i: SendInput) {
    logger.log(`[test mode] ${this.channel} to ${i.to}: ${i.subject ? i.subject + ' | ' : ''}${i.body.replace(/\s+/g, ' ').slice(0, 160)}`);
    return { ref: `log-${Date.now()}` };
  }
}

class SmtpProvider implements Provider {
  name = 'smtp';
  testMode = false;
  private readonly mail: Transporter;
  private readonly from: string;
  constructor(env: NodeJS.ProcessEnv) {
    if (!env.SMTP_HOST || !env.NOTIFY_EMAIL_FROM) throw new Error('SMTP_HOST and NOTIFY_EMAIL_FROM are required for NOTIFY_EMAIL_DRIVER=smtp');
    this.from = env.NOTIFY_EMAIL_FROM;
    this.mail = createTransport({
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT ?? 587),
      secure: env.SMTP_SECURE === 'true',
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? '' } : undefined,
      connectionTimeout: TIMEOUT,
    });
  }
  async send(i: SendInput) {
    try {
      const r = await this.mail.sendMail({ from: this.from, replyTo: process.env.NOTIFY_EMAIL_REPLY_TO || undefined, to: i.to, subject: i.subject ?? '', text: i.body });
      return { ref: r.messageId };
    } catch (e: any) {
      // 5xx from the mail server means the address is refused.
      throw new SendError(`Email failed: ${e?.response ?? e?.message ?? e}`, typeof e?.responseCode === 'number' && e.responseCode >= 500);
    }
  }
}

/** MSG91 Flow API (India, DLT). Draft: confirm variable names with your MSG91 templates (VAR1, VAR2... in body order). */
class Msg91Provider implements Provider {
  name = 'msg91';
  testMode = false;
  constructor(private readonly env: NodeJS.ProcessEnv) {
    if (!env.MSG91_AUTH_KEY) throw new Error('MSG91_AUTH_KEY is required for NOTIFY_SMS_DRIVER=msg91');
  }
  async send(i: SendInput) {
    if (!i.providerTemplateId) throw new SendError('SMS template has no MSG91 / DLT template id', true);
    if (!i.to.startsWith('91')) throw new SendError('SMS goes only to Indian mobile numbers', true);
    const vars = Object.fromEntries(i.params.map((v, n) => [`VAR${n + 1}`, v]));
    const res = await fetch(`${this.env.MSG91_BASE_URL ?? 'https://control.msg91.com'}/api/v5/flow`, {
      method: 'POST',
      headers: { authkey: this.env.MSG91_AUTH_KEY!, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ template_id: i.providerTemplateId, short_url: '0', recipients: [{ mobiles: i.to, ...vars }] }),
      signal: AbortSignal.timeout(TIMEOUT),
    }).catch((e) => { throw new SendError(`SMS provider not reachable: ${e.message}`); });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || body.type === 'error') throw new SendError(`SMS failed (${res.status}): ${body.message ?? 'unknown error'}`, res.status >= 400 && res.status < 500 && res.status !== 429);
    return { ref: String(body.message ?? body.request_id ?? 'msg91') };
  }
}

/** WhatsApp Cloud API (Meta). Only approved templates can start a conversation. */
class MetaWhatsAppProvider implements Provider {
  name = 'meta';
  testMode = false;
  constructor(private readonly env: NodeJS.ProcessEnv) {
    if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) throw new Error('WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID are required for NOTIFY_WHATSAPP_DRIVER=meta');
  }
  async send(i: SendInput) {
    if (!i.providerTemplateId) throw new SendError('WhatsApp template has no approved template name', true);
    const base = this.env.WHATSAPP_BASE_URL ?? 'https://graph.facebook.com/v21.0';
    const res = await fetch(`${base}/${this.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: i.to,
        type: 'template',
        template: {
          name: i.providerTemplateId,
          language: { code: this.env.WHATSAPP_LANG ?? 'en' },
          components: i.params.length ? [{ type: 'body', parameters: i.params.map((text) => ({ type: 'text', text: text || '-' })) }] : [],
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    }).catch((e) => { throw new SendError(`WhatsApp not reachable: ${e.message}`); });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new SendError(`WhatsApp failed (${res.status}): ${body.error?.message ?? 'unknown error'}`, res.status >= 400 && res.status < 500 && res.status !== 429);
    return { ref: String(body.messages?.[0]?.id ?? 'whatsapp') };
  }
}

/** Builds the configured sender per channel; a channel without a driver is left out (off). */
export function providersFromEnv(env: NodeJS.ProcessEnv = process.env): Partial<Record<Channel, Provider>> {
  const out: Partial<Record<Channel, Provider>> = {};
  const pick = (channel: Channel, driver: string | undefined, real: Record<string, () => Provider>) => {
    if (!driver || driver === 'off') return;
    if (driver === 'log') out[channel] = new LogProvider('log', channel);
    else if (real[driver]) out[channel] = real[driver]();
    else throw new Error(`Unknown alert driver "${driver}" for ${channel}`);
  };
  pick('EMAIL', env.NOTIFY_EMAIL_DRIVER, { smtp: () => new SmtpProvider(env) });
  pick('SMS', env.NOTIFY_SMS_DRIVER, { msg91: () => new Msg91Provider(env) });
  pick('WHATSAPP', env.NOTIFY_WHATSAPP_DRIVER, { meta: () => new MetaWhatsAppProvider(env) });
  return out;
}
