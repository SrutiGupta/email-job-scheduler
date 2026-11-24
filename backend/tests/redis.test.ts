import { describe, expect, it } from "vitest";
import { parseRedisUrl } from "../src/lib/redis";

describe("parseRedisUrl", () => {
  it("parses host, port, credentials and database index", () => {
    expect(parseRedisUrl("redis://user:pass@redis.local:6380/2")).toMatchObject({
      host: "redis.local",
      port: 6380,
      username: "user",
      password: "pass",
      db: 2,
    });
  });

  it("defaults the port and database index", () => {
    expect(parseRedisUrl("redis://localhost")).toMatchObject({
      host: "localhost",
      port: 6379,
      db: 0,
    });
  });

  it("enables TLS for rediss URLs", () => {
    expect(parseRedisUrl("rediss://localhost:6379/1").tls).toEqual({});
  });

  it("rejects an invalid database index", () => {
    expect(() => parseRedisUrl("redis://localhost/not-a-number")).toThrow(/database index/);
  });
});
