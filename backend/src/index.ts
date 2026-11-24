import { createApp } from "./app";
import { env } from "./config/env";
import { prisma } from "./db/client";
import { elasticsearch } from "./lib/elasticsearch";
import { createLogger } from "./lib/logger";
import { redis } from "./lib/redis";
import { emailQueue } from "./queue/emailQueue";

const log = createLogger("api");
const server = createApp().listen(env.PORT, () => {
  log.info(`API listening on http://localhost:${env.PORT}`);
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info(`received ${signal}, shutting down`);

  await new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.allSettled([
    emailQueue.close(),
    redis.quit(),
    prisma.$disconnect(),
    elasticsearch.close(),
  ]);
  log.info("shutdown complete");
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

process.on("unhandledRejection", (reason) => {
  log.error("unhandled rejection", {
    error: reason instanceof Error ? reason.stack : String(reason),
  });
});

process.on("uncaughtException", (error) => {
  log.error("uncaught exception", { error: error.stack });
  process.exit(1);
});
