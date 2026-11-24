import "dotenv/config";
import { z } from "zod";
import { prisma } from "../src/db/client";
import { createEtherealSender, getSenderCredentials } from "../src/services/senders";

process.env.ETHEREAL_CACHE = "no";

const argsSchema = z.object({
  count: z.coerce.number().int().min(1).max(50).default(2),
});

async function main(): Promise<void> {
  const parsed = argsSchema.safeParse({ count: process.argv[2] ?? 2 });
  if (!parsed.success) throw new Error("Count must be a whole number between 1 and 50");

  const user = await prisma.user.findFirst({
    orderBy: { createdAt: "desc" },
    select: { id: true, email: true },
  });
  if (!user) throw new Error("Log in once with Google first");

  const existing = await prisma.sender.findMany({
    where: { userId: user.id, email: { endsWith: "@ethereal.email" } },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, email: true },
  });

  const created = [];
  const missing = Math.max(0, parsed.data.count - existing.length);
  for (let index = 0; index < missing; index += 1) {
    const sender = await createEtherealSender(
      user.id,
      `Ethereal Sender ${existing.length + index + 1}`,
    );
    created.push(sender);
  }

  const senders = [...existing, ...created].slice(0, parsed.data.count);
  console.log(`Ethereal senders for ${user.email}:`);

  for (const sender of senders) {
    const credentials = await getSenderCredentials(user.id, sender.id);
    const createdSender = created.some((item) => item.id === sender.id);
    console.log(`${createdSender ? "Created" : "Using"} ${sender.name} <${sender.email}>`);
    console.log(`  Login: ${credentials.user}`);
    console.log(`  Password: ${credentials.password}`);
    console.log("  Inbox: https://ethereal.email/login");
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Could not create Ethereal senders");
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
