import "dotenv/config";
import { z } from "zod";

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalNonEmptyString = z.preprocess(emptyToUndefined, z.string().min(1).optional());

const urlWithDefault = (defaultValue: string) =>
  z.preprocess(emptyToUndefined, z.string().url().default(defaultValue));

const trustProxy = z
  .preprocess(
    emptyToUndefined,
    z
      .union([z.enum(["true", "false"]), z.coerce.number().int().min(0)])
      .default("false"),
  )
  .transform((value) => {
    if (value === "true") return true;
    if (value === "false") return false;
    return value as number; // numeric hop count e.g. 1
  });

const requiredString = (message: string) =>
  z.preprocess((value) => (typeof value === "string" ? value : ""), z.string().min(1, message));

const encryptionKey = z.preprocess(
  (value) => (typeof value === "string" ? value : ""),
  z.string().refine((value) => Buffer.from(value, "base64").length === 32, {
    message: "ENCRYPTION_KEY must be base64 encoding of exactly 32 bytes",
  }),
);

const productionRequired = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "SLACK_CLIENT_ID",
  "SLACK_CLIENT_SECRET",
  "BULL_BOARD_USER",
  "BULL_BOARD_PASSWORD",
] as const;

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),

    DATABASE_URL: requiredString("DATABASE_URL is required"),
    REDIS_URL: urlWithDefault("redis://localhost:6379"),
    FRONTEND_URL: urlWithDefault("http://localhost:5173"),
    TRUST_PROXY: trustProxy,

    GOOGLE_CLIENT_ID: optionalNonEmptyString,
    GOOGLE_CLIENT_SECRET: optionalNonEmptyString,
    GOOGLE_REDIRECT_URI: urlWithDefault("http://localhost:4000/auth/google/callback"),

    SLACK_CLIENT_ID: optionalNonEmptyString,
    SLACK_CLIENT_SECRET: optionalNonEmptyString,
    SLACK_REDIRECT_URI: urlWithDefault("http://localhost:4000/auth/slack/callback"),

    JWT_SECRET: z.preprocess(
      (value) => (typeof value === "string" ? value : ""),
      z.string().min(32, "JWT_SECRET must be at least 32 characters"),
    ),
    ENCRYPTION_KEY: encryptionKey,

    ELASTICSEARCH_URL: urlWithDefault("http://localhost:9200"),
    ELASTICSEARCH_INDEX: z.string().min(1).default("emails"),

    BULL_BOARD_USER: optionalNonEmptyString,
    BULL_BOARD_PASSWORD: optionalNonEmptyString,

    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
    MIN_DELAY_BETWEEN_SENDS_MS: z.coerce.number().int().min(0).default(2000),
    MAX_EMAILS_PER_HOUR_PER_SENDER: z.coerce.number().int().min(1).default(200),
    SEND_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV === "production") {
      for (const key of productionRequired) {
        if (!value[key]) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `${key} is required when NODE_ENV=production`,
          });
        }
      }
    }

    if (Boolean(value.BULL_BOARD_USER) !== Boolean(value.BULL_BOARD_PASSWORD)) {
      ctx.addIssue({
        code: "custom",
        path: ["BULL_BOARD_PASSWORD"],
        message: "BULL_BOARD_USER and BULL_BOARD_PASSWORD must be set together",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `  ${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("\n");
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${formatIssues(result.error)}`);
  }
  return result.data;
}

function loadEnv(): Env {
  try {
    return parseEnv(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

export const env = loadEnv();
export const isProd = env.NODE_ENV === "production";
export const isTest = env.NODE_ENV === "test";
