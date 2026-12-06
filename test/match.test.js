import { describe, expect, test } from "vitest";
import realList from "../public/data/kinks.json";
import { NOT_APPLICABLE as NA, commonsImage, computeMatches, ratedNearlyEverythingHigh, sanitizeRatings, validateList } from "../public/shared/match.js";

const list = {
  version: 1,
  items: [
    { id: "a", category: "Cat 1", label: "Item A", hasRoles: false },
    { id: "b", category: "Cat 1", label: "Item B", hasRoles: true, roles: { give: "Dominar", receive: "Ser dominado(a)" } },
    { id: "c", category: "Cat 2", label: "Item C", hasRoles: false, description: "Explicação" },
    { id: "d", category: "Cat 2", label: "Item D", hasRoles: true },
  ],
};

const person = (minShare, ratings) => ({ minShare, ratings });

describe("sanitizeRatings", () => {
  test("keeps only known items at or above the minimum", () => {
    expect(sanitizeRatings({ a: 2, b: { give: 5, receive: 1 }, c: 7, unknown: 6 }, list, 3)).toEqual({ b: [5, 0] });
  });

  test("accepts the stored [give, receive] shape too", () => {
    expect(sanitizeRatings({ b: [5, 2], d: [1, 1] }, list, 2)).toEqual({ b: [5, 2] });
  });

  test("keeps 1s when the minimum is 1", () => {
    expect(sanitizeRatings({ a: 1, b: { give: 1, receive: 0 } }, list, 1)).toEqual({ a: 1, b: [1, 0] });
  });

  test("always keeps \"doesn't apply\", whatever the minimum", () => {
    expect(sanitizeRatings({ a: NA, b: { give: NA, receive: 2 }, d: [5, NA] }, list, 6)).toEqual({ a: NA, b: [NA, 0], d: [0, NA] });
  });

  test("drops skipped answers (0)", () => {
    expect(sanitizeRatings({ a: 0, b: { give: 0, receive: 4 } }, list, 2)).toEqual({ b: [0, 4] });
  });

  test("rejects wrong shapes", () => {
    expect(sanitizeRatings({ a: { give: 5 }, b: 5, d: [5] }, list, 2)).toEqual({});
    expect(sanitizeRatings(null, list, 2)).toEqual({});
    expect(sanitizeRatings([5, 5], list, 2)).toEqual({});
  });
});

describe("computeMatches", () => {
  test("single items need both people at or above their own minimum and the level", () => {
    const mine = person(2, { a: 3, c: 2 });
    const partner = person(3, { a: 3, c: 6 });
    expect(computeMatches(list, mine, partner, 2)).toEqual({ matches: [{ id: "a" }, { id: "c" }], maybe: [], notApplicable: [] });
    // At level 3, "c" drops to "maybe": I rated it 2, the partner 6.
    expect(computeMatches(list, mine, partner, 3)).toEqual({ matches: [{ id: "a" }], maybe: [{ id: "c" }], notApplicable: [] });
    // At level 4 nobody reaches it on "a", so it is neither; "c" is still a maybe.
    expect(computeMatches(list, mine, partner, 4)).toEqual({ matches: [], maybe: [{ id: "c" }], notApplicable: [] });
  });

  test("a person's minimum applies even when the level is lower", () => {
    // Stored data should never hold a rating below minShare, but the check must not rely on that.
    const result = computeMatches(list, person(5, { a: 4 }), person(2, { a: 6 }), 2);
    expect(result).toEqual({ matches: [], maybe: [], notApplicable: [] });
  });

  test("role items match crosswise and report the direction", () => {
    const youGive = computeMatches(list, person(3, { b: [5, 0] }), person(3, { b: [0, 4] }), 3);
    expect(youGive.matches).toEqual([{ id: "b", directions: ["give"] }]);

    const both = computeMatches(list, person(3, { b: [4, 4] }), person(3, { b: [4, 4] }), 3);
    expect(both.matches).toEqual([{ id: "b", directions: ["give", "receive"] }]);
  });

  test("one direction can match while the other is a maybe", () => {
    const result = computeMatches(list, person(2, { d: [5, 2] }), person(2, { d: [5, 5] }), 4);
    expect(result).toEqual({
      matches: [{ id: "d", directions: ["give"] }],
      maybe: [{ id: "d", directions: ["receive"] }],
      notApplicable: [],
    });
  });

  test("role items never match on the same side", () => {
    expect(computeMatches(list, person(2, { b: [6, 0] }), person(2, { b: [6, 0] }), 2))
      .toEqual({ matches: [], maybe: [], notApplicable: [] });
  });

  test("only items in both answer sets and the current list are compared", () => {
    const result = computeMatches(list, person(2, { a: 6, removed: 6 }), person(2, { c: 6, removed: 6 }), 2);
    expect(result).toEqual({ matches: [], maybe: [], notApplicable: [] });
  });

  test("shape mismatches (e.g. an item that gained roles) are skipped", () => {
    expect(computeMatches(list, person(2, { b: 6 }), person(2, { b: [6, 6] }), 2)).toEqual({ matches: [], maybe: [], notApplicable: [] });
    expect(computeMatches(list, person(2, { a: [6, 6] }), person(2, { a: 6 }), 2)).toEqual({ matches: [], maybe: [], notApplicable: [] });
  });

  test("shared 1s never count as a match or a maybe", () => {
    const one = person(1, { a: 1, b: [1, 6], d: [1, 1] });
    const keen = person(1, { a: 6, b: [6, 6], d: [6, 6] });
    expect(computeMatches(list, one, keen, 2)).toEqual({ matches: [{ id: "b", directions: ["receive"] }], maybe: [], notApplicable: [] });
    expect(computeMatches(list, one, one, 2)).toEqual({ matches: [], maybe: [], notApplicable: [] });
  });

  test("\"doesn't apply\" shows when the other rating reaches the level, with who marked it", () => {
    const me = person(3, { a: NA, c: 5, d: [NA, 5] });
    const them = person(3, { a: 6, c: NA, d: [5, 4] });
    expect(computeMatches(list, me, them, 4)).toEqual({
      matches: [{ id: "d", directions: ["receive"] }],
      maybe: [],
      notApplicable: [
        { id: "a", by: "me" },
        { id: "c", by: "partner" },
        { id: "d", directions: ["give"], by: "me" },
      ],
    });
  });

  test("\"doesn't apply\" counts like a 1: no match, no maybe, nothing when the other is low", () => {
    // The other rating is below the level: nothing to explain.
    expect(computeMatches(list, person(2, { a: NA }), person(2, { a: 3 }), 4)).toEqual({ matches: [], maybe: [], notApplicable: [] });
    // Both said it doesn't apply.
    expect(computeMatches(list, person(2, { a: NA }), person(2, { a: NA }), 2)).toEqual({ matches: [], maybe: [], notApplicable: [] });
    // Not "high" either.
    expect(ratedNearlyEverythingHigh(list, { a: NA, b: [NA, NA], c: NA, d: [NA, NA] })).toBe(false);
  });

  test("results are in list order and carry no ratings or labels", () => {
    const result = computeMatches(list, person(2, { c: 6, a: 6 }), person(2, { a: 6, c: 6 }), 2);
    expect(result.matches).toEqual([{ id: "a" }, { id: "c" }]);
  });
});

describe("ratedNearlyEverythingHigh", () => {
  // list has 6 slots: a, b(2), c, d(2)
  test("flags 5s and 6s on at least 75% of all slots", () => {
    expect(ratedNearlyEverythingHigh(list, { a: 6, b: [6, 6], c: 6, d: [6, 6] })).toBe(true);
    expect(ratedNearlyEverythingHigh(list, { a: 5, b: [6, 5], c: 6, d: [6, 1] })).toBe(true); // 5 of 6
    expect(ratedNearlyEverythingHigh(list, { a: 5, b: [6, 5], c: 2, d: [6, 1] })).toBe(false); // 4 of 6
  });

  test("unanswered and unshared items count against it", () => {
    expect(ratedNearlyEverythingHigh(list, { a: 6, b: [6, 6] })).toBe(false);
    expect(ratedNearlyEverythingHigh(list, {})).toBe(false);
  });

  test("ignores malformed values", () => {
    expect(ratedNearlyEverythingHigh(list, { a: [6, 6], b: 6, c: 9, d: [6, 6] })).toBe(false);
  });
});

describe("validateList", () => {
  test("accepts the bundled kink list", () => {
    validateList(realList);
  });

  test("rejects duplicate ids", () => {
    expect(() => validateList({ version: 1, items: [list.items[0], list.items[0]] })).toThrow(/duplicate/);
  });

  test("checks role labels and descriptions", () => {
    validateList(list);
    const bad = (item) => ({ version: 1, items: [item] });
    expect(() => validateList(bad({ ...list.items[0], roles: { give: "a", receive: "b" } }))).toThrow(/without hasRoles/);
    expect(() => validateList(bad({ ...list.items[1], roles: { give: "a" } }))).toThrow(/roles.receive/);
    expect(() => validateList(bad({ ...list.items[2], description: " " }))).toThrow(/description/);
    expect(() => validateList(bad({ ...list.items[2], image: "Spider gag.jpg" }))).not.toThrow();
    for (const image of ["", "File:Spider gag.jpg", "https://upload.wikimedia.org/x.jpg", "gag", 42]) {
      expect(() => validateList(bad({ ...list.items[2], image })), String(image)).toThrow(/image/);
    }
    expect(() => validateList(bad({ ...list.items[0], id: "Bad Id" }))).toThrow(/bad id/);
  });

  test("builds Wikimedia Commons URLs from a file name", () => {
    expect(commonsImage("Spider gag (1).jpg")).toEqual({
      src: "https://commons.wikimedia.org/wiki/Special:FilePath/Spider_gag_(1).jpg?width=640",
      page: "https://commons.wikimedia.org/wiki/File:Spider_gag_(1).jpg",
    });
  });
});
