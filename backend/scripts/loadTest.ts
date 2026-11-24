import { prisma } from "../src/db/client";
import { redis } from "../src/lib/redis";
import { emailQueue } from "../src/queue/emailQueue";
import { scheduleCampaign } from "../src/services/schedule";

async function main(): Promise<void> {
  const count = Number(process.argv[2] ?? 1000);
  const hourlyLimit = Number(process.argv[3] ?? 20);
  const delaySeconds = Number(process.argv[4] ?? 0);

  if (!Number.isInteger(count) || count < 1 || count > 10000) {
    throw new Error("count must be an integer between 1 and 10000");
  }
  if (!Number.isInteger(hourlyLimit) || hourlyLimit < 1) {
    throw new Error("hourlyLimit must be a positive integer");
  }
  if (!Number.isFinite(delaySeconds) || delaySeconds < 0) {
    throw new Error("delaySeconds must be a non-negative number");
  }

  const sender = await prisma.sender.findFirst({ orderBy: { createdAt: "asc" } });
  if (!sender) throw new Error("Run npm run senders:create first");

  const recipients = Array.from({ length: count }, (_, index) => `lead${index + 1}@example.test`);
  const started = Date.now();
  const result = await scheduleCampaign(sender.userId, {
    senderId: sender.id,
    subject: `Load test (${count} emails)`,
    body: "<p>Hello from the load test.</p>",
    recipients,
    startAt: new Date(),
    delaySeconds,
    hourlyLimit,
    idempotencyKey: `load-test-${Date.now()}-${randomSuffix()}`,
  });

  console.log(`scheduled ${result.count} emails in ${Date.now() - started} ms`);
  console.log(`campaign ${result.campaignId}, hourly limit ${hourlyLimit}, delay ${delaySeconds}s`);
  console.log("job counts:", await emailQueue.getJobCounts("delayed", "waiting", "active", "completed"));
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 10);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled([emailQueue.close(), redis.quit(), prisma.$disconnect()]);
  });
