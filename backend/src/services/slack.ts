import { decrypt, encrypt } from "../lib/crypto";
import { createLogger } from "../lib/logger";
import { env } from "../config/env";
import { prisma } from "../db/client";
import { redis } from "../lib/redis";
import { hourWindowOf } from "../lib/rateLimiter";
import { UnauthorizedError } from "../lib/errors";
import type { SentEmailContext } from "../queue/emailProcessor";

const log = createLogger("slack");
const SLACK_AUTHORIZE_URL = "https://slack.com/oauth/v2/authorize";
const SLACK_OAUTH_URL = "https://slack.com/api/oauth.v2.access";
const SLACK_SCOPES = "incoming-webhook";

export interface SlackProfile {
  webhookUrl: string;
  channelName: string | null;
  teamName: string | null;
}

export interface SlackConnectionView {
  id: string;
  channelName: string | null;
  teamName: string | null;
  webhookUrl?: string;
  connectedAt: Date;
  disabledAt: Date | null;
}

export interface SlackDependencies {
  client?: typeof prisma;
  redisClient?: typeof redis;
  fetchFn?: typeof fetch;
}

export function slackConfigured(): boolean {
  return Boolean(env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET);
}

export function slackAuthorizationUrl(state: string): string {
  const url = new URL(SLACK_AUTHORIZE_URL);
  url.searchParams.set("client_id", env.SLACK_CLIENT_ID ?? "");
  url.searchParams.set("redirect_uri", env.SLACK_REDIRECT_URI);
  url.searchParams.set("scope", SLACK_SCOPES);
  url.searchParams.set("state", state);
  return url.toString();
}

export const slackAuthorizeUrl = slackAuthorizationUrl;

export async function exchangeSlackCode(code: string, fetchFn: typeof fetch = fetch): Promise<SlackProfile> {
  if (!slackConfigured()) {
    throw new UnauthorizedError("Slack OAuth is not configured on the server");
  }

  const body = new URLSearchParams({
    client_id: env.SLACK_CLIENT_ID!,
    client_secret: env.SLACK_CLIENT_SECRET!,
    code,
    redirect_uri: env.SLACK_REDIRECT_URI,
  });
  const response = await fetchFn(SLACK_OAUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) {
    throw new UnauthorizedError("Slack OAuth token exchange failed");
  }

  const data = (await response.json()) as {
    ok?: boolean;
    error?: string;
    incoming_webhook?: { url?: string; channel?: string };
    team?: { name?: string };
  };
  if (!data.ok || !data.incoming_webhook?.url) {
    throw new UnauthorizedError(data.error ?? "Slack did not return an incoming webhook");
  }

  return {
    webhookUrl: data.incoming_webhook.url,
    channelName: data.incoming_webhook.channel ?? null,
    teamName: data.team?.name ?? null,
  };
}

/** Save or update a Slack connection using Prisma ORM */
export async function saveSlackConnection(
  userId: string,
  teamName: string | null,
  channel: string | null,
  webhookUrl: string,
  dependencies: SlackDependencies = {},
): Promise<SlackConnectionView> {
  const client = dependencies.client ?? prisma;
  const connection = await client.slackConnection.upsert({
    where: { userId },
    create: {
      userId,
      webhookUrlEnc: encrypt(webhookUrl),
      channelName: channel,
      teamName,
    },
    update: {
      webhookUrlEnc: encrypt(webhookUrl),
      channelName: channel,
      teamName,
      disabledAt: null,
    },
  });

  return {
    id: connection.id,
    channelName: connection.channelName,
    teamName: connection.teamName,
    connectedAt: connection.createdAt,
    disabledAt: connection.disabledAt,
  };
}

export const connectSlackUser = (
  userId: string,
  profile: SlackProfile,
  dependencies: SlackDependencies = {},
) => saveSlackConnection(userId, profile.teamName, profile.channelName, profile.webhookUrl, dependencies);

/** Retrieve a user's Slack connection using Prisma ORM */
export async function getSlackConnection(
  userId: string,
  dependencies: SlackDependencies = {},
): Promise<SlackConnectionView | null> {
  const client = dependencies.client ?? prisma;
  const connection = await client.slackConnection.findUnique({ where: { userId } });
  if (!connection) return null;

  let webhookUrl: string | undefined;
  try {
    webhookUrl = decrypt(connection.webhookUrlEnc);
  } catch {
    // If decryption fails, do not expose
  }

  return {
    id: connection.id,
    channelName: connection.channelName,
    teamName: connection.teamName,
    webhookUrl,
    connectedAt: connection.createdAt,
    disabledAt: connection.disabledAt,
  };
}

/** Disconnect a user's Slack connection using Prisma ORM */
export async function deleteSlackConnection(
  userId: string,
  dependencies: SlackDependencies = {},
): Promise<void> {
  const client = dependencies.client ?? prisma;
  await client.slackConnection.deleteMany({ where: { userId } });
}

export const disconnectSlackUser = deleteSlackConnection;

function isDisabledResponse(status: number, body: string): boolean {
  if (status === 404 || status === 410) return true;
  return ["invalid_auth", "account_inactive", "channel_not_found", "webhook_not_found"].some((code) =>
    body.includes(code),
  );
}

/**
 * Send a live Rate Limit notification to Slack when an hourly cap is reached.
 * Deduplicates per user+sender per hour window in Redis to prevent spamming.
 * Uses 100% Prisma ORM for database queries and updates.
 */
export async function notifyRateLimit(
  userId: string,
  sender: { id: string; email: string },
  limit: { scope: "sender" | "batch"; value: number },
  nextWindowStart: number,
  dependencies: SlackDependencies = {},
): Promise<void> {
  const client = dependencies.client ?? prisma;
  const redisCli = dependencies.redisClient ?? redis;
  const key = `slack:notified:${userId}:${sender.id}:${hourWindowOf(Date.now())}`;
  let claimed = false;

  try {
    const connection = await client.slackConnection.findUnique({ where: { userId } });
    if (!connection || connection.disabledAt) {
      // Disconnected or disabled: silent pass, never crash
      return;
    }

    // Deduplicate in Redis for this hour window (3600s TTL)
    const setOk = await redisCli.set(key, "1", "EX", 3600, "NX");
    if (!setOk) return;
    claimed = true;

    // Prisma query for pending emails for this sender
    const pending = await client.email.count({
      where: {
        userId,
        campaign: { senderId: sender.id },
        status: { in: ["SCHEDULED", "SENDING"] },
      },
    });

    const label = limit.scope === "sender" ? "sender cap" : "batch limit";
    const text = `⚠️ *Rate Limit Alert*: Sender \`${sender.email}\` hit the ${label} of *${limit.value} emails/hour*. *${pending}* emails for this sender are currently pending. Next sending window starts at \`${new Date(nextWindowStart).toISOString()}\`.`;

    const webhookUrl = decrypt(connection.webhookUrlEnc);
    const response = await (dependencies.fetchFn ?? fetch)(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
    });

    const body = await response.text();
    if (!response.ok || isDisabledResponse(response.status, body)) {
      if (isDisabledResponse(response.status, body)) {
        await client.slackConnection.updateMany({
          where: { id: connection.id, disabledAt: null },
          data: { disabledAt: new Date() },
        });
        log.warn("slack webhook disabled due to error response", { status: response.status, body });
      } else {
        throw new Error(`Slack webhook responded ${response.status}: ${body}`);
      }
    }
  } catch (err) {
    if (claimed) {
      await redisCli.del(key).catch(() => {});
    }
    log.warn("slack rate-limit notification failed", {
      err: err instanceof Error ? err.message : String(err),
      userId,
    });
  }
}

/** Keep for backwards compatibility / optional notifications */
export async function notifyUserOfSentEmail(
  userId: string,
  email: SentEmailContext,
  dependencies: SlackDependencies = {},
): Promise<void> {
  const client = dependencies.client ?? prisma;
  const connection = await client.slackConnection.findUnique({ where: { userId } });
  if (!connection || connection.disabledAt) return;

  const webhookUrl = decrypt(connection.webhookUrlEnc);
  const text = [
    `Email sent to ${email.recipient}`,
    `Subject: ${email.subject}`,
    `Sender: ${email.senderName} <${email.senderEmail}>`,
    email.previewUrl ? `Preview: ${email.previewUrl}` : `Message ID: ${email.messageId ?? "unknown"}`,
  ].join("\n");

  const response = await (dependencies.fetchFn ?? fetch)(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const body = await response.text();

  if (!response.ok || isDisabledResponse(response.status, body)) {
    if (isDisabledResponse(response.status, body)) {
      await client.slackConnection.updateMany({
        where: { id: connection.id, disabledAt: null },
        data: { disabledAt: new Date() },
      });
      log.warn("slack webhook is no longer usable; disabled notifications", {
        userId,
        status: response.status,
      });
      return;
    }
    throw new Error(`Slack notification failed with status ${response.status}: ${body}`);
  }
}
