import { describe, expect, test } from "vitest";
import realList from "../public/data/kinks.json";
import { NOT_APPLICABLE as NA, commonsImage, compareRatings, sanitizeRatings, validateList } from "../public/shared/match.js";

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

describe("compareRatings", () => {
  test("returns each person's shared ratings, whatever the other rated", () => {
    const mine = person(2, { a: 3, b: [6, 0], c: 2 });
    const partner = person(4, { a: 5, b: [0, 4], d: [6, NA] });
    expect(compareRatings(list, mine, partner)).toEqual({
      mine: { minShare: 2, ratings: { a: 3, b: [6, 0], c: 2 } },
      partner: { minShare: 4, ratings: { a: 5, b: [0, 4], d: [6, NA] } },
    });
  });

  test("each person's minimum applies to their own ratings", () => {
    // Stored data should never hold a rating below minShare, but the check must not rely on that.
    const result = compareRatings(list, person(5, { a: 4, c: 5 }), person(1, { a: 1, c: NA }));
    expect(result.mine.ratings).toEqual({ c: 5 });
    expect(result.partner.ratings).toEqual({ a: 1, c: NA });
  });

  test("drops items no longer in the list and shape mismatches (e.g. an item that gained roles)", () => {
    const result = compareRatings(list, person(2, { removed: 6, b: 6, a: [6, 6] }), person(2, { b: [6, 6], a: 6 }));
    expect(result.mine.ratings).toEqual({});
    expect(result.partner.ratings).toEqual({ a: 6, b: [6, 6] });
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
