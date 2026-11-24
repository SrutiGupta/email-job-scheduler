import { randomUUID } from "node:crypto";
import { EmailStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/db/client";
import { reconcileScheduledEmails } from "../src/queue/reconcile";

const userId = randomUUID();
const senderId = randomUUID();
const campaignId = randomUUID();
const now = Date.now();

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      googleId: `google-${userId}`,
      email: `${userId}@example.test`,
      name: "Reconcile User",
    },
  });
  await prisma.sender.create({
    data: {
      id: senderId,
      userId,
      name: "Reconcile Sender",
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
      subject: "Reconcile",
      body: "Reconcile",
      startAt: new Date(now),
      delayMs: 1000,
      hourlyLimit: 10,
    },
  });
  await prisma.email.createMany({
    data: [
      {
        id: randomUUID(),
        campaignId,
        userId,
        recipient: "scheduled@example.test",
        sequence: 0,
        requestedAt: new Date(now),
        scheduledAt: new Date(now),
        status: EmailStatus.SCHEDULED,
      },
      {
        id: randomUUID(),
        campaignId,
        userId,
        recipient: "sending@example.test",
        sequence: 1,
        requestedAt: new Date(now),
        scheduledAt: new Date(now),
        status: EmailStatus.SENDING,
      },
    ],
  });
});

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.sender.deleteMany({ where: { id: senderId } });
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("reconcileScheduledEmails", () => {
  it("re-enqueues missing scheduled jobs and fails orphaned sends", async () => {
    const enqueue = vi.fn(async () => undefined);
    const restored = await reconcileScheduledEmails({
      client: prisma,
      getJob: async () => undefined,
      enqueue,
    });

    expect(restored).toBe(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
    const sending = await prisma.email.findUniqueOrThrow({
      where: { campaignId_recipient: { campaignId, recipient: "sending@example.test" } },
    });
    expect(sending.status).toBe(EmailStatus.FAILED);
    expect(sending.error).toContain("unknown after restart");
  });
});
