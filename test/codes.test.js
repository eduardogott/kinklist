import { describe, expect, test } from "vitest";
import {
  ALPHABET,
  CODE_LENGTH,
  DELETE_KEY_LENGTH,
  TOKEN_PATTERN,
  formatCode,
  formatKey,
  generateCode,
  generateToken,
  normalizeCode,
  normalizeDeleteKey,
} from "../public/shared/codes.js";

describe("codes", () => {
  test("use only the unambiguous alphabet", () => {
    expect(ALPHABET).toHaveLength(31);
    expect(ALPHABET).not.toMatch(/[01OIL]/);
    for (let i = 0; i < 500; i++) {
      const code = generateCode();
      expect(code).toHaveLength(CODE_LENGTH);
      for (const ch of code) expect(ALPHABET).toContain(ch);
    }
  });

  test("normalizeCode accepts friendly input and rejects malformed codes", () => {
    expect(normalizeCode("abcd-efgh")).toBe("ABCDEFGH");
    expect(normalizeCode(" ABCD EFGH ")).toBe("ABCDEFGH");
    expect(normalizeCode("ABCD0FGH")).toBeNull();
    expect(normalizeCode("ABCDEFG")).toBeNull();
    expect(normalizeCode("ABCDEFGHJ")).toBeNull();
    expect(normalizeCode(12345678)).toBeNull();
    expect(normalizeCode(null)).toBeNull();
  });

  test("format and normalize round-trip", () => {
    const code = generateCode();
    expect(normalizeCode(formatCode(code))).toBe(code);
    const key = generateCode(DELETE_KEY_LENGTH);
    expect(normalizeDeleteKey(formatKey(key).toLowerCase())).toBe(key);
  });

  test("deletion keys are 10 characters and normalize separately from codes", () => {
    const key = generateCode(DELETE_KEY_LENGTH);
    expect(key).toHaveLength(10);
    expect(normalizeDeleteKey("ABCDEFGH")).toBeNull();
    expect(normalizeCode(key)).toBeNull();
  });

  test("live-session tokens are random and match the server's pattern", () => {
    const tokens = new Set(Array.from({ length: 100 }, generateToken));
    expect(tokens.size).toBe(100);
    for (const token of tokens) expect(token).toMatch(TOKEN_PATTERN);
  });
});
