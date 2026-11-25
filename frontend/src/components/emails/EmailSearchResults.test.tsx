import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmailSearchResults } from "@/components/emails/EmailSearchResults";
import type { EmailSearchHit } from "@/types/api";

const hit: EmailSearchHit = {
  id: "e1",
  campaignId: "c1",
  recipient: "dev@example.test",
  subject: "Welcome",
  sentAt: new Date().toISOString(),
  previewUrl: null,
  score: 1,
};

function renderResults(hits: EmailSearchHit[], total: number) {
  return render(
    <MemoryRouter>
      <EmailSearchResults hits={hits} total={total} isLoading={false} error={null} onRetry={vi.fn()} />
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe("EmailSearchResults", () => {
  it("shows found matches out of the mailbox total", () => {
    renderResults([hit], 12);
    expect(screen.getByRole("status")).toHaveTextContent("Found 1 of 12");
    expect(screen.getByRole("link", { name: /Welcome/ })).toHaveAttribute("href", "/emails/e1");
  });

  it("shows Not found when there are no matches", () => {
    renderResults([], 12);
    expect(screen.getByRole("status")).toHaveTextContent("Not found");
  });
});
