import { Worker, type ConnectionOptions } from "bullmq";
import { env } from "./config/env";
import { prisma } from "./db/client";
import { createLogger } from "./lib/logger";
import { bullRedisConnection, redis } from "./lib/redis";
import { closeTransports } from "./mail/mailer";
import { EMAIL_QUEUE_NAME, emailQueue, SEND_JOB_NAME, type SendEmailJobData } from "./queue/emailQueue";
import { processSendEmail } from "./queue/emailProcessor";
import { reconcileScheduledEmails } from "./queue/reconcile";
import { indexSentEmail } from "./services/emailSearch";
import { notifyUserOfSentEmail } from "./services/slack";

const log = createLogger("worker");

export interface WorkerHandle {
  close: () => Promise<void>;
}

export async function startWorker(): Promise<WorkerHandle> {
  await reconcileScheduledEmails();

  const worker = new Worker<SendEmailJobData, unknown, typeof SEND_JOB_NAME>(
    EMAIL_QUEUE_NAME,
    (job, token) =>
      processSendEmail(
        job,
        {
          async onSent(email, result) {
            await Promise.allSettled([
              indexSentEmail(email, result),
              notifyUserOfSentEmail(email.userId, email),
            ]);
          },
        },
        token,
      ),
    {
      connection: bullRedisConnection() as unknown as ConnectionOptions,
      concurrency: env.WORKER_CONCURRENCY,
    },
  );

  worker.on("failed", (job, error) => {
    log.error("job failed", {
      jobId: job?.id ?? "unknown",
      attemptsMade: job?.attemptsMade ?? 0,
      error: error.message,
    });
  });
  worker.on("error", (error) => {
    log.error("worker error", { error: error.message });
  });

  log.info("worker started", { concurrency: env.WORKER_CONCURRENCY });

  return {
    close: async () => {
      await worker.close();
      await closeTransports();
    },
  };
}

async function main(): Promise<void> {
  const handle = await startWorker();

  let shuttingDown = false;
  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`received ${signal}, shutting down worker`);
    await handle.close();
    await Promise.allSettled([emailQueue.close(), redis.quit(), prisma.$disconnect()]);
    log.info("worker shutdown complete");
    process.exit(0);
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

if (require.main === module) {
  main().catch((error: unknown) => {
    log.error("worker failed to start", { error: error instanceof Error ? error.stack : String(error) });
    process.exit(1);
  });
}
