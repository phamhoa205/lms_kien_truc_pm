export const EMAIL_ADAPTER_TOKEN = Symbol('UNILMS_NOTIFICATION_EMAIL_ADAPTER');

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSendResult {
  sent: boolean;
  skipped?: boolean;
  messageId?: string;
  reason?: string;
}

/**
 * Adapter Pattern:
 * Decouples Notification application logic from Nodemailer / SMTP transport details.
 */
export interface IEmailAdapter {
  sendMail(message: EmailMessage): Promise<EmailSendResult>;
}
