import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";

function allUp() {
  return {
    postgres: vi.fn().mockResolvedValue(undefined),
    redis: vi.fn().mockResolvedValue(undefined),
    elasticsearch: vi.fn().mockResolvedValue(undefined),
  };
}

describe("health routes", () => {
  it("returns liveness without checking dependencies", async () => {
    const checks = allUp();
    const response = await request(createApp({ healthChecks: checks })).get("/health/live");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(checks.postgres).not.toHaveBeenCalled();
  });

  it("returns readiness when every dependency is up", async () => {
    const response = await request(createApp({ healthChecks: allUp() })).get("/health/ready");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "ok",
      checks: { postgres: "up", redis: "up", elasticsearch: "up" },
    });
  });

  it("returns 503 and hides dependency errors when one is down", async () => {
    const checks = {
      ...allUp(),
      elasticsearch: vi.fn().mockRejectedValue(new Error("secret es failure")),
    };
    const response = await request(createApp({ healthChecks: checks })).get("/health/ready");

    expect(response.status).toBe(503);
    expect(response.body.status).toBe("unavailable");
    expect(response.body.checks.elasticsearch).toBe("down");
    expect(JSON.stringify(response.body)).not.toContain("secret es failure");
  });

  it("returns a JSON 404 for unknown routes", async () => {
    const response = await request(createApp({ healthChecks: allUp() })).get("/nope");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Not found" });
  });
});
