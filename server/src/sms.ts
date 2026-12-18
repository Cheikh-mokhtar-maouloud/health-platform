import { Injectable } from '@nestjs/common';
import { config } from './config';

/**
 * نقطة ربط شركة الرسائل. عند اختيار الشركة، أضف إرسالها هنا.
 * لا تضع في الرسالة أي معلومة طبية.
 */
@Injectable()
export class SmsSender {
  constructor() {
    if (config.smsProvider !== 'console') throw new Error(`Unknown SMS_PROVIDER: ${config.smsProvider}`);
    if (config.production) throw new Error('A real SMS provider is required in production');
  }

  async send(phone: string, text: string): Promise<void> {
    console.log(`[SMS ${phone}] ${text}`);
  }
}
