import { TEST_ENV } from "./testEnv";

for (const [key, value] of Object.entries(TEST_ENV)) {
  process.env[key] = value;
}

const databaseUrl = process.env.DATABASE_URL ?? "";
if (!databaseUrl.includes("_test")) {
  throw new Error("Refusing to run tests against a non-test database");
}

const redisUrl = new URL(process.env.REDIS_URL ?? "");
if (redisUrl.pathname !== "/1") {
  throw new Error("Refusing to run tests against a non-test Redis database");
}
