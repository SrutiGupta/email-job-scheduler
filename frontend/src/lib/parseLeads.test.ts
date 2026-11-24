import { describe, expect, it } from "vitest";
import { isValidEmail, parseLeadsFile } from "@/lib/parseLeads";

describe("lead parsing", () => {
  it("validates exact addresses", () => {
    expect(isValidEmail(" Lead@Example.com ")).toBe(true);
    expect(isValidEmail("not-an-email")).toBe(false);
  });

  it("extracts emails from CSV cells and reports duplicates and empty rows", async () => {
    const csv = "email,name\nLead@Example.com,Lead\nb@example.test,Bob\nLEAD@example.com,Duplicate\nnothing useful\n";
    const file = new File([csv], "leads.csv", { type: "text/csv" }) as File & { text: () => Promise<string> };
    file.text = async () => csv;

    const result = await parseLeadsFile(file);

    expect(result.emails).toEqual(["lead@example.com", "b@example.test"]);
    expect(result.duplicates).toBe(1);
    expect(result.invalidRows).toBe(1);
  });
});
