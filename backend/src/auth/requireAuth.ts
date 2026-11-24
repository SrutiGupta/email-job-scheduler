import type { Request, RequestHandler } from "express";
import { UnauthorizedError } from "../lib/errors";
import { AUTH_COOKIE, verifyToken } from "./token";

export const requireAuth: RequestHandler = (req, _res, next) => {
  const userId = verifyToken(req.cookies?.[AUTH_COOKIE]);
  if (!userId) {
    next(new UnauthorizedError("Not authenticated"));
    return;
  }

  req.auth = { userId };
  next();
};

export function currentUserId(req: Request): string {
  if (!req.auth) throw new Error("requireAuth middleware missing");
  return req.auth.userId;
}
