import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/db/client";
import type { SentEmailContext } from "../src/queue/emailProcessor";
import {
  connectSlackUser,
  getSlackConnection,
  notifyRateLimit,
  notifyUserOfSentEmail,
} from "../src/services/slack";

const userId = randomUUID();
const webhookUrl = "https://hooks.slack.com/services/T000/B000/XXXX";
const email: SentEmailContext = {
  emailId: randomUUID(),
  userId,
  campaignId: randomUUID(),
  senderId: randomUUID(),
  senderName: "Test Sender",
  senderEmail: "sender@example.test",
  recipient: "lead@example.test",
  subject: "Hello",
  body: "<p>Hi</p>",
  sentAt: new Date(),
  messageId: "<message-id>",
  previewUrl: "https://ethereal.example.test/message/1",
};

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      googleId: `google-${userId}`,
      email: `${userId}@example.test`,
      name: "Slack User",
    },
  });
});

afterAll(async () => {
  await prisma.slackConnection.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("slack service", () => {
  it("stores encrypted webhooks and returns a safe connection view", async () => {
    const connection = await connectSlackUser(userId, {
      webhookUrl,
      channelName: "campaigns",
      teamName: "Test Team",
    });

    expect(connection.channelName).toBe("campaigns");
    expect(connection.disabledAt).toBeNull();
    const stored = await prisma.slackConnection.findUniqueOrThrow({ where: { userId } });
    expect(stored.webhookUrlEnc).not.toBe(webhookUrl);
    expect(await getSlackConnection(userId)).toMatchObject({ id: connection.id, teamName: "Test Team" });
  });

  it("posts sent-email notifications and disables unusable webhooks", async () => {
    const fetchFn = vi.fn(async () => new Response("ok", { status: 200 }));
    await notifyUserOfSentEmail(userId, email, { fetchFn: fetchFn as unknown as typeof fetch });
    expect(fetchFn).toHaveBeenCalledWith(
      webhookUrl,
      expect.objectContaining({ method: "POST", body: expect.stringContaining("lead@example.test") }),
    );

    const disabledFetch = vi.fn(
      async () => new Response("invalid_auth", { status: 200 }),
    );
    await notifyUserOfSentEmail(userId, email, { fetchFn: disabledFetch as unknown as typeof fetch });

    const stored = await prisma.slackConnection.findUniqueOrThrow({ where: { userId } });
    expect(stored.disabledAt).toBeInstanceOf(Date);
  });

  it("does not post when the connection is disabled", async () => {
    await prisma.slackConnection.update({ where: { userId }, data: { disabledAt: new Date() } });
    const fetchFn = vi.fn(async () => new Response("ok", { status: 200 }));
    await notifyUserOfSentEmail(userId, email, { fetchFn: fetchFn as unknown as typeof fetch });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("notifies Slack on rate limit hit with pending count from Prisma", async () => {
    await prisma.slackConnection.update({ where: { userId }, data: { disabledAt: null } });
    const fetchFn = vi.fn(async () => new Response("ok", { status: 200 }));
    const mockRedis = {
      set: vi.fn(async () => "OK"),
      del: vi.fn(async () => 1),
    };

    await notifyRateLimit(
      userId,
      { id: "sender-1", email: "sender1@example.com" },
      { scope: "batch", value: 5 },
      Date.now() + 3600000,
      { fetchFn: fetchFn as unknown as typeof fetch, redisClient: mockRedis as any },
    );

    expect(fetchFn).toHaveBeenCalledWith(
      webhookUrl,
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining("Rate Limit Alert"),
      }),
    );
  });

  it("does not notify when user is not connected to Slack", async () => {
    const nonConnectedUserId = randomUUID();
    const fetchFn = vi.fn(async () => new Response("ok", { status: 200 }));
    await notifyRateLimit(
      nonConnectedUserId,
      { id: "sender-2", email: "sender2@example.com" },
      { scope: "sender", value: 200 },
      Date.now() + 3600000,
      { fetchFn: fetchFn as unknown as typeof fetch },
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
