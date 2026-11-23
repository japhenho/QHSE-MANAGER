import { Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  /** Plain text only: readable on any device, no remote content, nothing to sanitise. */
  text: string;
}

/**
 * Where e-mails go. The application only knows this port; the provider is chosen by
 * configuration (decision D-03 still open: no provider is assumed).
 */
export interface MailTransport {
  /** False when nothing is actually delivered: links are then given to the administrator. */
  readonly delivers: boolean;
  send(message: MailMessage): Promise<void>;
}

export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

/** No provider configured: nothing is sent. The caller hands the link over instead. */
export class NoMailTransport implements MailTransport {
  readonly delivers = false;
  private readonly logger = new Logger('Mail');

  async send(message: MailMessage): Promise<void> {
    // The recipient and subject are not secrets; the body (which holds a link) is never logged.
    this.logger.warn(
      { to: message.to, subject: message.subject },
      'No e-mail transport configured: not sent',
    );
  }
}

/** Any SMTP relay, configured by URL (`smtps://user:pass@host:465`). */
export class SmtpMailTransport implements MailTransport {
  readonly delivers = true;
  private readonly transporter: Transporter;

  constructor(
    url: string,
    private readonly from: string,
  ) {
    this.transporter = nodemailer.createTransport(url);
  }

  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({ from: this.from, ...message });
  }
}

/** Keeps messages in memory instead of sending them. Tests only. */
export class CaptureMailTransport implements MailTransport {
  readonly delivers = true;
  readonly outbox: MailMessage[] = [];

  async send(message: MailMessage): Promise<void> {
    this.outbox.push(message);
  }

  /** Last message sent to an address. */
  lastTo(address: string): MailMessage | undefined {
    return this.outbox.filter((message) => message.to === address).at(-1);
  }
}
