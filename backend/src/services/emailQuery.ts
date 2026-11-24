import { EmailStatus, type Prisma } from "@prisma/client";
import { prisma } from "../db/client";

export type EmailListKind = "scheduled" | "sent";

const STATUSES: Record<EmailListKind, EmailStatus[]> = {
  scheduled: [EmailStatus.SCHEDULED, EmailStatus.SENDING],
  sent: [EmailStatus.SENT, EmailStatus.FAILED],
};

export interface ListParams {
  userId: string;
  kind: EmailListKind;
  search?: string;
  status?: EmailStatus;
  page: number;
  pageSize: number;
}

function toPreview(html: string, max = 140): string {
  const text = html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export async function listEmails({ userId, kind, search, status, page, pageSize }: ListParams) {
  const statuses = status ? STATUSES[kind].filter((value) => value === status) : STATUSES[kind];
  const where: Prisma.EmailWhereInput = {
    userId,
    status: { in: statuses },
    ...(search
      ? {
          OR: [
            { recipient: { contains: search, mode: "insensitive" } },
            { campaign: { subject: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const orderBy: Prisma.EmailOrderByWithRelationInput[] =
    kind === "scheduled" ? [{ scheduledAt: "asc" }, { sequence: "asc" }] : [{ updatedAt: "desc" }];

  const [rows, total] = await Promise.all([
    prisma.email.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        campaign: {
          select: {
            subject: true,
            body: true,
            sender: { select: { name: true, email: true } },
          },
        },
      },
    }),
    prisma.email.count({ where }),
  ]);

  return {
    items: rows.map((email) => ({
      id: email.id,
      recipient: email.recipient,
      subject: email.campaign.subject,
      preview: toPreview(email.campaign.body),
      status: email.status,
      requestedAt: email.requestedAt,
      scheduledAt: email.scheduledAt,
      sentAt: email.sentAt,
      failedAt: email.failedAt,
      error: email.error,
      previewUrl: email.previewUrl,
      sender: email.campaign.sender,
    })),
    total,
    page,
    pageSize,
  };
}

export async function countEmails(userId: string) {
  const grouped = await prisma.email.groupBy({
    by: ["status"],
    where: { userId },
    _count: { _all: true },
  });
  const counts = { scheduled: 0, sending: 0, sent: 0, failed: 0 };
  for (const group of grouped) {
    if (group.status === EmailStatus.SCHEDULED) counts.scheduled += group._count._all;
    else if (group.status === EmailStatus.SENDING) counts.sending += group._count._all;
    else if (group.status === EmailStatus.SENT) counts.sent += group._count._all;
    else counts.failed += group._count._all;
  }
  return counts;
}

export async function getEmail(userId: string, id: string) {
  const email = await prisma.email.findFirst({
    where: { id, userId },
    select: {
      id: true,
      recipient: true,
      status: true,
      requestedAt: true,
      scheduledAt: true,
      sentAt: true,
      failedAt: true,
      error: true,
      previewUrl: true,
      messageId: true,
      attempts: true,
      campaign: {
        select: {
          id: true,
          subject: true,
          body: true,
          attachments: true,
          sender: { select: { name: true, email: true } },
        },
      },
    },
  });
  if (!email) return null;
  return {
    id: email.id,
    campaignId: email.campaign.id,
    recipient: email.recipient,
    subject: email.campaign.subject,
    body: email.campaign.body,
    attachments: (email.campaign.attachments as unknown as Array<{ filename: string; contentType: string; content: string; size?: number }> | null) ?? [],
    status: email.status,
    requestedAt: email.requestedAt,
    scheduledAt: email.scheduledAt,
    sentAt: email.sentAt,
    failedAt: email.failedAt,
    error: email.error,
    previewUrl: email.previewUrl,
    messageId: email.messageId,
    attempts: email.attempts,
    sender: email.campaign.sender,
  };
}
