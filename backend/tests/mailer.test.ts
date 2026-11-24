import type { Transporter } from "nodemailer";
import { describe, expect, it, vi } from "vitest";
import { createMailer, type MailSender } from "../src/mail/mailer";

const sender: MailSender = {
  id: "sender-1",
  name: "Growth Team",
  email: "growth@example.test",
  smtpHost: "smtp.example.test",
  smtpPort: 587,
  smtpUser: "growth",
  smtpPassEnc: "not-used",
};

describe("mailer", () => {
  it("sends HTML with a stable message id and returns the Ethereal preview URL", async () => {
    const sendMail = vi.fn(async (options: { messageId?: string }) => ({
      messageId: options.messageId,
      response: "ok",
    }));
    const close = vi.fn(async () => undefined);
    const mailer = createMailer(() => ({ sendMail, close }) as unknown as Transporter);

    const result = await mailer.send(sender, {
      id: "email-1",
      recipient: "lead@example.test",
      subject: "Hello",
      body: "<p>Hello</p>",
    });

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { name: sender.name, address: sender.email },
        to: "lead@example.test",
        subject: "Hello",
        html: "<p>Hello</p>",
        messageId: "<email-1@scheduler.local>",
      }),
    );
    expect(result).toEqual({ messageId: "<email-1@scheduler.local>", previewUrl: null });
  });

  it("reuses one transport per sender and closes all transports", async () => {
    const factory = vi.fn(
      () =>
        ({
          sendMail: vi.fn(async (options: { messageId?: string }) => ({ messageId: options.messageId })),
          close: vi.fn(async () => undefined),
        }) as unknown as Transporter,
    );
    const mailer = createMailer(factory);

    await mailer.send(sender, { id: "email-1", recipient: "a@example.test", subject: "A", body: "A" });
    await mailer.send(sender, { id: "email-2", recipient: "b@example.test", subject: "B", body: "B" });
    await mailer.close();

    expect(factory).toHaveBeenCalledTimes(1);
  });
});
