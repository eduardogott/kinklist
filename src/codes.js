// 31 symbols: digits 2-9 and A-Z without I, L, O (so no 0/O/1/I/L mix-ups).
export const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 8;
export const DELETE_KEY_LENGTH = 10;

// Largest multiple of the alphabet size that fits in a byte; bytes above it
// are discarded so every symbol is equally likely.
const UNBIASED_MAX = 256 - (256 % ALPHABET.length);

export function generateCode(length = CODE_LENGTH) {
  let code = "";
  while (code.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte >= UNBIASED_MAX) continue;
      code += ALPHABET[byte % ALPHABET.length];
      if (code.length === length) break;
    }
  }
  return code;
}

// Accepts "abcd-efgh", "ABCD EFGH", etc. Returns null for anything malformed.
export function normalizeCode(input, length = CODE_LENGTH) {
  if (typeof input !== "string" || input.length > 32) return null;
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  return code.length === length && [...code].every((ch) => ALPHABET.includes(ch)) ? code : null;
}

export function normalizeDeleteKey(input) {
  return normalizeCode(input, DELETE_KEY_LENGTH);
}
