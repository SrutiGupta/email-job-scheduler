import { createHmac, timingSafeEqual } from "node:crypto";
import type { CookieOptions } from "express";
import { env, isProd } from "../config/env";

export const AUTH_COOKIE = "session";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_VERSION = "v1";

interface SessionPayload {
  sub: string;
  iat: number;
  exp: number;
  ver: typeof TOKEN_VERSION;
}

function toBase64Url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function sign(payload: string): Buffer {
  return createHmac("sha256", env.JWT_SECRET).update(payload).digest();
}

export function signToken(userId: string, now: number = Date.now(), maxAgeMs: number = MAX_AGE_MS): string {
  const payload: SessionPayload = {
    sub: userId,
    iat: now,
    exp: now + maxAgeMs,
    ver: TOKEN_VERSION,
  };
  const encoded = toBase64Url(JSON.stringify(payload));
  return `${encoded}.${sign(encoded).toString("base64url")}`;
}

export function verifyToken(token: string | undefined, now: number = Date.now()): string | null {
  if (!token) return null;

  const [encoded, signature, ...extra] = token.split(".");
  if (!encoded || !signature || extra.length > 0) return null;

  const expected = sign(encoded);
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }

  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<SessionPayload>;
    if (
      payload.ver !== TOKEN_VERSION ||
      typeof payload.sub !== "string" ||
      payload.sub.length === 0 ||
      typeof payload.exp !== "number" ||
      payload.exp <= now
    ) {
      return null;
    }
    return payload.sub;
  } catch {
    return null;
  }
}

const useSecureCrossSiteCookies = isProd || env.FRONTEND_URL.startsWith("https://");

export const authCookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: useSecureCrossSiteCookies ? "none" : "lax",
  secure: useSecureCrossSiteCookies,
  maxAge: MAX_AGE_MS,
  path: "/",
};

export const clearAuthCookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: useSecureCrossSiteCookies ? "none" : "lax",
  secure: useSecureCrossSiteCookies,
  path: "/",
};
