import { timingSafeEqual } from "node:crypto";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import type { Queue } from "bullmq";
import { Router, type RequestHandler } from "express";
import { env } from "../config/env";
import { emailQueue } from "../queue/emailQueue";

export interface AdminDependencies {
  user?: string;
  password?: string;
  queues?: Queue[];
  boardRouter?: Router;
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function authMiddleware(user: string | undefined, password: string | undefined): RequestHandler {
  return (req, res, next) => {
    if (!user || !password) {
      res.status(503).json({ error: "Bull Board is not configured on the server" });
      return;
    }

    const header = req.headers.authorization;
    if (!header?.startsWith("Basic ")) {
      res.setHeader("WWW-Authenticate", 'Basic realm="Bull Board"');
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    let provided: string;
    try {
      provided = Buffer.from(header.slice(6), "base64").toString("utf8");
    } catch {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }
    const separator = provided.indexOf(":");
    const providedUser = separator === -1 ? provided : provided.slice(0, separator);
    const providedPassword = separator === -1 ? "" : provided.slice(separator + 1);

    if (!safeEqual(providedUser, user) || !safeEqual(providedPassword, password)) {
      res.setHeader("WWW-Authenticate", 'Basic realm="Bull Board"');
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    next();
  };
}

export function createAdminRouter(dependencies: AdminDependencies = {}): Router {
  const router = Router();
  const user = dependencies.user ?? env.BULL_BOARD_USER;
  const password = dependencies.password ?? env.BULL_BOARD_PASSWORD;
  router.use(authMiddleware(user, password));

  if (dependencies.boardRouter) {
    router.use(dependencies.boardRouter);
    return router;
  }

  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath("/admin/queues");
  createBullBoard({
    queues: (dependencies.queues ?? [emailQueue]).map((queue) => new BullMQAdapter(queue)),
    serverAdapter,
  });
  router.use(serverAdapter.getRouter());
  return router;
}
