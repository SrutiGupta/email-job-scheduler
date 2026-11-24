import { randomUUID } from "node:crypto";
import nodemailer, { type TestAccount } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/db/client";
import { decrypt } from "../src/lib/crypto";
import { NotFoundError } from "../src/lib/errors";
import { createEtherealSender, getSenderCredentials } from "../src/services/senders";

const account = {
  user: "ethereal-test@example.test",
  pass: "ethereal-test-password",
  smtp: { host: "ethereal.email", port: 587, secure: false },
  imap: { host: "", port: 0, secure: false },
  pop3: { host: "", port: 0, secure: false },
  web: "https://ethereal.email/login",
} satisfies TestAccount;

describe("Ethereal sender service", () => {
  let userId: string;
  let otherUserId: string;

  beforeEach(async () => {
    vi.spyOn(nodemailer, "createTestAccount").mockResolvedValue(account);

    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: {
        googleId: `ethereal-test-${suffix}`,
        email: `ethereal-user-${suffix}@example.test`,
        name: "Ethereal Test User",
      },
      select: { id: true },
    });
    const otherUser = await prisma.user.create({
      data: {
        googleId: `other-ethereal-test-${suffix}`,
        email: `other-ethereal-user-${suffix}@example.test`,
        name: "Other Test User",
      },
      select: { id: true },
    });

    userId = user.id;
    otherUserId = otherUser.id;
  });

  afterEach(async () => {
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  it("creates a real sender and returns only public fields", async () => {
    const sender = await createEtherealSender(userId, "Support", 50);

    expect(nodemailer.createTestAccount).toHaveBeenCalledOnce();
    expect(sender).toEqual({
      id: expect.any(String),
      name: "Support",
      email: account.user,
    });

    const stored = await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } });
    expect(stored.smtpHost).toBe(account.smtp.host);
    expect(stored.smtpPort).toBe(account.smtp.port);
    expect(stored.smtpUser).toBe(account.user);
    expect(decrypt(stored.smtpPassEnc)).toBe(account.pass);
  });

  it("returns credentials only to the sender owner", async () => {
    const sender = await createEtherealSender(userId);

    await expect(getSenderCredentials(otherUserId, sender.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(getSenderCredentials(userId, sender.id)).resolves.toEqual({
      user: account.user,
      password: account.pass,
    });
  });

  it("rejects invalid Ethereal sender options", async () => {
    await expect(createEtherealSender(userId, "")).rejects.toThrow();
    expect(nodemailer.createTestAccount).not.toHaveBeenCalled();
  });
});
