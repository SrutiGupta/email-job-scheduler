import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  errorHandler,
} from "../src/lib/errors";

function buildApp() {
  const app = express();

  app.get("/zod", () => {
    z.object({ name: z.string() }).parse({});
  });
  app.get("/app", () => {
    throw new NotFoundError("Missing thing");
  });
  app.get("/boom", () => {
    throw new Error("database password leaked");
  });

  app.use(errorHandler);
  return app;
}

describe("errors", () => {
  it("maps the AppError family to status codes", () => {
    expect(new ValidationError().statusCode).toBe(400);
    expect(new UnauthorizedError().statusCode).toBe(401);
    expect(new NotFoundError().statusCode).toBe(404);
    expect(new ConflictError().statusCode).toBe(409);
    expect(new AppError(418, "teapot").code).toBe("APP_ERROR");
  });

  it("turns Zod errors into 400 responses with details", async () => {
    const response = await request(buildApp()).get("/zod");

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Invalid request");
    expect(response.body.details).toHaveLength(1);
    expect(response.body.details[0].path).toBe("name");
    expect(typeof response.body.details[0].message).toBe("string");
  });

  it("returns public AppError messages", async () => {
    const response = await request(buildApp()).get("/app");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Missing thing", code: "NOT_FOUND" });
  });

  it("never leaks internal errors", async () => {
    const response = await request(buildApp()).get("/boom");

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "Something went wrong" });
    expect(JSON.stringify(response.body)).not.toContain("database password");
  });
});
