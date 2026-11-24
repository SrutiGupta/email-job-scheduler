import { randomBytes } from "node:crypto";
import rateLimit from "express-rate-limit";
import { Router } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "../auth/requireAuth";
import { env, isProd } from "../config/env";
import { UnauthorizedError, ValidationError } from "../lib/errors";
import {
  connectSlackUser,
  disconnectSlackUser,
  exchangeSlackCode,
  getSlackConnection,
  slackAuthorizationUrl,
  slackConfigured,
  type SlackConnectionView,
  type SlackProfile,
} from "../services/slack";

const STATE_COOKIE = "slack_oauth_state";
const STATE_MAX_AGE_MS = 10 * 60 * 1000;

export interface SlackRouteDependencies {
  authorizationUrl?: (state: string) => string;
  exchangeCode?: (code: string) => Promise<SlackProfile>;
  connect?: (userId: string, profile: SlackProfile) => Promise<SlackConnectionView>;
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

  router.get("/auth/slack", requireAuth, (_req, res) => {
    if (!dependencies.authorizationUrl && !slackConfigured()) {
      res.status(503).json({ error: "Slack OAuth is not configured on the server" });
      return;
    }

    const state = randomBytes(32).toString("base64url");
    res.cookie(STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: "lax",
      secure: isProd,
      maxAge: STATE_MAX_AGE_MS,
      path: "/",
      signed: true,
    });
    res.redirect(
      dependencies.authorizationUrl ? dependencies.authorizationUrl(state) : slackAuthorizationUrl(state),
    );
  });

  router.get("/auth/slack/callback", requireAuth, async (req, res) => {
    const parsed = callbackQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid Slack OAuth callback");
    }

    const expectedState = req.signedCookies?.[STATE_COOKIE];
    res.clearCookie(STATE_COOKIE, { path: "/" });
    if (typeof expectedState !== "string" || expectedState !== parsed.data.state) {
      throw new UnauthorizedError("Invalid Slack OAuth state");
    }
    if (!dependencies.exchangeCode && !slackConfigured()) {
      res.status(503).json({ error: "Slack OAuth is not configured on the server" });
      return;
    }

    const profile = dependencies.exchangeCode
      ? await dependencies.exchangeCode(parsed.data.code)
      : await exchangeSlackCode(parsed.data.code);
    await (dependencies.connect ?? connectSlackUser)(currentUserId(req), profile);
    res.redirect(env.FRONTEND_URL);
  });

  router.get("/api/slack", requireAuth, async (req, res) => {
    const connection = dependencies.getConnection
      ? await dependencies.getConnection(currentUserId(req))
      : await getSlackConnection(currentUserId(req));
    res.json(connection);
  });

  router.delete("/api/slack", requireAuth, async (req, res) => {
    await (dependencies.disconnect ?? disconnectSlackUser)(currentUserId(req));
    res.status(204).end();
  });

  return router;
}
