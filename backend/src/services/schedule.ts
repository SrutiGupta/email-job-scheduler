import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/client";
import { ConflictError, NotFoundError } from "../lib/errors";
import { enqueueEmails } from "../queue/emailQueue";

export const MAX_RECIPIENTS_PER_REQUEST = 10000;
const INSERT_CHUNK = 1000;

export const attachmentSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(100),
  content: z.string().min(1), // base64 string
  size: z.number().int().nonnegative().optional(),
});

export type EmailAttachmentInput = z.infer<typeof attachmentSchema>;

export const scheduleSchema = z.object({
  senderId: z.string().uuid(),
  subject: z.string().trim().min(1).max(300),
  body: z.string().min(1).max(100000),
  attachments: z.array(attachmentSchema).max(10).optional(),
  recipients: z
    .array(z.string().trim().toLowerCase().email())
    .min(1)
    .max(MAX_RECIPIENTS_PER_REQUEST),
  startAt: z.coerce.date(),
  delaySeconds: z.coerce.number().int().min(0).max(3600),
  hourlyLimit: z.coerce.number().int().min(1).max(10000),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
});

export type ScheduleInput = z.infer<typeof scheduleSchema>;

export interface ScheduleResult {
  campaignId: string;
  count: number;
  duplicatesRemoved: number;
  firstSendAt: Date;
  lastSendAt: Date;
  replayed: boolean;
}

export interface ScheduleDependencies {
  client?: PrismaClient;
  enqueue?: typeof enqueueEmails;
  now?: () => number;
}

function toResult(
  campaignId: string,
  emails: { scheduledAt: Date }[],
  duplicatesRemoved: number,
  replayed: boolean,
): ScheduleResult {
  const ordered = [...emails].sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  return {
    campaignId,
    count: ordered.length,
    duplicatesRemoved,
    firstSendAt: ordered[0]?.scheduledAt ?? new Date(0),
    lastSendAt: ordered[ordered.length - 1]?.scheduledAt ?? new Date(0),
    replayed,
  };
}

async function findByIdempotencyKey(
  client: PrismaClient,
  userId: string,
  key: string,
): Promise<ScheduleResult | null> {
  const campaign = await client.campaign.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
    include: { emails: { select: { scheduledAt: true }, orderBy: { sequence: "asc" } } },
  });
  if (!campaign) return null;
  return toResult(campaign.id, campaign.emails, 0, true);
}

export async function scheduleCampaign(
  userId: string,
  input: ScheduleInput,
  dependencies: ScheduleDependencies = {},
): Promise<ScheduleResult> {
  const client = dependencies.client ?? prisma;
  const enqueue = dependencies.enqueue ?? enqueueEmails;
  const now = dependencies.now?.() ?? Date.now();

  const sender = await client.sender.findFirst({
    where: { id: input.senderId, userId },
    select: { id: true },
  });
  if (!sender) throw new NotFoundError("Sender not found");

  const recipients = [...new Set(input.recipients.map((recipient) => recipient.trim().toLowerCase()))];
  const firstSendAt = new Date(Math.max(input.startAt.getTime(), now));
  const delayMs = input.delaySeconds * 1000;

  if (input.idempotencyKey) {
    const existing = await findByIdempotencyKey(client, userId, input.idempotencyKey);
    if (existing) {
      return { ...existing, duplicatesRemoved: input.recipients.length - recipients.length };
    }
  }

  const campaignId = randomUUID();
  const rows = recipients.map((recipient, index) => {
    const scheduledAt = new Date(firstSendAt.getTime() + index * delayMs);
    return {
      id: randomUUID(),
      campaignId,
      userId,
      recipient,
      sequence: index,
      requestedAt: scheduledAt,
      scheduledAt,
    };
  });

  try {
    await client.$transaction(async (tx) => {
      await tx.campaign.create({
        data: {
          id: campaignId,
          userId,
          senderId: sender.id,
          subject: input.subject,
          body: input.body,
          attachments: input.attachments && input.attachments.length > 0 ? (input.attachments as any) : undefined,
          startAt: firstSendAt,
          delayMs,
          hourlyLimit: input.hourlyLimit,
          idempotencyKey: input.idempotencyKey ?? null,
        },
      });

      for (let index = 0; index < rows.length; index += INSERT_CHUNK) {
        await tx.email.createMany({ data: rows.slice(index, index + INSERT_CHUNK) });
      }
    });
  } catch (error) {
    if (
      input.idempotencyKey &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const existing = await findByIdempotencyKey(client, userId, input.idempotencyKey);
      if (existing) {
        return { ...existing, duplicatesRemoved: input.recipients.length - recipients.length };
      }
    }
    throw error;
  }

  await enqueue(rows.map((row) => ({ id: row.id, scheduledAt: row.scheduledAt })));

  return toResult(
    campaignId,
    rows,
    input.recipients.length - recipients.length,
    false,
  );
}
