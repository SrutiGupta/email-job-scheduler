import Redis, { type RedisOptions } from "ioredis";
import { env } from "../config/env";
import { createLogger } from "./logger";

const log = createLogger("redis");

export function parseRedisUrl(url: string): RedisOptions {
  const parsed = new URL(url);
  const db = parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : 0;

  if (!Number.isInteger(db) || db < 0) {
    throw new Error(`Invalid Redis database index in REDIS_URL: ${parsed.pathname}`);
  }

  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db,
    ...(parsed.protocol === "rediss:" ? { tls: {} } : {}),
  };
}

/** BullMQ requires maxRetriesPerRequest: null and owns the lifecycle of this connection. */
export function bullRedisConnection(): RedisOptions {
  return {
    ...parseRedisUrl(env.REDIS_URL),
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
}

// Shared connection for plain commands such as health checks and rate-limit scripts.
export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true,
  maxRetriesPerRequest: 3,
  connectTimeout: 3000,
  commandTimeout: 3000,
});

redis.on("error", (error: Error) => log.warn("connection error", { error: error.message }));
