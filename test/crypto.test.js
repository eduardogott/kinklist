import { describe, expect, test } from "vitest";
import {
  codeId,
  decryptPayload,
  deletionHash,
  encryptPayload,
  liveName,
  openAnswers,
  sealAnswers,
  seatHash,
} from "../src/crypto.js";

const secret = "test-secret-that-is-at-least-32-characters-long";
const otherSecret = "another-secret-that-is-also-32-characters-long!";
const payload = { r: { massagem: [5, 0], banho_juntos: 4 }, m: 3 };

describe("crypto", () => {
  test("ids are deterministic per code and secret, and hide the code", async () => {
    const id = await codeId(secret, "ABCDEFGH");
    expect(await codeId(secret, "ABCDEFGH")).toBe(id);
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(await codeId(secret, "ABCDEFGJ")).not.toBe(id);
    expect(await codeId(otherSecret, "ABCDEFGH")).not.toBe(id);
  });

  test("share codes and live sessions never collide in their names", async () => {
    expect(await liveName(secret, "ABCDEFGH")).not.toBe(await codeId(secret, "ABCDEFGH"));
  });

  test("seat hashes depend on the session code and the token", async () => {
    const seat = await seatHash(secret, "ABCDEFGH", "token-a");
    expect(await seatHash(secret, "ABCDEFGH", "token-a")).toBe(seat);
    expect(await seatHash(secret, "ABCDEFGH", "token-b")).not.toBe(seat);
    expect(await seatHash(secret, "ABCDEFGJ", "token-a")).not.toBe(seat);
  });

  test("payload round-trips with the right code, secret and id", async () => {
    const id = await codeId(secret, "ABCDEFGH");
    const blob = await encryptPayload(secret, "ABCDEFGH", id, payload);
    expect(blob).not.toContain("massagem");
    expect(await decryptPayload(secret, "ABCDEFGH", id, blob)).toEqual(payload);
  });

  test("the same payload encrypts differently each time", async () => {
    const id = await codeId(secret, "ABCDEFGH");
    const a = await encryptPayload(secret, "ABCDEFGH", id, payload);
    const b = await encryptPayload(secret, "ABCDEFGH", id, payload);
    expect(a).not.toBe(b);
  });

  test("decryption fails with the wrong code, secret or row id", async () => {
    const id = await codeId(secret, "ABCDEFGH");
    const blob = await encryptPayload(secret, "ABCDEFGH", id, payload);
    await expect(decryptPayload(secret, "ABCDEFGJ", id, blob)).rejects.toThrow();
    await expect(decryptPayload(otherSecret, "ABCDEFGH", id, blob)).rejects.toThrow();
    await expect(decryptPayload(secret, "ABCDEFGH", await codeId(secret, "ZZZZZZZZ"), blob)).rejects.toThrow();
  });

  test("sealAnswers / openAnswers round-trip and check the shape", async () => {
    const blob = await sealAnswers(secret, "ABCDEFGH", "row", { ratings: { a: 4 }, minShare: 3 });
    expect(await openAnswers(secret, "ABCDEFGH", "row", blob)).toEqual({ ratings: { a: 4 }, minShare: 3 });
    const bad = await encryptPayload(secret, "ABCDEFGH", "row", { r: [], m: 3 });
    await expect(openAnswers(secret, "ABCDEFGH", "row", bad)).rejects.toThrow(/shape/);
  });

  test("deletion hashes depend on both the code and the key", async () => {
    const h = await deletionHash(secret, "ABCDEFGH", "ABCDEFGHJK");
    expect(await deletionHash(secret, "ABCDEFGH", "ABCDEFGHJK")).toBe(h);
    expect(await deletionHash(secret, "ABCDEFGH", "ABCDEFGHJM")).not.toBe(h);
    expect(await deletionHash(secret, "ABCDEFGJ", "ABCDEFGHJK")).not.toBe(h);
  });

  test("a missing or short secret is rejected", async () => {
    await expect(codeId(undefined, "ABCDEFGH")).rejects.toThrow(/CODE_SECRET/);
    await expect(codeId("short", "ABCDEFGH")).rejects.toThrow(/CODE_SECRET/);
  });
});
