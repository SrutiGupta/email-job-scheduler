import { randomUUID } from "node:crypto";
import { EmailStatus, type PrismaClient } from "@prisma/client";
import type { Job } from "bullmq";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/db/client";
import { hourWindowOf } from "../src/lib/rateLimiter";
import type { SendResult } from "../src/mail/mailer";
import type { SendEmailJobData } from "../src/queue/emailQueue";
import { processSendEmail } from "../src/queue/emailProcessor";

const userId = randomUUID();
const senderId = randomUUID();
const campaignId = randomUUID();
const now = Date.parse("2026-11-24T12:00:00.000Z");

function makeJob(data: SendEmailJobData, attemptsMade = 0): Job<SendEmailJobData> {
  return {
    data,
    attemptsMade,
    opts: { attempts: 2 },
    updateData: vi.fn(async () => undefined),
    moveToDelayed: vi.fn(async () => undefined),
  } as unknown as Job<SendEmailJobData>;
}

async function createEmail(recipient: string, status: EmailStatus = EmailStatus.SCHEDULED) {
  return prisma.email.create({
    data: {
      id: randomUUID(),
      campaignId,
      userId,
      recipient,
      sequence: 0,
      requestedAt: new Date(now),
      scheduledAt: new Date(now),
      status,
    },
  });
}

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      googleId: `google-${userId}`,
      email: `${userId}@example.test`,
      name: "Worker User",
    },
  });
  await prisma.sender.create({
    data: {
      id: senderId,
      userId,
      name: "Worker Sender",
      email: `sender-${userId}@example.test`,
      smtpHost: "smtp.example.test",
      smtpPort: 587,
      smtpUser: "sender",
      smtpPassEnc: "encrypted",
    },
  });
  await prisma.campaign.create({
    data: {
      id: campaignId,
      userId,
      senderId,
      subject: "Worker subject",
      body: "<p>Worker body</p>",
      startAt: new Date(now),
      delayMs: 1000,
      hourlyLimit: 10,
    },
  });
});

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.sender.deleteMany({ where: { id: senderId } });
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("processSendEmail", () => {
  it("claims a scheduled email and marks it SENT", async () => {
    const email = await createEmail("success@example.test");
    const send = vi.fn(async (): Promise<SendResult> => ({
      messageId: "<message-1>",
      previewUrl: "https://ethereal.example.test/message/1",
    }));
    const onSent = vi.fn(async () => undefined);
    const job = makeJob({ emailId: email.id, quotaWindow: hourWindowOf(now), slot: now });

    const outcome = await processSendEmail(job, { sendEmail: send, onSent, now: () => now }, "token");

    expect(outcome).toBe("sent");
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ id: senderId }),
      expect.objectContaining({ recipient: "success@example.test" }),
    );
    expect(onSent).toHaveBeenCalledWith(
      expect.objectContaining({ emailId: email.id, subject: "Worker subject" }),
      expect.objectContaining({ messageId: "<message-1>" }),
    );

    const updated = await prisma.email.findUniqueOrThrow({ where: { id: email.id } });
    expect(updated.status).toBe(EmailStatus.SENT);
    expect(updated.messageId).toBe("<message-1>");
    expect(updated.attempts).toBe(1);
  });

  it("fails an interrupted SENDING email without sending it again", async () => {
    const email = await createEmail("interrupted@example.test", EmailStatus.SENDING);
    const send = vi.fn(async (): Promise<SendResult> => ({ messageId: null, previewUrl: null }));

    const outcome = await processSendEmail(
      makeJob({ emailId: email.id, quotaWindow: hourWindowOf(now), slot: now }),
      { sendEmail: send, now: () => now },
      "token",
    );

    expect(outcome).toBe("failed");
    expect(send).not.toHaveBeenCalled();
    const updated = await prisma.email.findUniqueOrThrow({ where: { id: email.id } });
    expect(updated.status).toBe(EmailStatus.FAILED);
    expect(updated.error).toContain("not retried");
  });

  it("releases the claim for a retryable SMTP failure", async () => {
    const email = await createEmail("retry@example.test");
    const send = vi.fn(async (): Promise<SendResult> => {
      throw new Error("SMTP down");
    });
    const job = makeJob({ emailId: email.id, quotaWindow: hourWindowOf(now), slot: now }, 0);

    await expect(
      processSendEmail(job, { sendEmail: send, now: () => now }, "token"),
    ).rejects.toThrow("SMTP down");

    expect(job.updateData).toHaveBeenCalledWith({ emailId: email.id });
    const updated = await prisma.email.findUniqueOrThrow({ where: { id: email.id } });
    expect(updated.status).toBe(EmailStatus.SCHEDULED);
    expect(updated.error).toBe("SMTP down");
  });
});
