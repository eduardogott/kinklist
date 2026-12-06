// Pure functions shared by the browser, the Worker and the tests.
//
// Stored ratings shape (one JSON object per person):
//   single item: { "<id>": 4 }
//   role item:   { "<id>": [give, receive] }  — 0 means "not shared"
//   NOT_APPLICABLE (-1) means "doesn't apply to me" (e.g. anatomy).
//
// Results hold item ids and ratings only. The browser turns them into labels
// in the visitor's language.

export const SCALE_MAX = 6;
// Each person chooses the lowest rating they share (1 shares everything).
export const MIN_SHARE_RANGE = [1, SCALE_MAX];
export const SHARE_LEVELS = [1, 2, 3, 4, 5, 6];
export const DEFAULT_MIN_SHARE = 3;
export const SIDES = ["give", "receive"];

// "Doesn't apply to me". Always shared, whatever the minimum, so the other
// person can see why there is no rating.
export const NOT_APPLICABLE = -1;

const isRating = (v) => Number.isInteger(v) && v >= 1 && v <= SCALE_MAX;

export function intInRange(value, [min, max]) {
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

// Keeps only items from the current list with valid ratings at or above
// minShare, plus "doesn't apply" answers, in the stored shape. Lower ratings
// are dropped here and never stored. The browser runs it before sending, the server again on receipt.
// Role values may be { give, receive } (as the browser keeps them) or
// [give, receive] (the stored shape).
export function sanitizeRatings(input, list, minShare) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  const keep = (v) => (v === NOT_APPLICABLE ? v : isRating(v) && v >= minShare ? v : 0);

  for (const item of list.items) {
    if (!Object.hasOwn(input, item.id)) continue;
    const value = input[item.id];
    if (item.hasRoles) {
      if (!value || typeof value !== "object") continue;
      const [give, receive] = Array.isArray(value)
        ? (value.length === 2 ? value : [])
        : [value.give, value.receive];
      const pair = [keep(give), keep(receive)];
      if (pair[0] || pair[1]) out[item.id] = pair;
    } else {
      const rating = keep(value);
      if (rating) out[item.id] = rating;
    }
  }
  return out;
}

// mine / partner: { ratings, minShare } in the stored shape.
//
// The comparison is both people's shared ratings, side by side: each person's
// own minimum decides what of theirs is shown, and nothing else is hidden.
// Ratings are checked again against the current list (an item removed or
// changed since they were stored is left out). The browser lays them out by
// category, in its language, so the server never needs any display text.
// minShare is returned too, so an empty spot can be read as "not shared"
// rather than "not rated".
export function compareRatings(list, mine, partner) {
  return {
    mine: { minShare: mine.minShare, ratings: sanitizeRatings(mine.ratings, list, mine.minShare) },
    partner: { minShare: partner.minShare, ratings: sanitizeRatings(partner.ratings, list, partner.minShare) },
  };
}

const ID_PATTERN = /^[a-z0-9_]{1,40}$/;

// Optional item images are Wikimedia Commons files, given by file name
// ("Spider gag.jpg", without "File:"). They are not hosted here: the browser
// loads them from Wikimedia only when someone presses "show image".
const IMAGE_PATTERN = /^[^/\\#?[\]{}|<>:]{1,200}\.(jpe?g|png|gif|webp|svg)$/i;
export const IMAGE_WIDTH = 640;

export function commonsImage(name) {
  const file = encodeURIComponent(name.trim().replace(/ /g, "_"));
  return {
    src: `https://commons.wikimedia.org/wiki/Special:FilePath/${file}?width=${IMAGE_WIDTH}`,
    page: `https://commons.wikimedia.org/wiki/File:${file}`,
  };
}
const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

// Throws on a malformed kink list. Used by the tests and at Worker startup.
export function validateList(list) {
  if (!Number.isInteger(list?.version) || list.version < 1) throw new Error("list.version must be a positive integer");
  if (!Array.isArray(list.items) || list.items.length === 0) throw new Error("list.items must be a non-empty array");
  const seen = new Set();
  for (const item of list.items) {
    if (typeof item.id !== "string" || !ID_PATTERN.test(item.id)) throw new Error(`bad id: ${item.id}`);
    if (seen.has(item.id)) throw new Error(`duplicate id: ${item.id}`);
    seen.add(item.id);
    if (!nonEmpty(item.category)) throw new Error(`bad category: ${item.id}`);
    if (!nonEmpty(item.label)) throw new Error(`bad label: ${item.id}`);
    if (typeof item.hasRoles !== "boolean") throw new Error(`hasRoles must be boolean: ${item.id}`);
    if (item.roles !== undefined) {
      if (!item.hasRoles) throw new Error(`roles set on an item without hasRoles: ${item.id}`);
      for (const side of SIDES) {
        if (!nonEmpty(item.roles?.[side])) throw new Error(`roles.${side} must be a non-empty string: ${item.id}`);
      }
    }
    if (item.description !== undefined && !nonEmpty(item.description)) {
      throw new Error(`description must be a non-empty string: ${item.id}`);
    }
    if (item.image !== undefined && (typeof item.image !== "string" || !IMAGE_PATTERN.test(item.image.trim()))) {
      throw new Error(`image must be a Wikimedia Commons file name like "Example.jpg": ${item.id}`);
    }
  }
}

// Throws on a malformed translation of the list (public/data/kinks.<lang>.json).
// Every key must exist in the main list; missing translations are allowed and
// fall back to the main list's text.
export function validateTranslation(list, translation) {
  const items = new Map(list.items.map((item) => [item.id, item]));
  const categories = new Set(list.items.map((item) => item.category));
  for (const [name, text] of Object.entries(translation.categories ?? {})) {
    if (!categories.has(name)) throw new Error(`unknown category: ${name}`);
    if (!nonEmpty(text)) throw new Error(`empty category translation: ${name}`);
  }
  for (const [id, entry] of Object.entries(translation.items ?? {})) {
    const item = items.get(id);
    if (!item) throw new Error(`unknown item: ${id}`);
    for (const key of Object.keys(entry)) {
      if (!["label", "description", "roles"].includes(key)) throw new Error(`unknown field ${key}: ${id}`);
    }
    if (entry.label !== undefined && !nonEmpty(entry.label)) throw new Error(`empty label: ${id}`);
    if (entry.description !== undefined && !nonEmpty(entry.description)) throw new Error(`empty description: ${id}`);
    if (entry.roles !== undefined) {
      if (!item.hasRoles) throw new Error(`roles on an item without hasRoles: ${id}`);
      for (const side of SIDES) {
        if (!nonEmpty(entry.roles?.[side])) throw new Error(`roles.${side} must be a non-empty string: ${id}`);
      }
    }
  }
}
