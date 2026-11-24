import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";

function boardRouter(): Router {
  const router = Router();
  router.get("/", (_req, res) => res.type("text").send("board"));
  return router;
}

describe("bull board routes", () => {
  it("requires basic authentication", async () => {
    const app = createApp({ admin: { user: "admin", password: "secret", boardRouter: boardRouter() } });

    await request(app).get("/admin/queues/").expect(401);
    await request(app)
      .get("/admin/queues/")
      .set("Authorization", `Basic ${Buffer.from("admin:wrong").toString("base64")}`)
      .expect(401);

    const response = await request(app)
      .get("/admin/queues/")
      .set("Authorization", `Basic ${Buffer.from("admin:secret").toString("base64")}`)
      .expect(200);
    expect(response.text).toBe("board");
  });

  it("returns 503 when credentials are absent", async () => {
    const app = createApp({ admin: { user: "", password: "", boardRouter: boardRouter() } });
    await request(app).get("/admin/queues/").expect(503);
  });
});
