import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/client";
import { encrypt } from "../lib/crypto";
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

export type CreateSenderInput = z.infer<typeof createSenderSchema>;
export type UpdateSenderInput = z.infer<typeof updateSenderSchema>;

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

export async function listSenders(userId: string): Promise<SenderView[]> {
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
