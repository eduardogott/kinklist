import { describe, expect, test } from "vitest";
import list from "../public/data/kinks.json";
import listEn from "../public/data/kinks.en.json";
import en from "../public/i18n/en.js";
import { LANGUAGES, translateList, translator } from "../public/i18n/index.js";
import ptBR from "../public/i18n/pt-BR.js";
import { LIVE_ERRORS } from "../src/live.js";
import { ERRORS } from "../src/worker.js";
import { validateTranslation } from "../public/shared/match.js";

// "a.b.c" for every leaf, with the value's kind, so a function in one
// language and a string in another is caught too.
function shape(dict, prefix = "") {
  return Object.entries(dict).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) return shape(value, path);
    return [`${path}:${Array.isArray(value) ? `array${value.length}` : typeof value}`];
  });
}

const dictionaries = { "pt-BR": ptBR, en };

describe("interface translations", () => {
  test("every registered language has a dictionary here", () => {
    expect(LANGUAGES.map((l) => l.code).sort()).toEqual(Object.keys(dictionaries).sort());
  });

  test.each(Object.entries(dictionaries))("%s has the same keys as pt-BR", (_code, dict) => {
    expect(shape(dict).sort()).toEqual(shape(ptBR).sort());
  });

  test.each(Object.entries(dictionaries))("%s has a message for every server error", (_code, dict) => {
    for (const code of [...Object.values(ERRORS), ...Object.values(LIVE_ERRORS)]) {
      expect(dict.errors[code], code).toBeTypeOf("string");
    }
  });

  test("the scale has a label for 1 to 6", () => {
    for (const dict of Object.values(dictionaries)) expect(dict.scale.slice(1).every(Boolean)).toBe(true);
  });

  test("translator falls back to the default language, then to the key", () => {
    const t = translator({ a: "x" }, { a: "y", b: "z", f: (n) => `n=${n}` });
    expect(t("a")).toBe("x");
    expect(t("b")).toBe("z");
    expect(t("f", 2)).toBe("n=2");
    expect(t("missing.key")).toBe("missing.key");
  });
});

describe("list translations", () => {
  test("kinks.en.json only refers to existing items and categories", () => {
    validateTranslation(list, listEn);
  });

  test("kinks.en.json translates every item and category", () => {
    // Not required (missing text falls back to Portuguese), but keeps the
    // English list complete. Remove this test if you'd rather allow gaps.
    expect(Object.keys(listEn.items).sort()).toEqual(list.items.map((i) => i.id).sort());
    expect(Object.keys(listEn.categories).sort()).toEqual([...new Set(list.items.map((i) => i.category))].sort());
    for (const item of list.items) {
      if (item.roles) expect(listEn.items[item.id].roles, item.id).toBeDefined();
      if (item.description) expect(listEn.items[item.id].description, item.id).toBeDefined();
    }
  });

  test("validateTranslation rejects unknown ids and roles on single items", () => {
    expect(() => validateTranslation(list, { items: { nope: { label: "x" } } })).toThrow(/unknown item/);
    expect(() => validateTranslation(list, { items: { banho_juntos: { roles: { give: "a", receive: "b" } } } })).toThrow(/without hasRoles/);
    expect(() => validateTranslation(list, { categories: { Nope: "x" } })).toThrow(/unknown category/);
  });

  test("translateList keeps ids and categories, changes only the text", () => {
    const translated = translateList(list, listEn);
    expect(translated.items.map((i) => [i.id, i.category, i.hasRoles])).toEqual(list.items.map((i) => [i.id, i.category, i.hasRoles]));
    expect(translated.items.find((i) => i.id === "massagem").label).toBe("Sensual massage");
    expect(translated.categoryName("Brinquedos")).toBe("Toys");
    expect(translateList(list, null).items[0].label).toBe(list.items[0].label);
  });
});
