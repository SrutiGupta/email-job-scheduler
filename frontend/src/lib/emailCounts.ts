import type { EmailCounts, MailboxCounts } from "@/types/api";

export function toMailboxCounts(counts: EmailCounts | null | undefined): MailboxCounts | undefined {
  if (!counts) return undefined;
  return {
    scheduled: counts.scheduled + (counts.sending ?? 0),
    sent: counts.sent + (counts.failed ?? 0),
  };
}
