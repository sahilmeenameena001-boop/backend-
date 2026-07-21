import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { createTransport, type Transporter } from 'nodemailer';
import { type Logger } from 'winston';

import { AppConfigService } from '@config/app-config.service';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Transactional email.
 *
 * With no SMTP host configured the service logs messages instead of sending them, so
 * local development needs no mail server and a misconfigured environment cannot
 * silently swallow a password reset — the link appears in the log.
 */
@Injectable()
export class MailService implements OnModuleInit {
  private transporter: Transporter | undefined;

  constructor(
    private readonly config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    const mail = this.config.mail;

    if (!mail.host) {
      this.logger.warn('No MAIL_HOST configured — email will be written to the log only', {
        context: 'MailService',
      });

      return;
    }

    this.transporter = createTransport({
      host: mail.host,
      port: mail.port,
      secure: mail.secure,
      auth: mail.user && mail.password ? { user: mail.user, pass: mail.password } : undefined,
    });
  }

  /**
   * Sends a message.
   *
   * Failures are logged and swallowed rather than propagated. A registration must not
   * fail because the mail provider is briefly unavailable — the account is created and
   * the user can request another verification email. Phase 5 moves delivery onto a
   * BullMQ queue so failures retry instead of being dropped.
   */
  async send(message: MailMessage): Promise<boolean> {
    if (!this.transporter) {
      this.logger.info('Email (not sent — no transport configured)', {
        context: 'MailService',
        to: message.to,
        subject: message.subject,
        body: message.text,
      });

      return false;
    }

    try {
      await this.transporter.sendMail({
        from: this.config.mail.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
      });

      this.logger.info('Email sent', {
        context: 'MailService',
        to: message.to,
        subject: message.subject,
      });

      return true;
    } catch (error) {
      this.logger.error('Email delivery failed', {
        context: 'MailService',
        to: message.to,
        subject: message.subject,
        error: error instanceof Error ? error.message : String(error),
      });

      return false;
    }
  }
}
