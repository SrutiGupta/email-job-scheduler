import { describe, expect, it, vi } from "vitest";
import { createLogger } from "../src/lib/logger";

describe("logger", () => {
  it("writes scope, message and metadata to stdout", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    createLogger("test").info("hello", { attempt: 1 });

    expect(log).toHaveBeenCalledOnce();
    const line = log.mock.calls[0]![0] as string;
    expect(line).toContain("[test]");
    expect(line).toContain("hello");
    expect(line).toContain('"attempt":1');
  });

  it("routes warnings and errors to their own streams", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = createLogger("test");

    log.warn("warning");
    log.error("failure");

    expect(warn).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
  });
});
