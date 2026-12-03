// Available interface languages. The first one is the default.
// To add a language: create i18n/<code>.js with the same keys as pt-BR.js,
// add it below, and optionally add data/kinks.<code>.json for the list.
export const LANGUAGES = [
  { code: "pt-BR", name: "Português", load: () => import("./pt-BR.js"), privacy: "/privacidade" },
  { code: "en", name: "English", load: () => import("./en.js"), list: "/data/kinks.en.json", privacy: "/privacy" },
];

export const DEFAULT_LANGUAGE = LANGUAGES[0].code;

export function findLanguage(code) {
  return LANGUAGES.find((lang) => lang.code === code) ?? LANGUAGES[0];
}

// Builds t(key, ...args) over a dictionary, falling back to another one
// (the default language) and finally to the key itself.
export function translator(messages, fallback = {}) {
  const lookup = (dict, key) => key.split(".").reduce((node, part) => node?.[part], dict);
  return (key, ...args) => {
    let value = lookup(messages, key);
    if (value === undefined) value = lookup(fallback, key);
    if (value === undefined) return key;
    return typeof value === "function" ? value(...args) : value;
  };
}

// Overlays a list translation (data/kinks.<code>.json) on the main list.
// Ids, categories and roles stay as they are for matching; only the text
// shown changes. `categoryName` maps the main list's category to its label.
export function translateList(list, translation) {
  const items = list.items.map((item) => {
    const entry = translation?.items?.[item.id];
    if (!entry) return item;
    return {
      ...item,
      label: entry.label ?? item.label,
      description: entry.description ?? item.description,
      roles: entry.roles ?? item.roles,
    };
  });
  const categories = translation?.categories ?? {};
  return { ...list, items, categoryName: (name) => categories[name] ?? name };
}
