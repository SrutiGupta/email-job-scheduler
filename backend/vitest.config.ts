import { defineConfig } from "vitest/config";
import { TEST_ENV } from "./tests/testEnv";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["./tests/setup.ts"],
    env: { ...TEST_ENV },
    clearMocks: true,
    restoreMocks: true,
  },
});
