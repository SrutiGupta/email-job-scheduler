import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { env } from "./config/env";
import { errorHandler, notFoundHandler } from "./lib/errors";
import { createAdminRouter, type AdminDependencies } from "./routes/admin";
import { createAuthRouter, type AuthDependencies } from "./routes/auth";
import { createCampaignsRouter, type CampaignDependencies } from "./routes/campaigns";
import { createEmailQueryRouter, type EmailQueryDependencies } from "./routes/emailQueries";
import { createHealthRouter, type HealthChecks } from "./routes/health";
import { createSearchRouter, type SearchDependencies } from "./routes/search";
import { createSendersRouter, type SenderDependencies } from "./routes/senders";
import { createSlackRouter, type SlackRouteDependencies } from "./routes/slack";

export interface AppOptions {
  healthChecks?: HealthChecks;
  auth?: AuthDependencies;
  senders?: SenderDependencies;
  campaigns?: CampaignDependencies;
  emailQueries?: EmailQueryDependencies;
  slack?: SlackRouteDependencies;
  search?: SearchDependencies;
  admin?: AdminDependencies;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(cors({ origin: env.FRONTEND_URL, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser(env.JWT_SECRET));

  app.use("/auth", createAuthRouter(options.auth));
  app.use("/health", createHealthRouter(options.healthChecks));
  app.use("/api/senders", createSendersRouter(options.senders));
  app.use("/api/emails", createCampaignsRouter(options.campaigns));
  app.use("/api/emails", createEmailQueryRouter(options.emailQueries));
  app.use(createSlackRouter(options.slack));
  app.use("/api/search", createSearchRouter(options.search));
  app.use("/admin/queues", createAdminRouter(options.admin));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
