import nodemailer, { type Transporter } from "nodemailer";
import { decrypt } from "../lib/crypto";

export interface MailSender {
  id: string;
  name: string;
  email: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPassEnc: string;
}

export interface EmailAttachment {
  filename: string;
  contentType?: string;
  content: string; // base64 string
}

export interface SendableEmail {
  id: string;
  recipient: string;
  subject: string;
  body: string;
  attachments?: EmailAttachment[];
}

export interface SendResult {
  messageId: string | null;
  previewUrl: string | null;
}

export type TransportFactory = (sender: MailSender) => Transporter;

function defaultTransportFactory(sender: MailSender): Transporter {
  return nodemailer.createTransport({
    host: sender.smtpHost,
    port: sender.smtpPort,
    secure: sender.smtpPort === 465,
    auth: {
      user: sender.smtpUser,
      pass: decrypt(sender.smtpPassEnc),
    },
    pool: true,
    maxConnections: 3,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

export interface Mailer {
  send(sender: MailSender, email: SendableEmail): Promise<SendResult>;
  close(): Promise<void>;
}

export function createMailer(factory: TransportFactory = defaultTransportFactory): Mailer {
  const transports = new Map<string, Transporter>();

  function transportFor(sender: MailSender): Transporter {
    let transport = transports.get(sender.id);
    if (!transport) {
      transport = factory(sender);
      transports.set(sender.id, transport);
    }
    return transport;
  }

  return {
    async send(sender, email) {
      const messageId = `<${email.id}@scheduler.local>`;
      const nodemailerAttachments = email.attachments?.map((a) => ({
        filename: a.filename,
        contentType: a.contentType,
        content: Buffer.from(a.content, "base64"),
      }));

      const info = await transportFor(sender).sendMail({
        from: { name: sender.name, address: sender.email },
        to: email.recipient,
        subject: email.subject,
        html: email.body,
        messageId,
        ...(nodemailerAttachments && nodemailerAttachments.length > 0
          ? { attachments: nodemailerAttachments }
          : {}),
      });
      return {
        messageId: info.messageId ?? messageId,
        previewUrl: nodemailer.getTestMessageUrl(info) || null,
      };
    },
    async close() {
      await Promise.all([...transports.values()].map((transport) => transport.close()));
      transports.clear();
    },
  };
}

export const mailer = createMailer();

export function sendEmail(sender: MailSender, email: SendableEmail): Promise<SendResult> {
  return mailer.send(sender, email);
}

export function closeTransports(): Promise<void> {
  return mailer.close();
}
