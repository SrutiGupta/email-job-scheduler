import type { Client } from "@elastic/elasticsearch";
import { env } from "../config/env";
import { elasticsearch } from "../lib/elasticsearch";
import type { SentEmailContext } from "../queue/emailProcessor";
import type { SendResult } from "../mail/mailer";

export interface EmailSearchDocument {
  id: string;
  userId: string;
  campaignId: string;
  senderId: string;
  senderName: string;
  senderEmail: string;
  recipient: string;
  subject: string;
  body: string;
  sentAt: string;
  messageId: string | null;
  previewUrl: string | null;
  status: "SENT";
}

export interface EmailSearchHit {
  id: string;
  campaignId: string;
  recipient: string;
  subject: string;
  sentAt: string;
  previewUrl: string | null;
  score: number | null;
}

export interface SearchEmailsOptions {
  query: string;
  from?: number;
  size?: number;
}

export async function ensureEmailIndex(client: Client = elasticsearch): Promise<void> {
  const exists = await client.indices.exists({ index: env.ELASTICSEARCH_INDEX });
  if (exists) return;

  await client.indices.create({
    index: env.ELASTICSEARCH_INDEX,
    mappings: {
      properties: {
        id: { type: "keyword" },
        userId: { type: "keyword" },
        campaignId: { type: "keyword" },
        senderId: { type: "keyword" },
        senderName: { type: "text" },
        senderEmail: { type: "keyword" },
        recipient: { type: "text", fields: { keyword: { type: "keyword" } } },
        subject: { type: "text" },
        body: { type: "text" },
        sentAt: { type: "date" },
        messageId: { type: "keyword" },
        previewUrl: { type: "keyword" },
        status: { type: "keyword" },
      },
    },
  });
}

export async function indexSentEmail(
  email: SentEmailContext,
  result: SendResult,
  client: Client = elasticsearch,
): Promise<void> {
  await ensureEmailIndex(client);
  const document: EmailSearchDocument = {
    id: email.emailId,
    userId: email.userId,
    campaignId: email.campaignId,
    senderId: email.senderId,
    senderName: email.senderName,
    senderEmail: email.senderEmail,
    recipient: email.recipient,
    subject: email.subject,
    body: email.body,
    sentAt: email.sentAt.toISOString(),
    messageId: result.messageId,
    previewUrl: result.previewUrl,
    status: "SENT",
  };
  await client.index({
    index: env.ELASTICSEARCH_INDEX,
    id: email.emailId,
    document,
    refresh: "false",
  });
}

export async function searchEmails(
  userId: string,
  options: SearchEmailsOptions,
  client: Client = elasticsearch,
): Promise<EmailSearchHit[]> {
  await ensureEmailIndex(client);
  const query = options.query.trim();
  const response = await client.search<EmailSearchDocument>({
    index: env.ELASTICSEARCH_INDEX,
    from: options.from ?? 0,
    size: options.size ?? 20,
    query: {
      bool: {
        filter: [{ term: { userId } }, { term: { status: "SENT" } }],
        ...(query
          ? {
              must: [
                {
                  multi_match: {
                    query,
                    fields: ["subject^3", "recipient^2", "body", "senderEmail"],
                    type: "best_fields",
                    fuzziness: "AUTO",
                  },
                },
              ],
            }
          : {}),
      },
    },
    sort: [{ sentAt: { order: "desc" } }],
  });

  return response.hits.hits.flatMap((hit) => {
    if (!hit._source) return [];
    return [
      {
        id: hit._source.id,
        campaignId: hit._source.campaignId,
        recipient: hit._source.recipient,
        subject: hit._source.subject,
        sentAt: hit._source.sentAt,
        previewUrl: hit._source.previewUrl,
        score: hit._score ?? null,
      },
    ];
  });
}
