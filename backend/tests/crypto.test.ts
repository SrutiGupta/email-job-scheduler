import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "../src/lib/crypto";

const KEY_A = Buffer.alloc(32, 1).toString("base64");
const KEY_B = Buffer.alloc(32, 2).toString("base64");

function tamperCiphertext(payload: string): string {
  const parts = payload.split(".");
  const ciphertext = parts[3]!;
  parts[3] = `${ciphertext[0] === "A" ? "B" : "A"}${ciphertext.slice(1)}`;
  return parts.join(".");
}

describe("crypto", () => {
  it("round-trips unicode text", () => {
    const plaintext = "hello <world> & unicode ✓";
    const payload = encrypt(plaintext, KEY_A);

    expect(payload).not.toContain(plaintext);
    expect(decrypt(payload, KEY_A)).toBe(plaintext);
  });

  it("round-trips an empty string", () => {
    expect(decrypt(encrypt("", KEY_A), KEY_A)).toBe("");
  });

  it("uses a random IV for every encryption", () => {
    expect(encrypt("same input", KEY_A)).not.toBe(encrypt("same input", KEY_A));
  });

  it("detects a tampered ciphertext", () => {
    const payload = encrypt("secret value", KEY_A);
    expect(() => decrypt(tamperCiphertext(payload), KEY_A)).toThrow(/authentication/);
  });

  it("detects a tampered auth tag", () => {
    const parts = encrypt("secret value", KEY_A).split(".");
    parts[2] = `${parts[2]![0] === "A" ? "B" : "A"}${parts[2]!.slice(1)}`;
    expect(() => decrypt(parts.join("."), KEY_A)).toThrow(/authentication/);
  });

  it("rejects the wrong key", () => {
    expect(() => decrypt(encrypt("secret value", KEY_A), KEY_B)).toThrow(/authentication/);
  });

  it("rejects a key that is not 32 bytes", () => {
    expect(() => encrypt("value", Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });

  it("rejects a malformed payload", () => {
    expect(() => decrypt("not-a-payload", KEY_A)).toThrow(/Invalid encrypted payload/);
  });
});
