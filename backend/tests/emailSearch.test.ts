import { randomUUID } from "node:crypto";
import type { Client } from "@elastic/elasticsearch";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { AUTH_COOKIE, signToken } from "../src/auth/token";
import { createApp } from "../src/app";
import type { SentEmailContext } from "../src/queue/emailProcessor";
import { indexSentEmail, searchEmails } from "../src/services/emailSearch";

const userId = randomUUID();
const context: SentEmailContext = {
  emailId: randomUUID(),
  userId,
  campaignId: randomUUID(),
  senderId: randomUUID(),
  senderName: "Search Sender",
  senderEmail: "sender@example.test",
  recipient: "lead@example.test",
  subject: "Hello search",
  body: "<p>Body text</p>",
  sentAt: new Date("2026-11-24T12:00:00.000Z"),
  messageId: "<message-id>",
  previewUrl: "https://ethereal.example.test/message/1",
};

describe("email search", () => {
  it("creates the index, stores sent emails and scopes searches by user", async () => {
    const exists = vi.fn(async () => false);
    const create = vi.fn(async () => ({ acknowledged: true }));
    const index = vi.fn(async () => ({ result: "created" }));
    const search = vi.fn(async () => ({
      hits: {
        hits: [
          {
            _source: {
              id: context.emailId,
              userId,
              campaignId: context.campaignId,
              recipient: context.recipient,
              subject: context.subject,
              sentAt: context.sentAt.toISOString(),
              previewUrl: context.previewUrl,
              status: "SENT",
            },
            _score: 1.2,
          },
        ],
      },
    }));
    const client = { indices: { exists, create }, index, search } as unknown as Client;

    await indexSentEmail(context, { messageId: context.messageId, previewUrl: context.previewUrl }, client);
    expect(create).toHaveBeenCalledTimes(1);
    expect(index).toHaveBeenCalledWith(
      expect.objectContaining({ id: context.emailId, document: expect.objectContaining({ userId }) }),
    );

    const results = await searchEmails(userId, { query: "hello", from: 0, size: 5 }, client);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: context.emailId, subject: "Hello search" });
    const calls = search.mock.calls as unknown as Array<[{ query: { bool: { filter: unknown[] } } }]>;
    const requestBody = calls[0]![0];
    expect(requestBody.query.bool.filter).toEqual(
      expect.arrayContaining([{ term: { userId } }, { term: { status: "SENT" } }]),
    );
  });

  it("exposes an authenticated search route", async () => {
    const search = vi.fn(async () => [
      {
        id: context.emailId,
        campaignId: context.campaignId,
        recipient: context.recipient,
        subject: context.subject,
        sentAt: context.sentAt.toISOString(),
        previewUrl: context.previewUrl,
        score: 1,
      },
    ]);
    const app = createApp({ search: { search } });

    const response = await request(app)
      .get("/api/search?q=hello")
      .set("Cookie", `${AUTH_COOKIE}=${signToken(userId)}`)
      .expect(200);

    expect(search).toHaveBeenCalledWith(userId, { query: "hello", from: 0, size: 20 });
    expect(response.body.results).toHaveLength(1);
  });
});
