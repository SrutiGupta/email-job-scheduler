import type { PrismaClient } from "@prisma/client";
import { prisma } from "../db/client";
import { createLogger } from "../lib/logger";
import { hourWindowOf } from "../lib/rateLimiter";
import { emailQueue, enqueueEmails } from "./emailQueue";

const log = createLogger("reconcile");
const BATCH = 500;

interface ReconcileJob {
  getState(): Promise<string>;
  remove(): Promise<unknown>;
}

export interface ReconcileDependencies {
  client?: PrismaClient;
  getJob?: (id: string) => Promise<ReconcileJob | undefined>;
  enqueue?: typeof enqueueEmails;
}

async function failOrphanedSends(
  client: PrismaClient,
  getJob: (id: string) => Promise<ReconcileJob | undefined>,
): Promise<number> {
  const rows = await client.email.findMany({
    where: { status: "SENDING" },
    select: { id: true },
  });
  const orphaned: string[] = [];

  for (const row of rows) {
    const job = await getJob(row.id);
    if (!job) orphaned.push(row.id);
  }

  if (orphaned.length === 0) return 0;
  await client.email.updateMany({
    where: { id: { in: orphaned }, status: "SENDING" },
    data: {
      status: "FAILED",
      failedAt: new Date(),
      error: "Send outcome unknown after restart",
    },
  });
  return orphaned.length;
}

export async function reconcileScheduledEmails(dependencies: ReconcileDependencies = {}): Promise<number> {
  const client = dependencies.client ?? prisma;
  const enqueue = dependencies.enqueue ?? enqueueEmails;
  const getJob =
    dependencies.getJob ??
    (async (id: string) => (await emailQueue.getJob(id)) as unknown as ReconcileJob | undefined);

  let restored = 0;
  let cursor: string | undefined;

  for (;;) {
    const rows = await client.email.findMany({
      where: { status: "SCHEDULED" },
      select: { id: true, scheduledAt: true, requestedAt: true },
      orderBy: { id: "asc" },
      take: BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const missing: typeof rows = [];
    await Promise.all(
      rows.map(async (row) => {
        const job = await getJob(row.id);
        if (!job) {
          missing.push(row);
          return;
        }
        const state = await job.getState();
        if (state === "completed" || state === "failed") {
          await job.remove();
          missing.push(row);
        }
      }),
    );

    if (missing.length > 0) {
      await enqueue(
        missing.map((row) => ({
          id: row.id,
          scheduledAt: row.scheduledAt,
          ...(row.scheduledAt.getTime() !== row.requestedAt.getTime()
            ? { quotaWindow: hourWindowOf(row.scheduledAt.getTime()) }
            : {}),
        })),
      );
      restored += missing.length;
    }
  }

  const orphaned = await failOrphanedSends(client, getJob);
  if (restored > 0) log.info("re-enqueued scheduled emails", { restored });
  if (orphaned > 0) log.warn("failed orphaned sends", { orphaned });
  if (restored === 0 && orphaned === 0) log.info("queue already in sync with database");
  return restored;
}
