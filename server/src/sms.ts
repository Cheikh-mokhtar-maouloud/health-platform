import { Injectable } from '@nestjs/common';
import { config } from './config';

/** لا تضع في أي رسالة تشخيصًا أو اسم دواء. */
@Injectable()
export class SmsSender {
  /** آخر الرسائل، في الوضع التجريبي فقط */
  readonly outbox: { phone: string; text: string; at: string }[] = [];

  constructor() {
    if (!['console', 'twilio'].includes(config.smsProvider)) throw new Error(`Unknown SMS_PROVIDER: ${config.smsProvider}`);
    if (config.production && config.smsProvider === 'console') throw new Error('A real SMS provider is required in production');
    if (config.smsProvider === 'twilio' && !(config.twilio.sid && config.twilio.token && config.twilio.from)) {
      throw new Error('TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM are required');
    }
  }

  async send(phone: string, text: string): Promise<void> {
    if (config.smsProvider === 'twilio') return this.twilio(phone, text);
    if (config.demo) {
      this.outbox.unshift({ phone, text, at: new Date().toISOString() });
      this.outbox.length = Math.min(this.outbox.length, 30);
    } else {
      console.log(`[SMS ${phone}] ${text}`);
    }
  }

  private async twilio(phone: string, text: string) {
    const { sid, token, from } = config.twilio;
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}` },
      body: new URLSearchParams({ To: phone, From: from!, Body: text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Twilio answered ${res.status}`);
  }
}
