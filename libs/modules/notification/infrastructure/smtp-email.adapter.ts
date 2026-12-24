import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { EmailMessage, EmailSendResult, IEmailAdapter } from '../domain';

@Injectable()
export class SmtpEmailAdapter implements IEmailAdapter {
  private readonly logger = new Logger(SmtpEmailAdapter.name);

  constructor(@Optional() private readonly config?: ConfigService) {}

  public async sendMail(message: EmailMessage): Promise<EmailSendResult> {
    const host = (
      this.config?.get<string>('SMTP_HOST') ??
      process.env.SMTP_HOST ??
      ''
    ).trim();

    if (!host) {
      this.logger.log(
        JSON.stringify({
          event: 'EMAIL_SKIPPED_NO_SMTP_HOST',
          to: message.to,
          subject: message.subject,
        }),
      );
      return {
        sent: false,
        skipped: true,
        reason: 'Chưa cấu hình SMTP_HOST — đã bỏ qua gửi email an toàn (Cloud fallback).',
      };
    }

    const port = Number(
      this.config?.get<string>('SMTP_PORT') ?? process.env.SMTP_PORT ?? '1025',
    );
    const user = (
      this.config?.get<string>('SMTP_USER') ??
      process.env.SMTP_USER ??
      ''
    ).trim();
    const pass = (
      this.config?.get<string>('SMTP_PASS') ??
      process.env.SMTP_PASS ??
      ''
    ).trim();
    const from = (
      this.config?.get<string>('SMTP_FROM') ??
      process.env.SMTP_FROM ??
      'UniLMS ICTU <no-reply@ictu.edu.vn>'
    ).trim();

    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: user ? { user, pass } : undefined,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 5000,
      });

      const info = await transporter.sendMail({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });

      this.logger.log(
        JSON.stringify({
          event: 'EMAIL_SENT',
          to: message.to,
          subject: message.subject,
          messageId: info.messageId,
          host,
          port,
        }),
      );

      return {
        sent: true,
        messageId: info.messageId,
      };
    } catch (err) {
      const reason = (err as Error).message;
      this.logger.warn(
        JSON.stringify({
          event: 'EMAIL_SEND_FAILED_FALLBACK',
          to: message.to,
          subject: message.subject,
          host,
          port,
          reason,
        }),
      );
      return {
        sent: false,
        skipped: false,
        reason: `Không thể kết nối SMTP (${host}:${port}): ${reason}`,
      };
    }
  }
}
