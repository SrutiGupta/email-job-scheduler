import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { signToken, verifyToken } from "../src/auth/token";
import type { AuthDependencies } from "../src/routes/auth";

const profile = {
  googleId: "google-1",
  email: "sruti@example.test",
  name: "Sruti",
  avatarUrl: "https://example.test/avatar.png",
};

const user = {
  id: "user-1",
  email: profile.email,
  name: profile.name,
  avatarUrl: profile.avatarUrl,
};

function makeApp(overrides: AuthDependencies = {}) {
  return createApp({
    auth: {
      authorizationUrl: (state) => `https://accounts.example.test/oauth?state=${encodeURIComponent(state)}`,
      exchangeCode: async () => profile,
      upsertUser: async () => user,
      findUser: async () => user,
      ...overrides,
    },
  });
}

describe("session tokens", () => {
  it("signs and verifies a token", () => {
    expect(verifyToken(signToken("user-1", 1000), 1000)).toBe("user-1");
  });

  it("rejects a tampered token", () => {
    const token = signToken("user-1", 1000);
    const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
    expect(verifyToken(tampered, 1000)).toBeNull();
  });

  it("rejects an expired token", () => {
    const token = signToken("user-1", 1000);
    expect(verifyToken(token, 1000 + 8 * 24 * 60 * 60 * 1000)).toBeNull();
  });
});

describe("auth routes", () => {
  it("starts Google OAuth with a signed state cookie", async () => {
    const response = await request(makeApp()).get("/auth/google").expect(302);
    const location = new URL(response.headers.location);
    const state = location.searchParams.get("state");

    expect(location.origin).toBe("https://accounts.example.test");
    expect(state).toBeTruthy();
    expect(String(response.headers["set-cookie"])).toContain("oauth_state=s%3A");
  });

  it("returns 503 when Google OAuth is not configured", async () => {
    const response = await request(createApp({ auth: {} })).get("/auth/google").expect(503);
    expect(response.body).toEqual({ error: "Google OAuth is not configured on the server" });
  });

  it("creates a session and exposes the current user", async () => {
    const agent = request.agent(makeApp());
    const start = await agent.get("/auth/google").expect(302);
    const state = new URL(start.headers.location).searchParams.get("state");

    await agent.get(`/auth/google/callback?code=code-123&state=${state}`).expect(302);

    const me = await agent.get("/auth/me").expect(200);
    expect(me.body).toEqual(user);
  });

  it("rejects an OAuth callback with the wrong state", async () => {
    const agent = request.agent(makeApp());
    await agent.get("/auth/google").expect(302);

    const response = await agent.get("/auth/google/callback?code=code-123&state=wrong").expect(401);
    expect(response.body.error).toBe("Invalid OAuth state");
  });

  it("rejects unauthenticated /auth/me requests", async () => {
    const response = await request(makeApp()).get("/auth/me").expect(401);
    expect(response.body.error).toBe("Not authenticated");
  });

  it("clears the session on logout", async () => {
    const agent = request.agent(makeApp());
    const start = await agent.get("/auth/google").expect(302);
    const state = new URL(start.headers.location).searchParams.get("state");
    await agent.get(`/auth/google/callback?code=code-123&state=${state}`).expect(302);
    await agent.post("/auth/logout").expect(204);

    await agent.get("/auth/me").expect(401);
  });

  it("clears a stale session when the user no longer exists", async () => {
    const app = makeApp({ findUser: async () => null });
    const response = await request(app)
      .get("/auth/me")
      .set("Cookie", `session=${signToken("missing-user", Date.now())}`)
      .expect(401);

    expect(response.body.error).toBe("Not authenticated");
    expect(String(response.headers["set-cookie"])).toContain("session=;");
  });
});
