import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/db/client";
import { scheduleCampaign, type ScheduleInput } from "../src/services/schedule";

const userId = randomUUID();
const senderId = randomUUID();
const now = Date.parse("2026-11-24T12:00:00.000Z");

const input: ScheduleInput = {
  senderId,
  subject: "Hello",
  body: "<p>Hello</p>",
  recipients: ["a@example.test", "B@example.test", "a@example.test"],
  startAt: new Date(now + 60_000),
  delaySeconds: 2,
  hourlyLimit: 100,
  idempotencyKey: "request-1",
};

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      googleId: `google-${userId}`,
      email: `${userId}@example.test`,
      name: "Test User",
    },
  });
  await prisma.sender.create({
    data: {
      id: senderId,
      userId,
      name: "Test Sender",
      email: `sender-${userId}@example.test`,
      smtpHost: "smtp.example.test",
      smtpPort: 587,
      smtpUser: "sender",
      smtpPassEnc: "encrypted",
    },
  });
});

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { userId } });
  await prisma.sender.deleteMany({ where: { id: senderId } });
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("scheduleCampaign", () => {
  it("creates one campaign, deduped emails and delayed jobs", async () => {
    const enqueue = vi.fn(async () => undefined);
    const result = await scheduleCampaign(userId, input, { enqueue, now: () => now });

    expect(result.count).toBe(2);
    expect(result.duplicatesRemoved).toBe(1);
    expect(result.replayed).toBe(false);
    expect(result.firstSendAt).toEqual(new Date(now + 60_000));
    expect(result.lastSendAt).toEqual(new Date(now + 62_000));

    const campaign = await prisma.campaign.findUniqueOrThrow({
      where: { id: result.campaignId },
      include: { emails: { orderBy: { sequence: "asc" } } },
    });
    expect(campaign.userId).toBe(userId);
    expect(campaign.idempotencyKey).toBe("request-1");
    expect(campaign.emails.map((email) => email.recipient)).toEqual(["a@example.test", "b@example.test"]);
    expect(enqueue).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: campaign.emails[0]!.id })]),
    );
  });

  it("replays the same idempotency key without creating another campaign", async () => {
    const enqueue = vi.fn(async () => undefined);
    const first = await scheduleCampaign(userId, input, { enqueue, now: () => now });
    const second = await scheduleCampaign(userId, input, { enqueue, now: () => now });

    expect(second.campaignId).toBe(first.campaignId);
    expect(second.replayed).toBe(true);
    expect(second.count).toBe(2);
    expect(enqueue).not.toHaveBeenCalled();

    const count = await prisma.campaign.count({ where: { userId, idempotencyKey: "request-1" } });
    expect(count).toBe(1);
  });

  it("rejects a sender owned by another user", async () => {
    await expect(
      scheduleCampaign(userId, { ...input, idempotencyKey: undefined, senderId: randomUUID() }, { now: () => now }),
    ).rejects.toThrow("Sender not found");
  });
});
