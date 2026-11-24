import { describe, expect, it } from "vitest";
import { validateComposeForm, type ComposeFormValues } from "@/lib/composeValidation";
import { MAX_RECIPIENTS } from "@/lib/scheduleLimits";

const now = Date.parse("2026-11-24T12:00:00.000Z");
const valid: ComposeFormValues = {
  senderId: "sender-1",
  recipients: ["lead@example.test"],
  subject: "Hello",
  body: "<p>Hi</p>",
  delaySeconds: "0",
  hourlyLimit: "10",
  sendAt: new Date(now),
};

describe("compose validation", () => {
  it("accepts values that match the backend schedule schema", () => {
    expect(validateComposeForm(valid, now)).toBeNull();
  });

  it("rejects values that the backend would reject", () => {
    expect(validateComposeForm({ ...valid, hourlyLimit: "10001" }, now)).toContain("hourly limit");
    expect(validateComposeForm({ ...valid, delaySeconds: "3601" }, now)).toContain("Delay");
    expect(
      validateComposeForm({ ...valid, recipients: Array.from({ length: MAX_RECIPIENTS + 1 }, () => "a@b.com") }, now),
    ).toContain("10,000");
    expect(validateComposeForm({ ...valid, sendAt: new Date(now - 120_000) }, now)).toBe("The scheduled time is in the past");
  });
});
