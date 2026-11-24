import { randomUUID } from "node:crypto";
import { EmailStatus } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTH_COOKIE, signToken } from "../src/auth/token";
import { createApp } from "../src/app";
import { prisma } from "../src/db/client";
import { countEmails, getEmail, listEmails } from "../src/services/emailQuery";

const userId = randomUUID();
const senderId = randomUUID();
const campaignId = randomUUID();
const scheduledId = randomUUID();
const sentId = randomUUID();
const now = Date.now();

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      googleId: `google-${userId}`,
      email: `${userId}@example.test`,
      name: "Query User",
    },
  });
  await prisma.sender.create({
    data: {
      id: senderId,
      userId,
      name: "Query Sender",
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
      subject: "Quarterly update",
      body: "<p>Hello from the quarterly update.</p>",
      startAt: new Date(now),
      delayMs: 1000,
      hourlyLimit: 10,
    },
  });
  await prisma.email.createMany({
    data: [
      {
        id: scheduledId,
        campaignId,
        userId,
        recipient: "scheduled@example.test",
        sequence: 0,
        requestedAt: new Date(now),
        scheduledAt: new Date(now + 1000),
        status: EmailStatus.SCHEDULED,
      },
      {
        id: sentId,
        campaignId,
        userId,
        recipient: "sent@example.test",
        sequence: 1,
        requestedAt: new Date(now),
        scheduledAt: new Date(now),
        sentAt: new Date(now),
        status: EmailStatus.SENT,
        previewUrl: "https://ethereal.example.test/message/1",
      },
    ],
  });
});

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.sender.deleteMany({ where: { id: senderId } });
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("email queries", () => {
  it("lists, counts and fetches emails for the authenticated user", async () => {
    const scheduled = await listEmails({
      userId,
      kind: "scheduled",
      page: 1,
      pageSize: 10,
    });
    expect(scheduled.items).toHaveLength(1);
    expect(scheduled.items[0]).toMatchObject({
      id: scheduledId,
      subject: "Quarterly update",
      preview: "Hello from the quarterly update.",
    });

    const counts = await countEmails(userId);
    expect(counts).toMatchObject({ scheduled: 1, sent: 1 });

    const email = await getEmail(userId, sentId);
    expect(email).toMatchObject({ id: sentId, messageId: null, attempts: 0 });
    expect(email?.body).toContain("quarterly update");
  });

  it("serves protected query endpoints", async () => {
    const app = createApp();
    const cookie = `${AUTH_COOKIE}=${signToken(userId)}`;

    const counts = await request(app).get("/api/emails/counts").set("Cookie", cookie).expect(200);
    expect(counts.body).toMatchObject({ scheduled: 1, sent: 1 });

    const sent = await request(app)
      .get("/api/emails/sent?search=sent@example.test")
      .set("Cookie", cookie)
      .expect(200);
    expect(sent.body.items).toHaveLength(1);

    const detail = await request(app).get(`/api/emails/${sentId}`).set("Cookie", cookie).expect(200);
    expect(detail.body.id).toBe(sentId);

    await request(app).get(`/api/emails/${randomUUID()}`).set("Cookie", cookie).expect(404);
    await request(app).get("/api/emails/counts").expect(401);
  });
});
