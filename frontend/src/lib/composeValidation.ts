import {
  MAX_BODY_LENGTH,
  MAX_DELAY_SECONDS,
  MAX_HOURLY_LIMIT,
  MAX_RECIPIENTS,
  MAX_SUBJECT_LENGTH,
} from "@/lib/scheduleLimits";

import type { EmailAttachment } from "@/types/api";

export interface ComposeFormValues {
  senderId: string;
  recipients: string[];
  subject: string;
  body: string;
  delaySeconds: string;
  hourlyLimit: string;
  sendAt: Date | null;
  attachments?: EmailAttachment[];
}

export function validateComposeForm(form: ComposeFormValues, now = Date.now()): string | null {
  if (!form.senderId) return "Choose a sender";
  if (form.recipients.length === 0) return "Add at least one recipient or upload a list";
  if (form.recipients.length > MAX_RECIPIENTS) return `Use at most ${MAX_RECIPIENTS.toLocaleString()} recipients`;
  if (!form.subject.trim()) return "Subject is required";
  if (form.subject.trim().length > MAX_SUBJECT_LENGTH) return `Subject must be ${MAX_SUBJECT_LENGTH} characters or fewer`;
  if (!form.body) return "Write a message";
  if (form.body.length > MAX_BODY_LENGTH) return `Message must be ${MAX_BODY_LENGTH.toLocaleString()} characters or fewer`;

  const delay = Number(form.delaySeconds || 0);
  if (!Number.isInteger(delay) || delay < 0 || delay > MAX_DELAY_SECONDS) {
    return `Delay must be between 0 and ${MAX_DELAY_SECONDS} seconds`;
  }

  const hourlyLimit = Number(form.hourlyLimit);
  if (!Number.isInteger(hourlyLimit) || hourlyLimit < 1 || hourlyLimit > MAX_HOURLY_LIMIT) {
    return `Set an hourly limit between 1 and ${MAX_HOURLY_LIMIT.toLocaleString()}`;
  }

  if (form.sendAt && form.sendAt.getTime() < now - 60_000) return "The scheduled time is in the past";
  return null;
}
