import { Queue, type ConnectionOptions, type JobsOptions } from "bullmq";
import { env } from "../config/env";
import { bullRedisConnection } from "../lib/redis";

export const EMAIL_QUEUE_NAME = "email-send";
export const SEND_JOB_NAME = "send-email";

export interface SendEmailJobData {
  emailId: string;
  quotaWindow?: number;
  slot?: number;
}

export const emailQueue = new Queue<SendEmailJobData, unknown, typeof SEND_JOB_NAME>(EMAIL_QUEUE_NAME, {
  connection: bullRedisConnection() as unknown as ConnectionOptions,
  defaultJobOptions: {
    attempts: env.SEND_MAX_ATTEMPTS,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: { age: 7 * 24 * 3600, count: 10000 },
    removeOnFail: { age: 30 * 24 * 3600 },
  },
});

export function sendJobOptions(emailId: string, scheduledAt: Date): JobsOptions {
  return {
    jobId: emailId,
    delay: Math.max(0, scheduledAt.getTime() - Date.now()),
  };
}

export interface EnqueueItem {
  id: string;
  scheduledAt: Date;
  quotaWindow?: number;
  slot?: number;
}

export async function enqueueEmails(emails: EnqueueItem[], chunkSize = 500): Promise<void> {
  for (let index = 0; index < emails.length; index += chunkSize) {
    const chunk = emails.slice(index, index + chunkSize);
    await emailQueue.addBulk(
      chunk.map((email) => ({
        name: SEND_JOB_NAME,
        data: {
          emailId: email.id,
          ...(email.quotaWindow === undefined ? {} : { quotaWindow: email.quotaWindow }),
          ...(email.slot === undefined ? {} : { slot: email.slot }),
        },
        opts: sendJobOptions(email.id, email.scheduledAt),
      })),
    );
  }
}
