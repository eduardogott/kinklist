// Everything stored in D1 is derived from the user's code plus CODE_SECRET
// (a Worker secret that never touches the database):
//   id          = HMAC(secret, "id" | code)                 -> row lookup; the code itself is never stored
//   data key    = HMAC(secret, "data" | code)               -> AES-256-GCM key for the answers
//   delete_hash = HMAC(secret, "delete" | code | deleteKey) -> proves ownership for deletion
// A copy of the database alone cannot be linked to codes or decrypted.
//
// Live sessions (src/live.js) use the same scheme with their own labels:
//   object name = HMAC(secret, "live" | code)                -> Durable Object name
//   seat hash   = HMAC(secret, "seat" | code | token)        -> who holds each of the two seats
//   answers are encrypted like codes, under the session code and the seat's row id.

import { MIN_SHARE_RANGE, intInRange } from "../public/shared/match.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const IV_BYTES = 12;

let cached = { secret: null, key: null };

async function macKey(secret) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("CODE_SECRET is missing or shorter than 32 characters");
  }
  if (cached.secret !== secret) {
    const key = await crypto.subtle.importKey(
      "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    cached = { secret, key };
  }
  return cached.key;
}

async function mac(secret, ...parts) {
  const signature = await crypto.subtle.sign("HMAC", await macKey(secret), encoder.encode(parts.join("\0")));
  return new Uint8Array(signature);
}

async function dataKey(secret, code, usage) {
  return crypto.subtle.importKey("raw", await mac(secret, "data", code), "AES-GCM", false, [usage]);
}

export async function codeId(secret, code) {
  return toHex(await mac(secret, "id", code));
}

export async function liveName(secret, code) {
  return toHex(await mac(secret, "live", code));
}

export async function seatHash(secret, code, token) {
  return toHex(await mac(secret, "seat", code, token));
}

export async function deletionHash(secret, code, deleteKey) {
  return toHex(await mac(secret, "delete", code, deleteKey));
}

// The row id is bound in as associated data, so a ciphertext copied onto
// another row fails to decrypt.
export async function encryptPayload(secret, code, id, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(id) },
    await dataKey(secret, code, "encrypt"),
    encoder.encode(JSON.stringify(payload)),
  );
  const out = new Uint8Array(IV_BYTES + sealed.byteLength);
  out.set(iv);
  out.set(new Uint8Array(sealed), IV_BYTES);
  return toBase64(out);
}

// Throws if the code, secret or row id don't match the ciphertext.
export async function decryptPayload(secret, code, id, blob) {
  const bytes = fromBase64(blob);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, IV_BYTES), additionalData: encoder.encode(id) },
    await dataKey(secret, code, "decrypt"),
    bytes.subarray(IV_BYTES),
  );
  return JSON.parse(decoder.decode(plain));
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(text) {
  return Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));
}

// Answers are stored as { r: ratings, m: minShare }. openAnswers checks the
// shape so a bad row fails loudly instead of producing odd results.
export function sealAnswers(secret, code, id, { ratings, minShare }) {
  return encryptPayload(secret, code, id, { r: ratings, m: minShare });
}

export async function openAnswers(secret, code, id, blob) {
  const payload = await decryptPayload(secret, code, id, blob);
  const minShare = intInRange(payload?.m, MIN_SHARE_RANGE);
  const ratings = payload?.r;
  if (minShare === null || !ratings || typeof ratings !== "object" || Array.isArray(ratings)) {
    throw new Error("stored payload has an unexpected shape");
  }
  return { ratings, minShare };
}
