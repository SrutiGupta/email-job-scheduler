import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  HOUR_MS,
  hourWindowOf,
  reserveHourlyQuota,
  reserveSpacingSlot,
} from "../src/lib/rateLimiter";
import { redis } from "../src/lib/redis";

const senderId = randomUUID();
const campaignId = randomUUID();
const now = Date.parse("2026-11-24T12:00:00.000Z");
const keys: string[] = [];

afterAll(async () => {
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
});

describe("rate limiter", () => {
  it("reserves hourly quota atomically and exhausts after the limit", async () => {
    const window = hourWindowOf(now);
    keys.push(`rl:sender:${senderId}:h:${window}`, `rl:campaign:${campaignId}:h:${window}`);

    expect(
      await reserveHourlyQuota({
        senderId,
        campaignId,
        senderHourlyLimit: 1,
        campaignHourlyLimit: 1,
        now,
      }),
    ).toBe(window);
    expect(await redis.get(`rl:sender:${senderId}:h:${window}`)).toBe("1");
    expect(await redis.ttl(`rl:sender:${senderId}:h:${window}`)).toBeGreaterThan(HOUR_MS / 1000);

    const nextWindow = await reserveHourlyQuota({
      senderId,
      campaignId,
      senderHourlyLimit: 1,
      campaignHourlyLimit: 1,
      now,
    });
    expect(nextWindow).toBeGreaterThan(window);
    keys.push(`rl:sender:${senderId}:h:${nextWindow}`, `rl:campaign:${campaignId}:h:${nextWindow}`);
  });

  it("reserves monotonically increasing spacing slots", async () => {
    const senderKey = `rl:sender:${senderId}:next`;
    const campaignKey = `rl:campaign:${campaignId}:next`;
    keys.push(senderKey, campaignKey);

    const first = await reserveSpacingSlot({
      senderId,
      campaignId,
      senderGapMs: 2000,
      campaignGapMs: 1000,
      now,
    });
    const second = await reserveSpacingSlot({
      senderId,
      campaignId,
      senderGapMs: 2000,
      campaignGapMs: 1000,
      now,
    });

    expect(first).toBe(now);
    expect(second).toBe(now + 2000);
    expect(Number(await redis.get(senderKey))).toBe(now + 4000);
    expect(Number(await redis.get(campaignKey))).toBe(now + 3000);
  });
});
