import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/index.js';
import {
  MAIL_TRANSPORT,
  type MailTransport,
  NoMailTransport,
  SmtpMailTransport,
} from './mail.transport.js';

@Global()
@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [ENV],
      useFactory: (env: Env): MailTransport =>
        env.MAIL_TRANSPORT === 'smtp' && env.SMTP_URL
          ? new SmtpMailTransport(env.SMTP_URL, env.MAIL_FROM)
          : new NoMailTransport(),
    },
  ],
  exports: [MAIL_TRANSPORT],
})
export class MailModule {}
