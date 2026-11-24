import "dotenv/config";
import nodemailer from "nodemailer";
import { prisma } from "../src/db/client";
import { encrypt } from "../src/lib/crypto";

process.env.ETHEREAL_CACHE = "no";

const names = ["Growth Team", "Founder Desk", "Partnerships", "Customer Success", "Events"];

async function main(): Promise<void> {
  const rawCount = process.argv[2] ?? "2";
  const count = Number(rawCount);
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    throw new Error("Sender count must be an integer between 1 and 50");
  }

  const userEmail = process.argv[3];
  const user = userEmail
    ? await prisma.user.findUnique({ where: { email: userEmail } })
    : await prisma.user.findFirst({ orderBy: { createdAt: "asc" } });
  if (!user) {
    throw new Error("No user found; log in first or pass a user email as the second argument");
  }

  for (let index = 0; index < count; index += 1) {
    const account = await nodemailer.createTestAccount();
    await prisma.sender.create({
      data: {
        userId: user.id,
        name: names[index % names.length]!,
        email: account.email,
        smtpHost: account.smtp.host,
        smtpPort: account.smtp.port,
        smtpUser: account.smtp.user,
        smtpPassEnc: encrypt(account.smtp.pass),
      },
    });
    console.log(`created sender ${account.email} for ${user.email}`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
