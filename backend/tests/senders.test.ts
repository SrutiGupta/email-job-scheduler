import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { signToken } from "../src/auth/token";
import type { SenderView } from "../src/services/senders";

const sender: SenderView = {
  id: "sender-1",
  name: "Growth Team",
  email: "growth@example.test",
  smtpHost: "smtp.example.test",
  smtpPort: 587,
  hourlyLimit: 100,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

const cookie = `session=${signToken("user-1", Date.now())}`;

describe("sender routes", () => {
  it("requires authentication", async () => {
    await request(createApp()).get("/api/senders").expect(401);
  });

  it("lists only the current user's senders", async () => {
    const list = vi.fn(async (userId: string) => {
      expect(userId).toBe("user-1");
      return [sender];
    });

    const response = await request(createApp({ senders: { list } }))
      .get("/api/senders")
      .set("Cookie", cookie)
      .expect(200);

    expect(response.body).toHaveLength(1);
    expect(response.body[0].email).toBe(sender.email);
  });

  it("validates and creates a sender", async () => {
    const create = vi.fn(async (_userId: string, input: { email: string }) => ({
      ...sender,
      email: input.email,
    }));

    const response = await request(createApp({ senders: { create } }))
      .post("/api/senders")
      .set("Cookie", cookie)
      .send({
        name: "Growth Team",
        email: "GROWTH@EXAMPLE.TEST",
        smtpHost: "smtp.example.test",
        smtpPort: 587,
        smtpUser: "growth",
        smtpPass: "secret",
        hourlyLimit: 100,
      })
      .expect(201);

    expect(create).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({ email: "growth@example.test", smtpPort: 587 }),
    );
    expect(response.body.email).toBe("growth@example.test");
  });

  it("rejects invalid sender input", async () => {
    const response = await request(createApp())
      .post("/api/senders")
      .set("Cookie", cookie)
      .send({ name: "", email: "not-an-email" })
      .expect(400);

    expect(response.body.error).toBe("Invalid request");
  });

  it("updates and deletes a sender", async () => {
    const update = vi.fn(async () => sender);
    const remove = vi.fn(async () => undefined);
    const app = createApp({ senders: { update, remove } });

    await request(app)
      .patch("/api/senders/sender-1")
      .set("Cookie", cookie)
      .send({ name: "Updated" })
      .expect(200);
    await request(app).delete("/api/senders/sender-1").set("Cookie", cookie).expect(204);

    expect(update).toHaveBeenCalledWith("user-1", "sender-1", { name: "Updated" });
    expect(remove).toHaveBeenCalledWith("user-1", "sender-1");
  });
});
