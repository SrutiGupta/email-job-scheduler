import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { AUTH_COOKIE, signToken } from "../src/auth/token";
import { createApp } from "../src/app";

const userId = randomUUID();
const view = {
  id: randomUUID(),
  channelName: "campaigns",
  teamName: "Test Team",
  connectedAt: new Date(),
  disabledAt: null,
};

describe("slack routes", () => {
  it("handles the OAuth flow and connection management", async () => {
    let state = "";
    const connect = vi.fn(async () => view);
    const disconnect = vi.fn(async () => undefined);
    const app = createApp({
      slack: {
        authorizationUrl: (value) => {
          state = value;
          return "https://slack.example.test/authorize";
        },
        exchangeCode: async () => ({
          webhookUrl: "https://hooks.slack.example.test/abc",
          channelName: "campaigns",
          teamName: "Test Team",
        }),
        connect,
        getConnection: async () => view,
        disconnect,
      },
    });

    const agent = request.agent(app);
    agent.set("Cookie", `${AUTH_COOKIE}=${signToken(userId)}`);

    await agent.get("/auth/slack").expect(302);
    expect(state).not.toBe("");

    await agent.get(`/auth/slack/callback?code=code&state=${encodeURIComponent(state)}`).expect(302);
    expect(connect).toHaveBeenCalledWith(userId, expect.objectContaining({ channelName: "campaigns" }));

    const response = await agent.get("/api/slack").expect(200);
    expect(response.body).toMatchObject({ channelName: "campaigns", teamName: "Test Team" });

    await agent.delete("/api/slack").expect(204);
    expect(disconnect).toHaveBeenCalledWith(userId);
  });
});
