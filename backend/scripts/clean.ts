import { PrismaClient } from "@prisma/client";
import { emailQueue } from "../src/queue/emailQueue"; // adjust to your actual export
import { Client as EsClient } from "@elastic/elasticsearch";
import Redis from "ioredis";

const prisma = new PrismaClient();

async function main() {
  const args = process.argv.slice(2);
  const confirmed = args.includes("--yes");
  const full = args.includes("--full"); // also reset rate-limit counters + Slack dedupe keys

  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run clean in production.");
  }
  if (!confirmed) {
    console.log("This deletes ALL campaigns/emails, queued jobs and search index.");
    console.log("Stop the worker first, then re-run with --yes");
    process.exit(1);
  }

  // 1. Postgres: emails before campaigns (FK order). Users, senders, Slack connection are kept.
  const emails = await prisma.email.deleteMany();
  const campaigns = await prisma.campaign.deleteMany();
  console.log(`Postgres: removed ${emails.count} emails, ${campaigns.count} campaigns`);

  // 2. BullMQ: remove every job in every state
  await emailQueue.obliterate({ force: true });
  console.log("BullMQ: queue obliterated");

  // 3. Elasticsearch: drop all docs but keep the index and mapping
  const es = new EsClient({ node: process.env.ELASTICSEARCH_URL! });
  const index = process.env.ELASTICSEARCH_INDEX ?? "emails"; // use your real index name
  await es.deleteByQuery({
    index,
    query: { match_all: {} },
    refresh: true,
    ignore_unavailable: true,
  } as any);
  console.log(`Elasticsearch: cleared index "${index}"`);

  // 4. Optional: reset rate-limit counters and Slack dedupe keys
  if (full) {
    const redis = new Redis(process.env.REDIS_URL!);
    const stream = redis.scanStream({ match: "ratelimit:*" }); // use your real key prefixes
    for await (const keys of stream) if (keys.length) await redis.del(...keys);
    await redis.quit();
    console.log("Redis: rate-limit keys reset");
  }
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => {
    await prisma.$disconnect();
    await emailQueue.close();
  });