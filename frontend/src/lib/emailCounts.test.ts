import { describe, expect, it } from "vitest";
import { toMailboxCounts } from "@/lib/emailCounts";

describe("mailbox counts", () => {
  it("combines backend statuses into the two mailbox totals", () => {
    expect(
      toMailboxCounts({ scheduled: 2, sending: 1, sent: 4, failed: 3 }),
    ).toEqual({ scheduled: 3, sent: 7 });
  });

  it("tolerates absent optional statuses and undefined data", () => {
    expect(toMailboxCounts({ scheduled: 1, sent: 2 })).toEqual({ scheduled: 1, sent: 2 });
    expect(toMailboxCounts(undefined)).toBeUndefined();
  });
});
