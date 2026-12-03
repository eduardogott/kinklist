import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ALPHABET, CODE_LENGTH, DELETE_KEY_LENGTH, generateCode, normalizeCode, normalizeDeleteKey } from "../src/codes.js";
import { DEFAULT_ROLES, computeMatches, sanitizeRatings, validateList } from "../src/match.js";

const realList = JSON.parse(readFileSync(new URL("../public/data/kinks.json", import.meta.url), "utf8"));

const list = {
  version: 1,
  items: [
    { id: "a", category: "Cat 1", label: "Item A", hasRoles: false },
    { id: "b", category: "Cat 1", label: "Item B", hasRoles: true, roles: { give: "Dominar", receive: "Ser dominado(a)" } },
    { id: "c", category: "Cat 2", label: "Item C", hasRoles: false, description: "Explicação" },
    { id: "d", category: "Cat 2", label: "Item D", hasRoles: true },
  ],
};

test("the bundled kink list is valid", () => {
  validateList(realList);
});

test("codes use only the unambiguous alphabet", () => {
  assert.equal(ALPHABET.length, 31);
  assert.doesNotMatch(ALPHABET, /[01OIL]/);
  for (let i = 0; i < 500; i++) {
    const code = generateCode();
    assert.equal(code.length, CODE_LENGTH);
    for (const ch of code) assert.ok(ALPHABET.includes(ch), code);
  }
});

test("normalizeCode accepts friendly input and rejects malformed codes", () => {
  assert.equal(normalizeCode("abcd-efgh"), "ABCDEFGH");
  assert.equal(normalizeCode(" ABCD EFGH "), "ABCDEFGH");
  assert.equal(normalizeCode("ABCD0FGH"), null);
  assert.equal(normalizeCode("ABCDEFG"), null);
  assert.equal(normalizeCode("ABCDEFGHJ"), null);
  assert.equal(normalizeCode(12345678), null);
});

test("deletion keys are 10 characters and normalize separately from codes", () => {
  const key = generateCode(DELETE_KEY_LENGTH);
  assert.equal(key.length, 10);
  assert.equal(normalizeDeleteKey(`${key.slice(0, 5)}-${key.slice(5)}`.toLowerCase()), key);
  assert.equal(normalizeDeleteKey("ABCDEFGH"), null);
  assert.equal(normalizeCode(key), null);
});

test("sanitizeRatings keeps only known items at or above the minimum", () => {
  const out = sanitizeRatings(
    { a: 2, b: { give: 5, receive: 1 }, c: 7, unknown: 6 },
    list,
    3,
  );
  assert.deepEqual(out, { b: [5, 0] });
});

test("sanitizeRatings rejects wrong shapes", () => {
  assert.deepEqual(sanitizeRatings({ a: { give: 5 }, b: 5 }, list, 2), {});
  assert.deepEqual(sanitizeRatings(null, list, 2), {});
  assert.deepEqual(sanitizeRatings([5, 5], list, 2), {});
});

test("single items need both people at or above their own minimum and the threshold", () => {
  const mine = { minShare: 2, ratings: { a: 3, c: 2 } };
  const partner = { minShare: 3, ratings: { a: 3, c: 6 } };

  assert.deepEqual(computeMatches(list, mine, partner, 2), {
    total: 2,
    categories: [
      { name: "Cat 1", items: [{ id: "a", label: "Item A" }] },
      { name: "Cat 2", items: [{ id: "c", label: "Item C", description: "Explicação" }] },
    ],
  });
  // threshold 3 drops "c" because I rated it 2
  assert.equal(computeMatches(list, mine, partner, 3).total, 1);
  assert.equal(computeMatches(list, mine, partner, 4).total, 0);
});

test("a person's minimum applies even when the threshold is lower", () => {
  // Stored data should never hold a rating below min_share, but the check must not rely on that.
  const mine = { minShare: 5, ratings: { a: 4 } };
  const partner = { minShare: 2, ratings: { a: 6 } };
  assert.equal(computeMatches(list, mine, partner, 2).total, 0);
});

test("role items match crosswise and report the direction", () => {
  const youGive = computeMatches(
    list,
    { minShare: 3, ratings: { b: [5, 0] } },
    { minShare: 3, ratings: { b: [0, 4] } },
    3,
  );
  assert.deepEqual(youGive.categories[0].items[0].directions, ["give"]);
  assert.deepEqual(youGive.categories[0].items[0].roles, { give: "Dominar", receive: "Ser dominado(a)" });

  const both = computeMatches(
    list,
    { minShare: 3, ratings: { b: [4, 4] } },
    { minShare: 3, ratings: { b: [4, 4] } },
    3,
  );
  assert.deepEqual(both.categories[0].items[0].directions, ["give", "receive"]);
});

test("role items without custom labels fall back to Fazer/Receber", () => {
  const result = computeMatches(
    list,
    { minShare: 2, ratings: { d: [0, 5] } },
    { minShare: 2, ratings: { d: [5, 0] } },
    2,
  );
  assert.deepEqual(result.categories[0].items[0], {
    id: "d", label: "Item D", directions: ["receive"], roles: DEFAULT_ROLES,
  });
});

test("role items never match on the same side", () => {
  const result = computeMatches(
    list,
    { minShare: 2, ratings: { b: [6, 0] } },
    { minShare: 2, ratings: { b: [6, 0] } },
    2,
  );
  assert.equal(result.total, 0);
});

test("only items in both answer sets and the current list are compared", () => {
  const result = computeMatches(
    list,
    { minShare: 2, ratings: { a: 6, removed: 6 } },
    { minShare: 2, ratings: { c: 6, removed: 6 } },
    2,
  );
  assert.equal(result.total, 0);
});

test("shape mismatches (e.g. an item that gained roles) are skipped", () => {
  const result = computeMatches(
    list,
    { minShare: 2, ratings: { b: 6 } },
    { minShare: 2, ratings: { b: [6, 6] } },
    2,
  );
  assert.equal(result.total, 0);
});

test("validateList rejects duplicate ids", () => {
  assert.throws(() => validateList({ version: 1, items: [list.items[0], list.items[0]] }), /duplicate/);
});

test("validateList checks role labels and descriptions", () => {
  validateList(list);
  const bad = (item) => ({ version: 1, items: [item] });
  assert.throws(() => validateList(bad({ ...list.items[0], roles: { give: "a", receive: "b" } })), /without hasRoles/);
  assert.throws(() => validateList(bad({ ...list.items[1], roles: { give: "a" } })), /roles.receive/);
  assert.throws(() => validateList(bad({ ...list.items[2], description: " " })), /description/);
});
