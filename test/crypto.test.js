import assert from "node:assert/strict";
import { test } from "node:test";
import { codeId, decryptPayload, deletionHash, encryptPayload } from "../src/crypto.js";

const secret = "test-secret-that-is-at-least-32-characters-long";
const otherSecret = "another-secret-that-is-also-32-characters-long!";
const payload = { r: { massagem: [5, 0], banho_juntos: 4 }, m: 3 };

test("ids are deterministic per code and secret, and hide the code", async () => {
  const id = await codeId(secret, "ABCDEFGH");
  assert.equal(id, await codeId(secret, "ABCDEFGH"));
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.ok(!id.includes("ABCDEFGH".toLowerCase()));
  assert.notEqual(id, await codeId(secret, "ABCDEFGJ"));
  assert.notEqual(id, await codeId(otherSecret, "ABCDEFGH"));
});

test("payload round-trips with the right code, secret and id", async () => {
  const id = await codeId(secret, "ABCDEFGH");
  const blob = await encryptPayload(secret, "ABCDEFGH", id, payload);
  assert.ok(!blob.includes("massagem"), "ciphertext must not contain plaintext");
  assert.deepEqual(await decryptPayload(secret, "ABCDEFGH", id, blob), payload);
});

test("the same payload encrypts differently each time", async () => {
  const id = await codeId(secret, "ABCDEFGH");
  const a = await encryptPayload(secret, "ABCDEFGH", id, payload);
  const b = await encryptPayload(secret, "ABCDEFGH", id, payload);
  assert.notEqual(a, b);
});

test("decryption fails with the wrong code, secret or row id", async () => {
  const id = await codeId(secret, "ABCDEFGH");
  const blob = await encryptPayload(secret, "ABCDEFGH", id, payload);
  await assert.rejects(decryptPayload(secret, "ABCDEFGJ", id, blob));
  await assert.rejects(decryptPayload(otherSecret, "ABCDEFGH", id, blob));
  await assert.rejects(decryptPayload(secret, "ABCDEFGH", await codeId(secret, "ZZZZZZZZ"), blob));
});

test("deletion hashes depend on both the code and the key", async () => {
  const h = await deletionHash(secret, "ABCDEFGH", "ABCDEFGHJK");
  assert.equal(h, await deletionHash(secret, "ABCDEFGH", "ABCDEFGHJK"));
  assert.notEqual(h, await deletionHash(secret, "ABCDEFGH", "ABCDEFGHJM"));
  assert.notEqual(h, await deletionHash(secret, "ABCDEFGJ", "ABCDEFGHJK"));
});

test("a missing or short secret is rejected", async () => {
  await assert.rejects(codeId(undefined, "ABCDEFGH"), /CODE_SECRET/);
  await assert.rejects(codeId("short", "ABCDEFGH"), /CODE_SECRET/);
});
