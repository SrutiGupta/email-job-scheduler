import type {
  ApiErrorBody,
  EmailCounts,
  EmailDetail,
  EmailSearchHit,
  EmailSummary,
  ListEmailsParams,
  MailboxKind,
  Paginated,
  ScheduleRequest,
  ScheduleResponse,
  Sender,
  User,
} from "@/types/api";

const DEFAULT_PROD_API_URL =
  typeof window !== "undefined" &&
  window.location.hostname === "email-job-scheduler-vert.vercel.app"
    ? "https://email-job-scheduler-978p.onrender.com"
    : "";

const API_BASE_URL = (
  import.meta.env.VITE_API_URL || DEFAULT_PROD_API_URL
).replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: ApiErrorBody["details"],
  ) {
    super(message);
    this.name = "ApiError";
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(res.status, body?.error ?? res.statusText, body?.details);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

function toQuery(params: object): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") qs.set(key, String(value));
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export interface SlackStatus {
  connected: boolean;
  team: string | null;
  channel: string | null;
  connectedAt?: string;
}

export const api = {
  me: () => request<User>("/auth/me"),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  senders: () => request<Sender[]>("/api/senders"),
  counts: () => request<EmailCounts>("/api/emails/counts"),
  listEmails: (kind: MailboxKind, params: ListEmailsParams) =>
    request<Paginated<EmailSummary>>(`/api/emails/${kind}${toQuery(params)}`),
  email: (id: string) => request<EmailDetail>(`/api/emails/${id}`),
  searchEmails: (query: string, size = 100) =>
    request<{ results: EmailSearchHit[] }>(`/api/search${toQuery({ q: query, size })}`),
  schedule: (body: ScheduleRequest, idempotencyKey?: string) =>
    request<ScheduleResponse>("/api/emails/schedule", {
      method: "POST",
      body: JSON.stringify(body),
      ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
    }),
  slackStatus: () => request<SlackStatus>("/api/slack/status"),
  connectSlack: () => request<{ url: string }>("/api/slack/connect"),
  disconnectSlack: () => request<{ ok: boolean }>("/api/slack", { method: "DELETE" }),
};

export const GOOGLE_LOGIN_URL = `${API_BASE_URL}/auth/google`;

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const detail = err.details?.[0];
    if (!detail) return err.message;
    return `${err.message}: ${detail.path ? `${detail.path}: ` : ""}${detail.message}`;
  }
  return err instanceof Error ? err.message : "Something went wrong";
}
