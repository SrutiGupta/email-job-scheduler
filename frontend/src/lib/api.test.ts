import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, errorMessage } from "@/lib/api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api client", () => {
  it("uses same-origin cookie credentials without sending JSON headers on GET", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ id: "u1" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.me()).resolves.toEqual({ id: "u1" });
    expect(fetchMock).toHaveBeenCalledWith(
      "/auth/me",
      expect.objectContaining({ credentials: "include", headers: expect.any(Headers) }),
    );
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(new Headers(init.headers).has("Content-Type")).toBe(false);
  });

  it("sends an idempotency key and JSON body when scheduling", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        campaignId: "c1",
        count: 1,
        duplicatesRemoved: 0,
        firstSendAt: new Date().toISOString(),
        lastSendAt: new Date().toISOString(),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api.schedule(
      {
        senderId: "s1",
        subject: "Hello",
        body: "<p>Hi</p>",
        recipients: ["a@example.test"],
        startAt: new Date().toISOString(),
        delaySeconds: 0,
        hourlyLimit: 10,
      },
      "key-1",
    );

    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get("Idempotency-Key")).toBe("key-1");
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("queries the Elasticsearch-backed search endpoint", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.searchEmails("hello world")).resolves.toEqual({ results: [] });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/search?q=hello+world&size=100");
  });

  it("handles 204 responses", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.logout()).resolves.toBeUndefined();
  });

  it("maps API errors and validation details to readable messages", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: "Invalid request", details: [{ path: "recipients", message: "Too many" }] }, 400),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.counts()).rejects.toBeInstanceOf(ApiError);
    await expect(api.counts()).rejects.toMatchObject({ status: 400 });

    try {
      await api.counts();
      expect.unreachable("expected api.counts to reject");
    } catch (error) {
      expect(errorMessage(error)).toContain("recipients: Too many");
    }
  });
});
