import { Prisma } from "@prisma/client";
import nodemailer, { type TestAccount } from "nodemailer";
import { z } from "zod";
import { prisma } from "../db/client";
import { decrypt, encrypt } from "../lib/crypto";
import { ConflictError, NotFoundError } from "../lib/errors";

export const createSenderSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email(),
  smtpHost: z.string().trim().min(1).max(255),
  smtpPort: z.coerce.number().int().min(1).max(65535),
  smtpUser: z.string().trim().min(1).max(320),
  smtpPass: z.string().min(1).max(1000),
  hourlyLimit: z.coerce.number().int().min(1).max(10000).nullish(),
});

export const updateSenderSchema = createSenderSchema.partial();

export const createEtherealSenderSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  hourlyLimit: z.coerce.number().int().min(1).max(10000).optional(),
});

export type CreateSenderInput = z.infer<typeof createSenderSchema>;
export type UpdateSenderInput = z.infer<typeof updateSenderSchema>;
export type CreateEtherealSenderInput = z.infer<typeof createEtherealSenderSchema>;

const senderSelect = {
  id: true,
  name: true,
  email: true,
  smtpHost: true,
  smtpPort: true,
  hourlyLimit: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type SenderView = {
  id: string;
  name: string;
  email: string;
  smtpHost: string;
  smtpPort: number;
  hourlyLimit: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export type EtherealSenderView = {
  id: string;
  name: string;
  email: string;
};

export type SenderCredentials = {
  user: string;
  password: string;
};

export async function ensureUserSender(userId: string): Promise<SenderView> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true },
  });
  if (!user) throw new NotFoundError("User not found");

  const existing = await prisma.sender.findFirst({
    where: { userId, email: user.email },
    select: senderSelect,
  });
  if (existing) return existing;

  const placeholder = await prisma.sender.findFirst({
    where: { userId, email: { endsWith: "@ethereal.email" } },
    select: { id: true },
  });

  if (placeholder) {
    return prisma.sender.update({
      where: { id: placeholder.id },
      data: { email: user.email, name: user.name },
      select: senderSelect,
    });
  }

  const account: TestAccount = await nodemailer.createTestAccount();
  return createSender(userId, {
    name: user.name,
    email: user.email,
    smtpHost: account.smtp.host,
    smtpPort: account.smtp.port,
    smtpUser: account.user,
    smtpPass: account.pass,
  });
}

export async function listSenders(userId: string): Promise<SenderView[]> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });

  if (user) {
    await ensureUserSender(userId);
    return prisma.sender.findMany({
      where: { userId, email: user.email },
      select: senderSelect,
      orderBy: { createdAt: "asc" },
    });
  }

  return prisma.sender.findMany({
    where: { userId },
    select: senderSelect,
    orderBy: { createdAt: "asc" },
  });
}

export async function getSender(userId: string, id: string): Promise<SenderView> {
  const sender = await prisma.sender.findFirst({ where: { id, userId }, select: senderSelect });
  if (!sender) throw new NotFoundError("Sender not found");
  return sender;
}

export async function createSender(userId: string, input: CreateSenderInput): Promise<SenderView> {
  try {
    return await prisma.sender.create({
      data: {
        userId,
        name: input.name,
        email: input.email,
        smtpHost: input.smtpHost,
        smtpPort: input.smtpPort,
        smtpUser: input.smtpUser,
        smtpPassEnc: encrypt(input.smtpPass),
        hourlyLimit: input.hourlyLimit ?? null,
      },
      select: senderSelect,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError("Sender email already exists");
    }
    throw error;
  }
}

export async function createEtherealSender(
  userId: string,
  name?: string,
  hourlyLimit?: number,
): Promise<EtherealSenderView> {
  const input = createEtherealSenderSchema.parse({ name, hourlyLimit });
  const account: TestAccount = await nodemailer.createTestAccount();

  if (!account.user || !account.pass || !account.smtp.host || !account.smtp.port) {
    throw new Error("Ethereal did not return complete SMTP credentials");
  }

  const sender = await createSender(userId, {
    name: input.name ?? "Ethereal Sender",
    email: account.user,
    smtpHost: account.smtp.host,
    smtpPort: account.smtp.port,
    smtpUser: account.user,
    smtpPass: account.pass,
    hourlyLimit: input.hourlyLimit ?? null,
  });

  return { id: sender.id, name: sender.name, email: sender.email };
}

export async function getSenderCredentials(userId: string, id: string): Promise<SenderCredentials> {
  const sender = await prisma.sender.findFirst({
    where: { id, userId },
    select: { smtpUser: true, smtpPassEnc: true },
  });
  if (!sender) throw new NotFoundError("Sender not found");
  return { user: sender.smtpUser, password: decrypt(sender.smtpPassEnc) };
}

export async function updateSender(userId: string, id: string, input: UpdateSenderInput): Promise<SenderView> {
  const data: Prisma.SenderUpdateManyMutationInput = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.email !== undefined) data.email = input.email;
  if (input.smtpHost !== undefined) data.smtpHost = input.smtpHost;
  if (input.smtpPort !== undefined) data.smtpPort = input.smtpPort;
  if (input.smtpUser !== undefined) data.smtpUser = input.smtpUser;
  if (input.smtpPass !== undefined) data.smtpPassEnc = encrypt(input.smtpPass);
  if (input.hourlyLimit !== undefined) data.hourlyLimit = input.hourlyLimit;

  try {
    const result = await prisma.sender.updateMany({ where: { id, userId }, data });
    if (result.count === 0) throw new NotFoundError("Sender not found");
    return getSender(userId, id);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError("Sender email already exists");
    }
    throw error;
  }
}

export async function deleteSender(userId: string, id: string): Promise<void> {
  try {
    const result = await prisma.sender.deleteMany({ where: { id, userId } });
    if (result.count === 0) throw new NotFoundError("Sender not found");
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      throw new ConflictError("Sender is used by existing campaigns");
    }
    throw error;
  }
}
