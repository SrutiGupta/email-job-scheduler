import { randomBytes } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import rateLimit from "express-rate-limit";
import { Router } from "express";
import { z } from "zod";
import { env, isProd } from "../config/env";
import { prisma } from "../db/client";
import { currentUserId, requireAuth } from "../auth/requireAuth";
import { AUTH_COOKIE, authCookieOptions, clearAuthCookieOptions, signToken, verifyToken } from "../auth/token";
import { UnauthorizedError, ValidationError } from "../lib/errors";
import { ensureUserSender } from "../services/senders";

const STATE_COOKIE = "oauth_state";
const STATE_MAX_AGE_MS = 10 * 60 * 1000;
const GOOGLE_SCOPES = ["openid", "email", "profile"];

export interface GoogleProfile {
  googleId: string;
  email: string;
  name: string;
  avatarUrl?: string | null;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
}

export interface AuthDependencies {
  authorizationUrl?: (state: string) => string;
  exchangeCode?: (code: string) => Promise<GoogleProfile>;
  upsertUser?: (profile: GoogleProfile) => Promise<AuthUser>;
  findUser?: (id: string) => Promise<AuthUser | null>;
}

const callbackQuerySchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
});

const authUserSelect = {
  id: true,
  name: true,
  email: true,
  avatarUrl: true,
} as const;

function googleClient(): OAuth2Client {
  return new OAuth2Client(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI);
}

function googleConfigured(): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function defaultAuthorizationUrl(state: string): string {
  return googleClient().generateAuthUrl({
    access_type: "online",
    scope: GOOGLE_SCOPES,
    state,
    prompt: "select_account",
  });
}

async function defaultExchangeCode(code: string): Promise<GoogleProfile> {
  const client = googleClient();
  const { tokens } = await client.getToken({
    code,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
  });
  client.setCredentials(tokens);

  if (!tokens.id_token) {
    throw new UnauthorizedError("Google did not return an identity token");
  }

  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: env.GOOGLE_CLIENT_ID ?? undefined,
  });
  const payload = ticket.getPayload();
  if (!payload?.sub || !payload.email) {
    throw new UnauthorizedError("Google profile is missing required fields");
  }
  if (payload.email_verified === false) {
    throw new UnauthorizedError("Google email is not verified");
  }

  return {
    googleId: payload.sub,
    email: payload.email,
    name: payload.name ?? payload.email,
    avatarUrl: payload.picture,
  };
}

async function defaultUpsertUser(profile: GoogleProfile): Promise<AuthUser> {
  const update = {
    email: profile.email,
    name: profile.name,
    ...(profile.avatarUrl !== undefined ? { avatarUrl: profile.avatarUrl } : {}),
  };

  let user: AuthUser;
  const byGoogleId = await prisma.user.findUnique({
    where: { googleId: profile.googleId },
    select: authUserSelect,
  });
  if (byGoogleId) {
    user = await prisma.user.update({
      where: { id: byGoogleId.id },
      data: update,
      select: authUserSelect,
    });
  } else {
    const byEmail = await prisma.user.findUnique({
      where: { email: profile.email },
      select: authUserSelect,
    });
    if (byEmail) {
      user = await prisma.user.update({
        where: { id: byEmail.id },
        data: { googleId: profile.googleId, ...update },
        select: authUserSelect,
      });
    } else {
      user = await prisma.user.create({
        data: {
          googleId: profile.googleId,
          email: profile.email,
          name: profile.name,
          avatarUrl: profile.avatarUrl ?? null,
        },
        select: authUserSelect,
      });
    }
  }

  try {
    await ensureUserSender(user.id);
  } catch {
    // If ethereal fails temporarily, user login still succeeds
  }

  return user;
}

async function defaultFindUser(id: string): Promise<AuthUser | null> {
  return prisma.user.findUnique({ where: { id }, select: authUserSelect });
}

export function createAuthRouter(dependencies: AuthDependencies = {}): Router {
  const router = Router();

  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 100,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
  );

  router.get("/google", (_req, res) => {
    if (!dependencies.authorizationUrl && !googleConfigured()) {
      res.status(503).json({ error: "Google OAuth is not configured on the server" });
      return;
    }

    const state = signToken("oauth_google", Date.now(), STATE_MAX_AGE_MS);
    const useSecureCrossSiteCookies = isProd || env.FRONTEND_URL.startsWith("https://");
    res.cookie(STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: useSecureCrossSiteCookies ? "none" : "lax",
      secure: useSecureCrossSiteCookies,
      maxAge: STATE_MAX_AGE_MS,
      path: "/",
      signed: true,
    });

    const url = dependencies.authorizationUrl ? dependencies.authorizationUrl(state) : defaultAuthorizationUrl(state);
    res.redirect(url);
  });

  router.get("/google/callback", async (req, res) => {
    const parsed = callbackQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new ValidationError("Invalid OAuth callback");
    }

    const expectedState = req.signedCookies?.[STATE_COOKIE];
    res.clearCookie(STATE_COOKIE, { path: "/" });

    const isValidToken = verifyToken(parsed.data.state) === "oauth_google";
    const isValidCookie = typeof expectedState === "string" && expectedState === parsed.data.state;

    if (!isValidToken && !isValidCookie) {
      throw new UnauthorizedError("Invalid OAuth state");
    }
    if (!dependencies.exchangeCode && !googleConfigured()) {
      res.status(503).json({ error: "Google OAuth is not configured on the server" });
      return;
    }

    const profile = dependencies.exchangeCode
      ? await dependencies.exchangeCode(parsed.data.code)
      : await defaultExchangeCode(parsed.data.code);
    const user = dependencies.upsertUser
      ? await dependencies.upsertUser(profile)
      : await defaultUpsertUser(profile);

    res.cookie(AUTH_COOKIE, signToken(user.id), authCookieOptions);
    res.redirect(env.FRONTEND_URL);
  });

  router.get("/me", requireAuth, async (req, res) => {
    const user = dependencies.findUser
      ? await dependencies.findUser(currentUserId(req))
      : await defaultFindUser(currentUserId(req));
    if (!user) {
      res.clearCookie(AUTH_COOKIE, clearAuthCookieOptions);
      throw new UnauthorizedError("Not authenticated");
    }
    res.json(user);
  });

  router.post("/logout", (_req, res) => {
    res.clearCookie(AUTH_COOKIE, clearAuthCookieOptions);
    res.status(204).end();
  });

  return router;
}
