// Pure functions shared by the Worker and the tests.
//
// Stored ratings shape (one JSON object per code):
//   single item: { "<id>": 4 }
//   role item:   { "<id>": [give, receive] }  — 0 means "not shared"

export const MIN_SHARE_RANGE = [2, 6];
export const THRESHOLD_RANGE = [2, 6];
export const DEFAULT_ROLES = { give: "Fazer", receive: "Receber" };

const isRating = (v) => Number.isInteger(v) && v >= 1 && v <= 6;

export function intInRange(value, [min, max]) {
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

// Keeps only items from the current list with valid ratings at or above
// minShare. Lower ratings are dropped here and never stored.
// Input shape (from the browser): { "<id>": n } or { "<id>": { give, receive } }.
export function sanitizeRatings(input, list, minShare) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  const keep = (v) => (isRating(v) && v >= minShare ? v : 0);

  for (const item of list.items) {
    if (!Object.hasOwn(input, item.id)) continue;
    const value = input[item.id];
    if (item.hasRoles) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const give = keep(value.give);
      const receive = keep(value.receive);
      if (give || receive) out[item.id] = [give, receive];
    } else {
      const rating = keep(value);
      if (rating) out[item.id] = rating;
    }
  }
  return out;
}

// mine / partner: { ratings, minShare }. "give" means the person who entered
// "Seu código" does it and the partner receives; "receive" is the reverse.
// Role entries carry the item's role labels so the browser can phrase them.
// Only item ids present in the current list and in both answer sets are used.
export function computeMatches(list, mine, partner, threshold) {
  const floorMine = Math.max(mine.minShare, threshold);
  const floorPartner = Math.max(partner.minShare, threshold);
  const meets = (v, floor) => isRating(v) && v >= floor;

  const categories = new Map();
  let total = 0;

  for (const item of list.items) {
    if (!Object.hasOwn(mine.ratings, item.id) || !Object.hasOwn(partner.ratings, item.id)) continue;
    const a = mine.ratings[item.id];
    const b = partner.ratings[item.id];
    let entry = null;

    if (item.hasRoles) {
      if (!Array.isArray(a) || !Array.isArray(b)) continue;
      const directions = [];
      if (meets(a[0], floorMine) && meets(b[1], floorPartner)) directions.push("give");
      if (meets(a[1], floorMine) && meets(b[0], floorPartner)) directions.push("receive");
      if (directions.length) entry = { id: item.id, label: item.label, directions, roles: item.roles ?? DEFAULT_ROLES };
    } else if (meets(a, floorMine) && meets(b, floorPartner)) {
      entry = { id: item.id, label: item.label };
    }

    if (!entry) continue;
    if (item.description) entry.description = item.description;
    if (!categories.has(item.category)) categories.set(item.category, []);
    categories.get(item.category).push(entry);
    total++;
  }

  return {
    total,
    categories: [...categories].map(([name, items]) => ({ name, items })),
  };
}

// Throws on a malformed kink list. Used by the tests and at Worker startup.
export function validateList(list) {
  if (!Number.isInteger(list?.version) || list.version < 1) throw new Error("list.version must be a positive integer");
  if (!Array.isArray(list.items) || list.items.length === 0) throw new Error("list.items must be a non-empty array");
  const seen = new Set();
  for (const item of list.items) {
    if (typeof item.id !== "string" || !/^[a-z0-9_]{1,40}$/.test(item.id)) throw new Error(`bad id: ${item.id}`);
    if (seen.has(item.id)) throw new Error(`duplicate id: ${item.id}`);
    seen.add(item.id);
    if (typeof item.category !== "string" || !item.category.trim()) throw new Error(`bad category: ${item.id}`);
    if (typeof item.label !== "string" || !item.label.trim()) throw new Error(`bad label: ${item.id}`);
    if (typeof item.hasRoles !== "boolean") throw new Error(`hasRoles must be boolean: ${item.id}`);
    if (item.roles !== undefined) {
      if (!item.hasRoles) throw new Error(`roles set on an item without hasRoles: ${item.id}`);
      for (const side of ["give", "receive"]) {
        if (typeof item.roles?.[side] !== "string" || !item.roles[side].trim()) {
          throw new Error(`roles.${side} must be a non-empty string: ${item.id}`);
        }
      }
    }
    if (item.description !== undefined && (typeof item.description !== "string" || !item.description.trim())) {
      throw new Error(`description must be a non-empty string: ${item.id}`);
    }
  }
}
