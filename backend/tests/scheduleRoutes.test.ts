import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { signToken } from "../src/auth/token";

const cookie = `session=${signToken("user-1", Date.now())}`;
const body = {
  senderId: "8d8e5a94-f0af-4a4c-8c55-2e2b2c4f4b1a",
  subject: "Hello",
  body: "<p>Hello</p>",
  recipients: ["a@example.test"],
  startAt: new Date().toISOString(),
  delaySeconds: 0,
  hourlyLimit: 10,
};

describe("schedule route", () => {
  it("requires authentication", async () => {
    await request(createApp()).post("/api/emails/schedule").send(body).expect(401);
  });

  it("passes the Idempotency-Key header to the service", async () => {
    const schedule = vi.fn(async () => ({
      campaignId: "campaign-1",
      count: 1,
      duplicatesRemoved: 0,
      firstSendAt: new Date(),
      lastSendAt: new Date(),
      replayed: false,
    }));

    const response = await request(createApp({ campaigns: { schedule } }))
      .post("/api/emails/schedule")
      .set("Cookie", cookie)
      .set("Idempotency-Key", "key-1")
      .send(body)
      .expect(201);

    expect(schedule).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({ idempotencyKey: "key-1" }),
    );
    expect(response.body.campaignId).toBe("campaign-1");
  });

  it("rejects invalid schedule input", async () => {
    const response = await request(createApp())
      .post("/api/emails/schedule")
      .set("Cookie", cookie)
      .send({ ...body, recipients: [] })
      .expect(400);

    expect(response.body.error).toBe("Invalid request");
  });
});
