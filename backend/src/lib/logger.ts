type Level = "info" | "warn" | "error";

function write(level: Level, scope: string, message: string, meta?: Record<string, unknown>) {
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${message}`;
  const output = meta ? `${line} ${JSON.stringify(meta)}` : line;

  if (level === "error") console.error(output);
  else if (level === "warn") console.warn(output);
  else console.log(output);
}

export function createLogger(scope: string) {
  return {
    info: (message: string, meta?: Record<string, unknown>) => write("info", scope, message, meta),
    warn: (message: string, meta?: Record<string, unknown>) => write("warn", scope, message, meta),
    error: (message: string, meta?: Record<string, unknown>) => write("error", scope, message, meta),
  };
}

export type Logger = ReturnType<typeof createLogger>;
