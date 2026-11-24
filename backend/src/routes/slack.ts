import rateLimit from "express-rate-limit";
import { Router } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "../auth/requireAuth";
import { signToken, verifyToken } from "../auth/token";
import { env } from "../config/env";
import { createLogger } from "../lib/logger";
import {
  deleteSlackConnection,
  exchangeSlackCode,
  getSlackConnection,
  saveSlackConnection,
  slackAuthorizationUrl,
  slackConfigured,
  type SlackConnectionView,
  type SlackProfile,
} from "../services/slack";

const log = createLogger("slack-routes");

export interface SlackRouteDependencies {
  authorizationUrl?: (state: string) => string;
  exchangeCode?: (code: string) => Promise<SlackProfile>;
  connect?: (userId: string, teamName: string | null, channel: string | null, webhookUrl: string) => Promise<SlackConnectionView>;
  getConnection?: (userId: string) => Promise<SlackConnectionView | null>;
  disconnect?: (userId: string) => Promise<void>;
}

const callbackQuerySchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
});

export function createSlackRouter(dependencies: SlackRouteDependencies = {}): Router {
  const router = Router();

  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 60,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
  );

  // 1. API endpoint to get Slack OAuth URL with signed state (JWT containing userId, valid 10m)
  router.get("/api/slack/connect", requireAuth, (req, res) => {
    if (!dependencies.authorizationUrl && !slackConfigured()) {
      res.status(503).json({ error: "Slack OAuth is not configured on the server" });
      return;
    }

    const state = signToken(currentUserId(req), Date.now(), 10 * 60 * 1000);
    const url = dependencies.authorizationUrl
      ? dependencies.authorizationUrl(state)
      : slackAuthorizationUrl(state);

    res.json({ url });
  });

  // 2. Direct browser navigation endpoint
  router.get("/auth/slack", requireAuth, (req, res) => {
    if (!dependencies.authorizationUrl && !slackConfigured()) {
      res.status(503).json({ error: "Slack OAuth is not configured on the server" });
      return;
    }

    const state = signToken(currentUserId(req), Date.now(), 10 * 60 * 1000);
    const url = dependencies.authorizationUrl
      ? dependencies.authorizationUrl(state)
      : slackAuthorizationUrl(state);

    res.redirect(url);
  });

  // 3. OAuth callback handler (handles both /slack/callback and /auth/slack/callback)
  const handleCallback = async (req: any, res: any) => {
    try {
      const parsed = callbackQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        log.warn("invalid slack callback params", { query: req.query });
        res.redirect(`${env.FRONTEND_URL}/scheduled?slack=error`);
        return;
      }

      const userId = verifyToken(parsed.data.state);
      if (!userId) {
        log.warn("slack callback state verification failed (expired or invalid)");
        res.redirect(`${env.FRONTEND_URL}/scheduled?slack=error`);
        return;
      }

      if (!dependencies.exchangeCode && !slackConfigured()) {
        res.redirect(`${env.FRONTEND_URL}/scheduled?slack=not_configured`);
        return;
      }

      const profile = dependencies.exchangeCode
        ? await dependencies.exchangeCode(parsed.data.code)
        : await exchangeSlackCode(parsed.data.code);

      if (dependencies.connect) {
        await dependencies.connect(userId, profile.teamName, profile.channelName, profile.webhookUrl);
      } else {
        await saveSlackConnection(userId, profile.teamName, profile.channelName, profile.webhookUrl);
      }

      log.info("slack connected successfully", { userId, team: profile.teamName, channel: profile.channelName });
      res.redirect(`${env.FRONTEND_URL}/scheduled?slack=connected`);
    } catch (err) {
      log.warn("slack oauth callback failed", { error: err instanceof Error ? err.message : String(err) });
      res.redirect(`${env.FRONTEND_URL}/scheduled?slack=error`);
    }
  };

  router.get("/slack/callback", handleCallback);
  router.get("/auth/slack/callback", handleCallback);

  // 4. Status check endpoints (supports /api/slack/status and /api/slack)
  const handleStatus = async (req: any, res: any) => {
    const connection = dependencies.getConnection
      ? await dependencies.getConnection(currentUserId(req))
      : await getSlackConnection(currentUserId(req));

    if (connection && !connection.disabledAt) {
      res.json({
        connected: true,
        team: connection.teamName,
        channel: connection.channelName,
        connectedAt: connection.connectedAt,
      });
    } else {
      res.json({
        connected: false,
        team: null,
        channel: null,
      });
    }
  };

  router.get("/api/slack/status", requireAuth, handleStatus);
  router.get("/api/slack", requireAuth, handleStatus);

  // 5. Disconnect endpoint
  router.delete("/api/slack", requireAuth, async (req, res) => {
    if (dependencies.disconnect) {
      await dependencies.disconnect(currentUserId(req));
    } else {
      await deleteSlackConnection(currentUserId(req));
    }
    res.json({ ok: true });
  });

  return router;
}
