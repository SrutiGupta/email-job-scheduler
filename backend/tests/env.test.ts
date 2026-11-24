import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/config/env";

const base = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://scheduler:scheduler@localhost:5433/scheduler_test",
  JWT_SECRET: "x".repeat(32),
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
};

describe("env", () => {
  it("applies safe defaults", () => {
    const env = parseEnv(base);

    expect(env.PORT).toBe(4000);
    expect(env.TRUST_PROXY).toBe(false);
    expect(env.REDIS_URL).toBe("redis://localhost:6379");
    expect(env.ELASTICSEARCH_INDEX).toBe("emails");
    expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
  });

  it("treats empty optional values as unset", () => {
    const env = parseEnv({ ...base, GOOGLE_CLIENT_ID: "", BULL_BOARD_USER: "" });

    expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(env.BULL_BOARD_USER).toBeUndefined();
  });

  it("rejects a weak JWT secret", () => {
    expect(() => parseEnv({ ...base, JWT_SECRET: "short" })).toThrow(/JWT_SECRET/);
  });

  it("rejects an encryption key that is not 32 bytes", () => {
    expect(() =>
      parseEnv({ ...base, ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") }),
    ).toThrow(/ENCRYPTION_KEY/);
  });

  it("requires Google, Slack and Bull Board in production", () => {
    expect(() => parseEnv({ ...base, NODE_ENV: "production" })).toThrow(
      /GOOGLE_CLIENT_ID[\s\S]*SLACK_CLIENT_ID[\s\S]*BULL_BOARD_USER/,
    );
  });

  it("accepts production when required integrations are present", () => {
    const env = parseEnv({
      ...base,
      NODE_ENV: "production",
      GOOGLE_CLIENT_ID: "google-id",
      GOOGLE_CLIENT_SECRET: "google-secret",
      SLACK_CLIENT_ID: "slack-id",
      SLACK_CLIENT_SECRET: "slack-secret",
      BULL_BOARD_USER: "admin",
      BULL_BOARD_PASSWORD: "password",
    });

    expect(env.NODE_ENV).toBe("production");
  });

  it("rejects a half-configured Bull Board", () => {
    expect(() => parseEnv({ ...base, BULL_BOARD_USER: "admin" })).toThrow(/BULL_BOARD_PASSWORD/);
  });
});
