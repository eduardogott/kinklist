// Pure functions shared by the browser, the Worker and the tests.
//
// Stored ratings shape (one JSON object per person):
//   single item: { "<id>": 4 }
//   role item:   { "<id>": [give, receive] }  — 0 means "not shared"
//   NOT_APPLICABLE (-1) means "doesn't apply to me" (e.g. anatomy).
//
// Results hold item ids only. The browser turns them into labels in the
// visitor's language, so the server never needs any display text.

export const SCALE_MAX = 6;
// Sharing from 1 is allowed: it is each person's choice. A shared 1 ("would
// never do it") never shows up as a match or a maybe, though.
export const MIN_SHARE_RANGE = [1, SCALE_MAX];
export const THRESHOLD_RANGE = [2, SCALE_MAX];
// Values offered for the sharing minimum and for the comparison level.
export const SHARE_LEVELS = [1, 2, 3, 4, 5, 6];
export const LEVELS = [2, 3, 4, 5, 6];
// Lowest rating that can count towards a match or a maybe.
const LOWEST_POSITIVE = 2;
// Defaults: share from 3 (curious) and show matches from 4 (I like it), so
// "I like it" + "curious" lands in "maybe" instead of being lost or mixed in.
export const DEFAULT_MIN_SHARE = 3;
export const DEFAULT_LEVEL = 4;
export const SIDES = ["give", "receive"];

// "Doesn't apply to me". Always shared, whatever the minimum, so the other
// person can see it; everywhere a value is needed it counts like a 1 (never a
// match or a maybe, never "high").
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
// A pair of ratings (mine, partner's) is:
//   - a match when both are at or above the level and their owner's minimum;
//   - a "maybe" when both were shared (at or above their owner's minimum),
//     both are at least 2 and only one of them reaches the level;
//   - "doesn't apply" when one person marked it so and the other's rating
//     reaches the level (it would have matched). `by` says who marked it,
//     from the "mine" side's point of view: "me" or "partner".
// For role items each direction is checked on its own: "give" means the
// person on the "mine" side does it and the partner receives; "receive" is
// the reverse. Only ids in the current list and in both answer sets count.
export function computeMatches(list, mine, partner, threshold) {
  const floorMine = Math.max(mine.minShare, threshold);
  const floorPartner = Math.max(partner.minShare, threshold);
  const at = (v, floor) => isRating(v) && v >= floor;

  const classify = (a, b) => {
    if (a === NOT_APPLICABLE) return b !== NOT_APPLICABLE && at(b, floorPartner) ? "naMe" : null;
    if (b === NOT_APPLICABLE) return at(a, floorMine) ? "naPartner" : null;
    if (!at(a, mine.minShare) || !at(b, partner.minShare)) return null;
    if (a < LOWEST_POSITIVE || b < LOWEST_POSITIVE) return null;
    const upA = at(a, floorMine);
    const upB = at(b, floorPartner);
    if (upA && upB) return "match";
    return upA || upB ? "maybe" : null;
  };

  const matches = [];
  const maybe = [];
  const notApplicable = [];
  const by = { naMe: "me", naPartner: "partner" };

  for (const item of list.items) {
    if (!Object.hasOwn(mine.ratings, item.id) || !Object.hasOwn(partner.ratings, item.id)) continue;
    const a = mine.ratings[item.id];
    const b = partner.ratings[item.id];

    if (!item.hasRoles) {
      if (Array.isArray(a) || Array.isArray(b)) continue;
      const kind = classify(a, b);
      if (kind === "match") matches.push({ id: item.id });
      else if (kind === "maybe") maybe.push({ id: item.id });
      else if (kind) notApplicable.push({ id: item.id, by: by[kind] });
      continue;
    }

    if (!Array.isArray(a) || !Array.isArray(b)) continue;
    const found = { match: [], maybe: [], naMe: [], naPartner: [] };
    const give = classify(a[0], b[1]);
    const receive = classify(a[1], b[0]);
    if (give) found[give].push("give");
    if (receive) found[receive].push("receive");
    if (found.match.length) matches.push({ id: item.id, directions: found.match });
    if (found.maybe.length) maybe.push({ id: item.id, directions: found.maybe });
    for (const kind of ["naMe", "naPartner"]) {
      if (found[kind].length) notApplicable.push({ id: item.id, directions: found[kind], by: by[kind] });
    }
  }

  return { matches, maybe, notApplicable };
}

// "Rated nearly everything high" check, shown to the other person as a
// warning: rating everything at the top is how someone would find out what
// you marked. Counts answer slots (a role item has two) over the whole list,
// so skipping or not sharing items keeps the share low.
export const HIGH_RATING = 5;
export const HIGH_SHARE = 0.75;

export function ratedNearlyEverythingHigh(list, ratings) {
  let slots = 0;
  let high = 0;
  for (const item of list.items) {
    const value = ratings?.[item.id];
    const values = item.hasRoles ? (Array.isArray(value) ? value : [0, 0]) : [Array.isArray(value) ? 0 : value];
    slots += values.length;
    high += values.filter((v) => isRating(v) && v >= HIGH_RATING).length;
  }
  return slots > 0 && high / slots >= HIGH_SHARE;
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
