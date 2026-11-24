import type { PrismaClient } from "@prisma/client";
import { DelayedError, type Job } from "bullmq";
import { env } from "../config/env";
import { prisma } from "../db/client";
import { sendEmail, type SendResult } from "../mail/mailer";
import { createLogger } from "../lib/logger";
import {
  hourWindowOf,
  hourWindowStart,
  reserveHourlyQuota,
  reserveSpacingSlot,
  SLOT_TOLERANCE_MS,
  type QuotaRequest,
  type SpacingRequest,
} from "../lib/rateLimiter";
import { notifyRateLimit } from "../services/slack";
import type { SendEmailJobData } from "./emailQueue";

const log = createLogger("worker");

export type ProcessOutcome = "sent" | "skipped" | "failed";

export interface SentEmailContext {
  emailId: string;
  userId: string;
  campaignId: string;
  senderId: string;
  senderName: string;
  senderEmail: string;
  recipient: string;
  subject: string;
  body: string;
  sentAt: Date;
  messageId: string | null;
  previewUrl: string | null;
}

export interface ProcessorDependencies {
  client?: PrismaClient;
  sendEmail?: typeof sendEmail;
  reserveHourlyQuota?: (request: QuotaRequest) => Promise<number>;
  reserveSpacingSlot?: (request: SpacingRequest) => Promise<number>;
  notifyRateLimit?: typeof notifyRateLimit;
  now?: () => number;
  onSent?: (email: SentEmailContext, result: SendResult) => Promise<void>;
}

async function deferJob(
  job: Job<SendEmailJobData>,
  token: string | undefined,
  data: SendEmailJobData,
  until: number,
): Promise<never> {
  await job.updateData(data);
  await prisma.email.update({
    where: { id: data.emailId },
    data: { scheduledAt: new Date(until) },
  });
  await job.moveToDelayed(until, token ?? "");
  throw new DelayedError();
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  let lastError: unknown;
  for (let index = 0; index < attempts; index += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 200 * 2 ** index));
    }
  }
  throw lastError;
}

export async function processSendEmail(
  job: Job<SendEmailJobData>,
  dependencies: ProcessorDependencies = {},
  token?: string,
): Promise<ProcessOutcome> {
  const client = dependencies.client ?? prisma;
  const now = dependencies.now?.() ?? Date.now();
  const { emailId } = job.data;

  const email = await client.email.findUnique({
    where: { id: emailId },
    include: { campaign: { include: { sender: true } } },
  });

  if (!email) {
    log.warn("email row not found, dropping job", { emailId });
    return "skipped";
  }
  if (email.status === "SENT" || email.status === "FAILED") {
    return "skipped";
  }
  if (email.status === "SENDING") {
    await client.email.updateMany({
      where: { id: emailId, status: "SENDING" },
      data: {
        status: "FAILED",
        failedAt: new Date(now),
        error: "Send was interrupted; not retried to avoid a duplicate",
      },
    });
    log.warn("found interrupted send, marked failed", { emailId });
    return "failed";
  }

  let { quotaWindow, slot } = job.data;

  if (quotaWindow === undefined) {
    quotaWindow = await (dependencies.reserveHourlyQuota ?? reserveHourlyQuota)({
      senderId: email.campaign.senderId,
      campaignId: email.campaign.id,
      senderHourlyLimit: env.MAX_EMAILS_PER_HOUR_PER_SENDER,
      campaignHourlyLimit: email.campaign.hourlyLimit,
      now,
    });

    if (quotaWindow > hourWindowOf(now)) {
      const scope = email.campaign.hourlyLimit < env.MAX_EMAILS_PER_HOUR_PER_SENDER ? "batch" : "sender";
      const limitValue = scope === "batch" ? email.campaign.hourlyLimit : env.MAX_EMAILS_PER_HOUR_PER_SENDER;
      const nextWindowStart = hourWindowStart(quotaWindow);

      try {
        await (dependencies.notifyRateLimit ?? notifyRateLimit)(
          email.userId,
          { id: email.campaign.senderId, email: email.campaign.sender.email },
          { scope, value: limitValue },
          nextWindowStart,
        );
      } catch (notifyErr) {
        log.warn("rate limit slack notification failed", {
          emailId,
          error: notifyErr instanceof Error ? notifyErr.message : String(notifyErr),
        });
      }

      await deferJob(job, token, { emailId, quotaWindow }, nextWindowStart + email.sequence);
    }
  }

  if (slot === undefined) {
    slot = await (dependencies.reserveSpacingSlot ?? reserveSpacingSlot)({
      senderId: email.campaign.senderId,
      campaignId: email.campaign.id,
      senderGapMs: env.MIN_DELAY_BETWEEN_SENDS_MS,
      campaignGapMs: email.campaign.delayMs,
      now,
    });
  }
  if (slot > now + SLOT_TOLERANCE_MS) {
    await deferJob(job, token, { emailId, quotaWindow, slot }, slot);
  }

  const claim = await client.email.updateMany({
    where: { id: emailId, status: "SCHEDULED" },
    data: { status: "SENDING", attempts: { increment: 1 } },
  });
  if (claim.count === 0) {
    return "skipped";
  }

  let result: SendResult;
  try {
    const campaignAttachments = Array.isArray(email.campaign.attachments)
      ? (email.campaign.attachments as any[])
      : undefined;

    result = await (dependencies.sendEmail ?? sendEmail)(email.campaign.sender, {
      id: email.id,
      recipient: email.recipient,
      subject: email.campaign.subject,
      body: email.campaign.body,
      attachments: campaignAttachments,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);

    if (finalAttempt) {
      await client.email.update({
        where: { id: emailId },
        data: { status: "FAILED", failedAt: new Date(now), error: message },
      });
      log.error("send failed permanently", { emailId, error: message });
      return "failed";
    }

    await client.email.update({
      where: { id: emailId },
      data: { status: "SCHEDULED", error: message },
    });
    await job.updateData({ emailId });
    log.warn("send failed, will retry", { emailId, attempt: job.attemptsMade + 1, error: message });
    throw error;
  }

  const sentAt = new Date(now);
  await withRetry(() =>
    client.email.update({
      where: { id: emailId },
      data: {
        status: "SENT",
        sentAt,
        messageId: result.messageId,
        previewUrl: result.previewUrl,
        error: null,
      },
    }),
  );

  if (dependencies.onSent) {
    try {
      await dependencies.onSent(
        {
          emailId: email.id,
          userId: email.userId,
          campaignId: email.campaignId,
          senderId: email.campaign.senderId,
          senderName: email.campaign.sender.name,
          senderEmail: email.campaign.sender.email,
          recipient: email.recipient,
          subject: email.campaign.subject,
          body: email.campaign.body,
          sentAt,
          messageId: result.messageId,
          previewUrl: result.previewUrl,
        },
        result,
      );
    } catch (error) {
      log.warn("post-send hook failed", {
        emailId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  log.info("sent", { emailId, to: email.recipient, sender: email.campaign.sender.email });
  return "sent";
}
