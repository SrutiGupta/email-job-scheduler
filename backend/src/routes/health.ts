import { Router } from "express";
import { prisma } from "../db/client";
import { pingElasticsearch } from "../lib/elasticsearch";
import { createLogger } from "../lib/logger";
import { redis } from "../lib/redis";

export interface HealthChecks {
  postgres: () => Promise<void>;
  redis: () => Promise<void>;
  elasticsearch: () => Promise<void>;
}

export const defaultHealthChecks: HealthChecks = {
  postgres: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  redis: async () => {
    const response = await redis.ping();
    if (response !== "PONG") {
      throw new Error("Unexpected Redis PING response");
    }
  },
  elasticsearch: pingElasticsearch,
};

const log = createLogger("health");

export function createHealthRouter(checks: HealthChecks = defaultHealthChecks): Router {
  const router = Router();

  router.get("/live", (_req, res) => {
    res.json({ status: "ok" });
  });

  router.get("/ready", async (_req, res) => {
    const names = Object.keys(checks) as (keyof HealthChecks)[];

    const results = await Promise.all(
      names.map(async (name) => {
        try {
          await checks[name]();
          return [name, "up"] as const;
        } catch (error) {
          log.warn("readiness check failed", {
            check: name,
            error: error instanceof Error ? error.message : String(error),
          });
          return [name, "down"] as const;
        }
      }),
    );

    const ready = results.every(([, status]) => status === "up");
    res.status(ready ? 200 : 503).json({
      status: ready ? "ok" : "unavailable",
      checks: Object.fromEntries(results),
    });
  });

  return router;
}
