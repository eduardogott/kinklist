import { LANGUAGES, DEFAULT_LANGUAGE, findLanguage, translateList, translator } from "./i18n/index.js";
import defaultMessages from "./i18n/pt-BR.js";
import { LiveClient } from "./live-client.js";
import { formatCode, formatKey, generateToken, normalizeCode, normalizeDeleteKey } from "./shared/codes.js";
import { DEFAULT_LEVEL, DEFAULT_MIN_SHARE, LEVELS, NOT_APPLICABLE, SCALE_MAX, SHARE_LEVELS, SIDES, commonsImage, sanitizeRatings } from "./shared/match.js";

const SKIPPED = 0;
const REJECTED = 1; // "Nunca faria", used by "none of this appeals to me"
const PROGRESS_KEY = "kinklist:progresso";
const AGE_KEY = "kinklist:18";
const SAFETY_KEY = "kinklist:seguranca";
const PARTNER_KEY = "kinklist:parceiro";
const LANG_KEY = "kinklist:idioma";
const LIVE_KEY = "kinklist:ao-vivo";

// Storage can be missing or throw (private mode, blocked site data); the app
// works without it, it just won't remember anything.
const storage = {
  get(area, key) {
    try { return window[area].getItem(key); } catch { return null; }
  },
  set(area, key, value) {
    try { window[area].setItem(key, value); } catch { /* unavailable */ }
  },
  remove(area, key) {
    try { window[area].removeItem(key); } catch { /* unavailable */ }
  },
};

const savedPartner = storage.get("sessionStorage", PARTNER_KEY) || "";

const state = {
  lang: DEFAULT_LANGUAGE,
  t: translator(defaultMessages),
  ageOk: storage.get("sessionStorage", AGE_KEY) === "1",
  safetyOk: storage.get("sessionStorage", SAFETY_KEY) === "1",
  baseList: null, // data/kinks.json as published (ids, categories, Portuguese text)
  list: null, // baseList with the current language's text
  listError: false,
  itemsById: new Map(),
  categories: [], // [{ key, name, items }]; key is the category in kinks.json
  // id -> -1..6, or { give, receive } for role items. 0 = skipped, -1 = doesn't apply; a missing value = blank.
  ratings: {},
  step: 0,
  reviewBlanks: false,
  lastCode: null,
  codes: { mine: "", partner: savedPartner },
  partnerFromLink: Boolean(savedPartner),
  threshold: DEFAULT_LEVEL,
  results: null, // { source: "code" | "live", threshold, matches, maybe }
  // { code, token, client, info (last "state" message), status, pendingFinish, wantResults }
  live: null,
  liveNotice: null,
};

const t = (key, ...args) => state.t(key, ...args);
const $ = (ref) => document.querySelector(`[data-ref="${ref}"]`);
const views = [...document.querySelectorAll("[data-view]")];
const isAnswer = (v) => Number.isInteger(v) && v >= NOT_APPLICABLE && v <= SCALE_MAX;
const sidesOf = (item) => (item.hasRoles ? SIDES : [""]);
const currentPath = () => location.hash.replace(/^#\/?/, "");

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...children);
  return node;
}

// Only for text from our own i18n files, which may hold <strong>, <em>, <a>.
function htmlItem(tag, html) {
  const node = document.createElement(tag);
  node.innerHTML = html;
  return node;
}

// ---------- language ----------

async function setLanguage(code) {
  const lang = findLanguage(code);
  try {
    const [messages, listText] = await Promise.all([
      lang.load().then((m) => m.default),
      lang.list ? fetch(lang.list, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null,
    ]);
    state.lang = lang.code;
    state.t = translator(messages, defaultMessages);
    state.listText = listText;
  } catch {
    state.lang = DEFAULT_LANGUAGE;
    state.t = translator(defaultMessages);
    state.listText = null;
  }
  storage.set("localStorage", LANG_KEY, state.lang);
  applyList();
  applyStatic();
}

function applyStatic() {
  document.documentElement.lang = state.lang;
  document.querySelector('meta[name="description"]').content = t("meta.description");

  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll("[data-i18n-html]")) node.innerHTML = t(node.dataset.i18nHtml);
  for (const node of document.querySelectorAll("[data-i18n-attr]")) {
    for (const pair of node.dataset.i18nAttr.split(";")) {
      const [attr, key] = pair.split(":").map((s) => s.trim());
      if (attr && key) node.setAttribute(attr, t(key));
    }
  }

  const privacy = findLanguage(state.lang).privacy;
  $("privacy-link").href = privacy;
  $("footer-privacy").href = privacy;

  $("language").replaceChildren(...LANGUAGES.map((lang) =>
    h("option", { value: lang.code, selected: lang.code === state.lang }, lang.name)));
  $("privacy-points").replaceChildren(...t("home.privacyPoints").map((text) => htmlItem("li", text)));
  $("live-steps").replaceChildren(...t("live.steps").map((text) => htmlItem("li", text)));
  $("safety-list").replaceChildren(...t("safety.points").map((text) => htmlItem("li", text)));

  const scale = t("scale");
  $("legend-list").replaceChildren(...scale.slice(1).map((label, i) =>
    h("li", { "data-value": i + 1 }, h("span", { class: "dot" }, String(i + 1)), label)));

  for (const ref of ["min-share", "finish-min-share"]) {
    const box = $(ref);
    const checked = Number(box.querySelector("input:checked")?.value) || DEFAULT_MIN_SHARE;
    box.replaceChildren(...SHARE_LEVELS.map((n) => h("label", { class: "choice" },
      h("input", { type: "radio", name: "minShare", value: n, checked: n === checked }),
      h("span", {}, h("strong", {}, t("share.choice", n)), h("small", {}, `${n} = ${scale[n]}`)),
    )));
  }

  for (const ref of ["threshold", "results-level"]) {
    $(ref).replaceChildren(...LEVELS.map((n) =>
      h("option", { value: n, selected: n === state.threshold }, t("compare.levelOption", n, scale[n]))));
  }
}

// ---------- list & local progress ----------

async function loadList() {
  try {
    const res = await fetch("/data/kinks.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(String(res.status));
    state.baseList = await res.json();
    applyList();
    restoreProgress();
  } catch {
    state.listError = true;
  }
}

function applyList() {
  if (!state.baseList) return;
  const list = translateList(state.baseList, state.listText);
  const byCategory = new Map();
  for (const item of list.items) {
    if (!byCategory.has(item.category)) byCategory.set(item.category, []);
    byCategory.get(item.category).push(item);
  }
  state.list = list;
  state.itemsById = new Map(list.items.map((item) => [item.id, item]));
  state.categories = [...byCategory].map(([key, items]) => ({ key, name: list.categoryName(key), items }));
}

// Saved answers from an older list version keep every id that still exists
// with the same shape; everything else is dropped.
function restoreProgress() {
  let saved = null;
  try { saved = JSON.parse(storage.get("localStorage", PROGRESS_KEY)); } catch { return; }
  if (!saved || typeof saved !== "object" || !saved.ratings || typeof saved.ratings !== "object") return;

  const ratings = {};
  for (const [id, value] of Object.entries(saved.ratings)) {
    const item = state.itemsById.get(id);
    if (!item) continue;
    if (item.hasRoles) {
      if (!value || typeof value !== "object") continue;
      const kept = {};
      for (const side of SIDES) if (isAnswer(value[side])) kept[side] = value[side];
      if (Object.keys(kept).length) ratings[id] = kept;
    } else if (isAnswer(value)) {
      ratings[id] = value;
    }
  }
  state.ratings = ratings;
  const step = Number(saved.step);
  state.step = Number.isInteger(step) ? Math.min(Math.max(step, 0), state.categories.length - 1) : 0;
}

function saveProgress() {
  storage.set("localStorage", PROGRESS_KEY, JSON.stringify({
    version: state.baseList.version,
    step: state.step,
    ratings: state.ratings,
  }));
  syncLiveProgress();
}

function clearProgress() {
  state.ratings = {};
  state.step = 0;
  state.reviewBlanks = false;
  storage.remove("localStorage", PROGRESS_KEY);
  syncLiveProgress();
}

function getRating(id, side) {
  const value = state.ratings[id];
  return side ? value?.[side] : value;
}

// value: 1..6, SKIPPED, NOT_APPLICABLE, or undefined to clear.
function setRating(id, side, value) {
  if (!side) {
    if (value === undefined) delete state.ratings[id];
    else state.ratings[id] = value;
    return;
  }
  const next = { ...(state.ratings[id] || {}) };
  if (value === undefined) delete next[side];
  else next[side] = value;
  if (Object.keys(next).length) state.ratings[id] = next;
  else delete state.ratings[id];
}

// Counts answer slots (a role item has two). Skipped slots count as answered.
function statsFor(items) {
  let total = 0;
  let answered = 0;
  let skipped = 0;
  for (const item of items) {
    for (const side of sidesOf(item)) {
      const value = getRating(item.id, side);
      total++;
      if (value !== undefined) answered++;
      if (value === SKIPPED) skipped++;
    }
  }
  return { total, answered, skipped, blank: total - answered };
}

const totals = () => statsFor(state.list ? state.list.items : []);
const categoryStats = () => state.categories.map((c, index) => ({ index, name: c.name, ...statsFor(c.items) }));

function firstBlankStep() {
  const index = categoryStats().findIndex((s) => s.blank > 0);
  return index === -1 ? state.step : index;
}

function fillCategory(items, value, onlyBlank) {
  for (const item of items) {
    for (const side of sidesOf(item)) {
      if (!onlyBlank || getRating(item.id, side) === undefined) setRating(item.id, side, value);
    }
  }
  saveProgress();
}

// Number of rated slots at or above `minimum` (skipped slots never count).
function countRated(minimum = 1) {
  let n = 0;
  for (const value of Object.values(state.ratings)) {
    const values = typeof value === "number" ? [value] : [value.give, value.receive];
    n += values.filter((v) => v >= minimum).length;
  }
  return n;
}

// Only ratings at or above the sharing minimum are ever sent; skipped never are.
const sharedRatings = (minShare) => sanitizeRatings(state.ratings, state.baseList, minShare);

// ---------- routing ----------

function go(path, replace = false) {
  const hash = `#/${path}`;
  if (location.hash === hash) route();
  else if (replace) location.replace(hash);
  else location.hash = hash;
}

function show(name) {
  for (const view of views) view.hidden = view.dataset.view !== name;
  window.scrollTo(0, 0);
  document.querySelector(`[data-view="${name}"] h1`)?.focus({ preventScroll: true });
}

const visible = (name) => !document.querySelector(`[data-view="${name}"]`).hidden;

function route() {
  if (!state.ageOk) return show("gate");
  let path = currentPath();

  // Share links look like #/comparar/XXXX-XXXX and live links like
  // #/ao-vivo/XXXX-XXXX. The code is moved out of the address bar and history.
  const shared = path.match(/^comparar\/(.+)$/);
  if (shared) {
    const code = normalizeCode(safeDecode(shared[1]));
    if (code) {
      state.codes.partner = formatCode(code);
      state.partnerFromLink = true;
      storage.set("sessionStorage", PARTNER_KEY, state.codes.partner);
    }
    history.replaceState(null, "", "#/comparar");
    path = "comparar";
  }
  const liveLink = path.match(/^ao-vivo\/(.+)$/);
  if (liveLink) {
    history.replaceState(null, "", "#/ao-vivo");
    path = "ao-vivo";
    const code = normalizeCode(safeDecode(liveLink[1]));
    if (code) joinLive(code, { confirmSwitch: true });
  }

  if (["teste", "enviar", "terminar"].includes(path) && !state.list) {
    if (state.listError) return go("", true);
    for (const view of views) view.hidden = true; // route() runs again once the list loads
    return;
  }

  switch (path) {
    case "teste":
      if (!state.safetyOk) {
        renderHome();
        show("home");
        return openSafetyDialog();
      }
      renderTest();
      return show("test");
    case "enviar":
      renderSubmit();
      return show("submit");
    case "terminar":
      if (!state.live || state.live.info?.me.done) return go("ao-vivo", true);
      renderFinish();
      return show("finish");
    case "ao-vivo":
      renderLive();
      return show("live");
    case "codigo":
      if (!state.lastCode) return go("", true);
      renderCode();
      return show("code");
    case "comparar":
      renderCompare();
      return show("compare");
    case "resultado":
      if (!state.results) return go("", true);
      renderResults();
      return show("results");
    case "apagar":
      renderDelete();
      return show("delete");
    default:
      renderHome();
      return show("home");
  }
}

// Re-renders the current view in place (after a language change).
function rerender() {
  const scrollY = window.scrollY;
  const active = views.find((view) => !view.hidden)?.dataset.view;
  const renderers = {
    home: renderHome, test: renderTest, submit: renderSubmit, finish: renderFinish, live: renderLive,
    code: renderCode, compare: renderCompare, results: renderResults, delete: renderDelete,
  };
  if (active && renderers[active] && (active !== "test" || state.list)) renderers[active]();
  window.scrollTo(0, scrollY);
}

// ---------- home ----------

function renderHome() {
  const { total, answered } = totals();
  $("home-start").textContent = answered ? t("home.continue") : t("home.start");
  $("home-progress").textContent = answered ? t("home.progress", answered, total) : t("home.duration");
  $("home-clear").hidden = !answered;
  $("home-live").textContent = state.live ? t("live.title") : t("home.liveStart");
  showError("home-error", state.listError ? t("errors.list") : null);
}

// ---------- safety & blank dialogs ----------

function openSafetyDialog() {
  const dialog = $("safety-dialog");
  if (dialog.open) return;
  dialog.returnValue = "";
  dialog.showModal();
}

function onSafetyClose() {
  if ($("safety-dialog").returnValue === "ok") {
    state.safetyOk = true;
    storage.set("sessionStorage", SAFETY_KEY, "1");
    route();
  } else if (/^#\/(teste|enviar|terminar)/.test(location.hash)) {
    go(state.live ? "ao-vivo" : "", true);
  }
}

function openBlankDialog() {
  const withBlanks = categoryStats().filter((s) => s.blank > 0);
  const blank = withBlanks.reduce((n, s) => n + s.blank, 0);
  $("blank-title").textContent = t("blank.title", blank);
  $("blank-list").replaceChildren(...withBlanks.map((s) => h("li", {},
    h("button", { type: "button", class: "link", "data-action": "review-step", "data-step": s.index }, s.name),
    h("span", { class: "muted" }, t("blank.count", s.blank)),
  )));
  const dialog = $("blank-dialog");
  if (!dialog.open) dialog.showModal();
}

function reviewStep(index) {
  $("blank-dialog").close();
  state.reviewBlanks = true;
  state.step = index;
  saveProgress();
  renderTest();
  show("test");
  document.querySelector(".item.is-blank")?.scrollIntoView({ block: "center" });
}

// Where "Concluir" leads: the live session's send screen, or the code screen.
function finishDestination() {
  if (!state.live) return "enviar";
  return state.live.info?.me.done ? "ao-vivo" : "terminar";
}

// ---------- test ----------

function renderTest() {
  const last = state.categories.length - 1;
  const category = state.categories[state.step];
  $("test-step").textContent = t("test.step", state.step + 1, state.categories.length);
  $("test-category").textContent = category.name;
  const items = $("test-items");
  items.classList.toggle("review", state.reviewBlanks);
  items.replaceChildren(...category.items.map(itemCard));
  $("next-step").textContent = state.step === last ? t("test.finish") : t("test.next");
  $("prev-step").textContent = state.step === 0 ? (state.live ? t("live.title") : t("test.start")) : t("test.back");
  updateProgress();
  renderLiveBanner();
}

function itemCard(item) {
  const li = h("li", { class: "item" },
    h("p", { class: "item-label" }, item.label),
    item.description ? h("p", { class: "item-desc" }, item.description) : "",
    item.image ? imageToggle(item) : "",
  );
  for (const side of sidesOf(item)) li.append(scaleRow(item, side));
  markBlank(li, item);
  return li;
}

function markBlank(li, item) {
  li.classList.toggle("is-blank", sidesOf(item).some((side) => getRating(item.id, side) === undefined));
}

const rolesOf = (item) => item.roles || t("roles");

// Example image, hidden until asked for. The <img> is only created on the
// first press, so nothing is requested from Wikimedia before that.
function imageToggle(item) {
  const box = h("div", { class: "item-image", id: `img-${item.id}`, hidden: true });
  return h("div", { class: "item-media" },
    h("button", {
      type: "button",
      class: "link image-toggle",
      "data-action": "toggle-image",
      "data-id": item.id,
      "aria-expanded": "false",
      "aria-controls": box.id,
    }, t("test.showImage")),
    box,
  );
}

function toggleImage(button) {
  const item = state.itemsById.get(button.dataset.id);
  const box = document.getElementById(button.getAttribute("aria-controls"));
  if (!item?.image || !box) return;
  const open = box.hidden;
  if (open && !box.firstChild) {
    const { src, page } = commonsImage(item.image);
    box.append(
      h("img", { src, alt: t("test.imageAlt", item.label), decoding: "async", referrerpolicy: "no-referrer" }),
      h("a", { href: page, target: "_blank", rel: "noopener noreferrer", class: "image-credit" }, t("test.imageCredit")),
    );
  }
  box.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  button.textContent = open ? t("test.hideImage") : t("test.showImage");
}

function scaleRow(item, side) {
  const scale = t("scale");
  const sideLabel = side ? rolesOf(item)[side] : "";
  const name = sideLabel ? `${item.label}: ${sideLabel}` : item.label;
  const group = h("div", { class: "scale", role: "group", "aria-label": name });
  for (let n = 1; n <= SCALE_MAX; n++) {
    group.append(h("button", {
      type: "button",
      class: "opt",
      "data-value": n,
      "aria-label": `${n}: ${scale[n]}`,
      title: scale[n],
    }, String(n)));
  }
  const row = h("div", { class: "scale-row", "data-id": item.id, "data-side": side },
    sideLabel ? h("span", { class: "side" }, sideLabel) : "",
    group,
    h("div", { class: "row-foot" },
      h("span", { class: "caption", "aria-hidden": "true" }),
      h("span", { class: "row-buttons" },
        h("button", { type: "button", class: "na", "aria-label": t("test.notApplicableLabel", name) }),
        h("button", { type: "button", class: "skip", "aria-label": t("test.skipLabel", name) }),
      ),
    ),
  );
  paintRow(row, getRating(item.id, side));
  return row;
}

function paintRow(row, value) {
  row.dataset.state = value === undefined ? "blank" : value === SKIPPED ? "skipped" : value === NOT_APPLICABLE ? "na" : "rated";
  for (const opt of row.querySelectorAll(".opt")) {
    opt.setAttribute("aria-pressed", String(Number(opt.dataset.value) === value));
  }
  const skip = row.querySelector(".skip");
  skip.setAttribute("aria-pressed", String(value === SKIPPED));
  skip.textContent = value === SKIPPED ? t("test.skipped") : t("test.skip");
  const na = row.querySelector(".na");
  na.setAttribute("aria-pressed", String(value === NOT_APPLICABLE));
  na.textContent = t("test.notApplicable");
  row.querySelector(".caption").textContent =
    value === undefined ? t("test.noAnswer")
      : value === SKIPPED ? t("test.notShared")
        : value === NOT_APPLICABLE ? t("test.notApplicableCaption")
          : t("scale")[value];
}

function onRate(event) {
  const button = event.target.closest("button.opt, button.skip, button.na");
  if (!button) return;
  const row = button.closest(".scale-row");
  const { id, side } = row.dataset;
  const value = button.classList.contains("skip") ? SKIPPED
    : button.classList.contains("na") ? NOT_APPLICABLE
      : Number(button.dataset.value);
  const next = getRating(id, side) === value ? undefined : value;
  setRating(id, side, next);
  paintRow(row, next);
  markBlank(row.closest(".item"), state.itemsById.get(id));
  updateProgress();
  saveProgress();
}

function updateProgress() {
  const { total, answered, skipped } = totals();
  const bar = $("progress");
  bar.setAttribute("aria-valuemax", String(total));
  bar.setAttribute("aria-valuenow", String(answered));
  $("progress-bar").style.width = `${total ? (answered / total) * 100 : 0}%`;
  $("progress-text").textContent = t("test.progress", answered, total, skipped);

  const stats = categoryStats();
  const complete = stats.filter((s) => s.blank === 0).length;
  $("overview-summary").textContent = t("test.overviewSummary", complete, stats.length);
  $("overview-list").replaceChildren(...stats.map(overviewItem));
  $("skip-category-wrap").hidden = stats[state.step].blank === 0;
}

function overviewItem(s) {
  const fill = h("span");
  fill.style.width = `${(s.answered / s.total) * 100}%`; // CSSOM, allowed by the CSP
  return h("li", {}, h("button", {
    type: "button",
    class: "ov-item",
    "data-action": "goto-step",
    "data-step": s.index,
    "data-complete": s.blank === 0,
    "aria-current": s.index === state.step ? "step" : null,
  },
    h("span", { class: "ov-name" }, s.name),
    h("span", { class: "ov-count" }, s.blank === 0 ? t("test.complete") : `${s.answered}/${s.total}`),
    h("span", { class: "ov-bar", "aria-hidden": "true" }, fill),
  ));
}

function changeStep(delta) {
  const next = state.step + delta;
  if (next < 0) return go(state.live ? "ao-vivo" : "");
  if (next >= state.categories.length) {
    return totals().blank > 0 ? openBlankDialog() : go(finishDestination());
  }
  state.step = next;
  saveProgress();
  renderTest();
  show("test");
}

// ---------- submit (share code) ----------

function answeredSummary() {
  const { total, skipped } = totals();
  return skipped ? t("submit.summarySkipped", total - skipped, total, skipped) : t("submit.summaryAll", total);
}

function renderSubmit() {
  $("submit-summary").textContent = answeredSummary();
  updateShareCount("submit-form", "min-share-count", "submit-preview");
  showError("submit-error", null);
}

function updateShareCount(formRef, outputRef, previewRef) {
  const minShare = Number($(formRef).elements.minShare.value);
  const rated = countRated();
  $(outputRef).textContent = rated === 0 ? "" : t("share.count", countRated(minShare), rated);
  renderSharePreview(previewRef, minShare);
}

// Lists exactly what would be sent at this minimum, grouped like the test,
// with the person's own ratings (they never leave this screen as numbers
// the other person can see).
function renderSharePreview(ref, minShare) {
  const shared = sharedRatings(minShare);
  const groups = state.categories
    .map((category) => ({
      name: category.name,
      items: category.items.filter((item) => Object.hasOwn(shared, item.id)),
    }))
    .filter((group) => group.items.length);
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  $(`${ref}-title`).textContent = t("share.previewTitle", count);
  if (!count) {
    $(ref).replaceChildren(h("p", { class: "muted small" }, t("share.previewEmpty")));
    return;
  }
  const scale = t("scale");
  const text = (v) => (v === NOT_APPLICABLE ? t("test.notApplicable") : String(v));
  const parts = (item) => {
    const value = shared[item.id];
    if (!item.hasRoles) return [value === NOT_APPLICABLE ? text(value) : `${value} · ${scale[value]}`];
    return SIDES.map((side, i) => (value[i] ? `${rolesOf(item)[side]}: ${text(value[i])}` : null)).filter(Boolean);
  };
  $(ref).replaceChildren(...groups.map((group) => h("section", { class: "preview-group" },
    h("h3", {}, group.name),
    h("ul", {}, ...group.items.map((item) => h("li", {},
      h("span", { class: "preview-label" }, item.label),
      h("span", { class: "muted small" }, parts(item).join(" · ")),
    ))),
  )));
}

function onSubmitFormChange(event) {
  const form = event.currentTarget;
  if (event.target.name === "minShare") updateShareCount("submit-form", "min-share-count", "submit-preview");
  if (event.target.name === "unlimited") form.elements.maxUses.disabled = event.target.checked;
}

async function onSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const minShare = Number(form.elements.minShare.value);
  const expiryDays = Number(form.elements.expiryDays.value);
  const unlimited = form.elements.unlimited.checked;
  const maxUses = unlimited ? null : Number(form.elements.maxUses.value);

  if (!Number.isInteger(expiryDays) || expiryDays < 1 || expiryDays > 30) {
    return showError("submit-error", t("submit.badExpiry"));
  }
  if (!unlimited && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000)) {
    return showError("submit-error", t("submit.badUses"));
  }
  const ratings = sharedRatings(minShare);
  if (Object.keys(ratings).length === 0) return showError("submit-error", t("errors.nothing_shared"));

  showError("submit-error", null);
  setBusy(form, true);
  try {
    state.lastCode = await api("/api/codes", { ratings, minShare, expiryDays, maxUses });
    if (!form.elements.keepLocal.checked && !state.live) clearProgress();
    go("codigo");
  } catch (err) {
    showError("submit-error", err.message);
  } finally {
    setBusy(form, false);
  }
}

// ---------- code ----------

function renderCode() {
  const { code, deleteKey, expiresAt, maxUses } = state.lastCode;
  $("code-value").textContent = formatCode(code);
  $("delete-key-value").textContent = formatKey(deleteKey);
  const until = new Date(expiresAt * 1000).toLocaleString(state.lang, { dateStyle: "short", timeStyle: "short" });
  $("code-meta").textContent = t("code.meta", until, t("code.uses", maxUses));
  $("share-link").hidden = typeof navigator.share !== "function";
}

// Codes travel in the URL fragment, which browsers never send to the server.
const shareUrl = () => `${location.origin}/#/comparar/${formatCode(state.lastCode.code)}`;
const liveUrl = () => `${location.origin}/#/ao-vivo/${formatCode(state.live.code)}`;

// ---------- compare ----------

function renderCompare() {
  const form = $("compare-form");
  form.elements.myCode.value = state.codes.mine;
  form.elements.partnerCode.value = state.codes.partner;
  form.elements.threshold.value = String(state.threshold);
  $("link-hint").hidden = !(state.partnerFromLink && !normalizeCode(state.codes.mine));
  showError("compare-error", null);
}

async function onCompare(event) {
  event.preventDefault();
  const form = event.currentTarget;
  state.codes = { mine: form.elements.myCode.value, partner: form.elements.partnerCode.value };
  state.threshold = Number(form.elements.threshold.value);
  const mine = normalizeCode(state.codes.mine);
  const partner = normalizeCode(state.codes.partner);

  if (!mine || !partner) return showError("compare-error", t("compare.badFormat"));
  if (mine === partner) return showError("compare-error", t("errors.same_code"));

  showError("compare-error", null);
  setBusy(form, true);
  try {
    const result = await api("/api/compare", { myCode: mine, partnerCode: partner, threshold: state.threshold });
    state.results = { source: "code", ...result };
    go("resultado");
  } catch (err) {
    showError("compare-error", err.message);
  } finally {
    setBusy(form, false);
  }
}

// ---------- results ----------

function directionText(direction, roles) {
  const [you, partner] = direction === "give" ? [roles.give, roles.receive] : [roles.receive, roles.give];
  return t("results.direction", you, partner);
}

// Groups result entries ({ id, directions?, by? }) by category, in list order.
// An id can appear twice in "doesn't apply" (once per person).
// Ids missing from this browser's list (an older or newer version) are skipped.
function groupResults(entries = []) {
  const byId = new Map();
  for (const entry of entries) byId.set(entry.id, [...(byId.get(entry.id) || []), entry]);
  return state.categories
    .map((category) => ({
      name: category.name,
      items: category.items.filter((item) => byId.has(item.id)).flatMap((item) =>
        byId.get(item.id).map((entry) => ({ item, directions: entry.directions || [], by: entry.by }))),
    }))
    .filter((group) => group.items.length);
}

const naText = (by) => (by === "me" ? t("results.naMe") : t("results.naPartner"));

function resultGroups(groups) {
  return groups.map((group) => h("section", { class: "result-group" },
    h("h2", {}, group.name),
    h("ul", {}, ...group.items.map(({ item, directions, by }) => h("li", {},
      h("span", { class: "result-label" }, item.label),
      item.description ? h("span", { class: "result-desc" }, item.description) : "",
      ...directions.map((dir) => h("span", { class: "badge" }, directionText(dir, rolesOf(item)))),
      by ? h("span", { class: "badge na-badge" }, naText(by)) : "",
    ))),
  ));
}

function renderResults() {
  const { threshold, source } = state.results;
  const matches = groupResults(state.results.matches);
  const maybe = groupResults(state.results.maybe || []);
  const total = matches.reduce((n, g) => n + g.items.length, 0);
  const isLive = source === "live";

  $("results-title").textContent = t("results.title", total);
  $("results-meta").textContent = t("results.meta", threshold, t("scale")[threshold]);
  $("results-level-wrap").hidden = !isLive;
  $("all-high-warning").hidden = !state.results.partnerRatedAllHigh;
  $("results-level").value = String(threshold);
  $("results-list").replaceChildren(...(total === 0 ? [h("p", { class: "empty" }, t("results.empty"))] : resultGroups(matches)));
  $("maybe-wrap").hidden = maybe.length === 0;
  $("maybe-list").replaceChildren(...resultGroups(maybe));
  const notApplicable = groupResults(state.results.notApplicable);
  $("na-wrap").hidden = notApplicable.length === 0;
  $("na-list").replaceChildren(...resultGroups(notApplicable));

  $("copy-results").hidden = total === 0 && maybe.length === 0;
  $("compare-again").hidden = isLive;
  $("back-to-live").hidden = !(isLive && state.live);
  $("make-code").hidden = !isLive;
}

function resultsText() {
  const { threshold } = state.results;
  const matches = groupResults(state.results.matches);
  const maybe = groupResults(state.results.maybe || []);
  const total = matches.reduce((n, g) => n + g.items.length, 0);
  const lines = [t("results.textHeader", total, threshold)];
  const addGroups = (groups) => {
    for (const group of groups) {
      lines.push("", group.name);
      for (const { item, directions, by } of group.items) {
        const notes = directions.map((dir) => directionText(dir, rolesOf(item)));
        if (by) notes.push(naText(by));
        lines.push(`• ${item.label}${notes.length ? ` (${notes.join("; ")})` : ""}`);
      }
    }
  };
  addGroups(matches);
  if (maybe.length) {
    lines.push("", `— ${t("results.textMaybe")} —`);
    addGroups(maybe);
  }
  const notApplicable = groupResults(state.results.notApplicable);
  if (notApplicable.length) {
    lines.push("", `— ${t("results.naTitle")} —`);
    addGroups(notApplicable);
  }
  return lines.join("\n");
}

// ---------- live session ----------

function restoreLive() {
  if (state.live) return;
  let saved = null;
  try { saved = JSON.parse(storage.get("localStorage", LIVE_KEY)); } catch { /* ignore */ }
  if (saved && normalizeCode(saved.code) && typeof saved.token === "string") startLive(saved.code, saved.token);
}

function startLive(code, token) {
  stopLive();
  storage.set("localStorage", LIVE_KEY, JSON.stringify({ code, token }));
  const live = { code, token, info: null, status: "connecting", pendingFinish: false, wantResults: false };
  state.live = live;
  state.liveNotice = null;
  live.client = new LiveClient(code, token, {
    state: (info) => onLiveState(live, info),
    results: (msg) => onLiveResults(live, msg),
    error: (code) => onLiveError(live, code),
    ended: () => endLiveLocally(live, t("live.ended")),
    status: (status) => {
      live.status = status;
      renderLiveParts();
    },
  });
  syncLiveProgress();
}

function stopLive() {
  state.live?.client.stop();
  state.live = null;
}

// Forgets the session on this device (the server side is gone or unusable).
function endLiveLocally(live, notice) {
  if (state.live !== live) return;
  stopLive();
  storage.remove("localStorage", LIVE_KEY);
  state.liveNotice = notice;
  if (["ao-vivo", "terminar"].includes(currentPath())) go("ao-vivo", true);
  else renderLiveParts();
}

function joinLive(code, { confirmSwitch = false } = {}) {
  if (state.live?.code === code) return;
  if (state.live && confirmSwitch && !window.confirm(t("live.switchConfirm"))) return;
  let saved = null;
  try { saved = JSON.parse(storage.get("localStorage", LIVE_KEY)); } catch { /* ignore */ }
  startLive(code, saved?.code === code ? saved.token : generateToken());
}

function onLiveState(live, info) {
  if (state.live !== live) return;
  const wasBothDone = live.info?.me.done && live.info?.partner?.done;
  live.info = info;
  if (live.pendingFinish && info.me.done) {
    live.pendingFinish = false;
    go("ao-vivo");
  }
  const bothDone = info.me.done && info.partner?.done;
  // Both just finished while this person was waiting on the session screen.
  if (bothDone && !wasBothDone && currentPath() === "ao-vivo") requestLiveResults();
  renderLiveParts();
}

function onLiveResults(live, msg) {
  if (state.live !== live) return;
  state.results = { source: "live", ...msg };
  state.threshold = msg.threshold;
  if (live.wantResults) {
    live.wantResults = false;
    go("resultado");
  } else if (visible("results")) {
    renderResults();
  }
}

function onLiveError(live, code) {
  if (state.live !== live) return;
  const message = t(`errors.${code}`);
  if (code === "invalid_session" || code === "session_full") return endLiveLocally(live, message);
  if (live.pendingFinish) {
    live.pendingFinish = false;
    showError("finish-error", message);
    setBusy($("finish-form"), false);
    return;
  }
  live.wantResults = false;
  showError("live-error", message);
}

function requestLiveResults(threshold = state.threshold) {
  const live = state.live;
  if (!live) return;
  live.wantResults = currentPath() !== "resultado";
  if (!live.client.send({ type: "results", threshold })) {
    live.wantResults = false;
    showError("live-error", t("finish.notConnected"));
  }
}

function syncLiveProgress() {
  if (!state.live || !state.list) return;
  const { answered, total } = totals();
  state.live.client.progress(answered, total);
}

function renderLiveParts() {
  if (visible("live")) renderLive();
  if (visible("test")) renderLiveBanner();
  if (visible("home")) renderHome();
  if (visible("results") && state.results) renderResults();
}

function progressText(person) {
  if (person.done) return t("live.done");
  if (!person.answered) return t("live.notStarted");
  return t("live.progress", person.answered, person.total);
}

function setBar(ref, person) {
  const pct = person?.done ? 100 : person?.total ? (person.answered / person.total) * 100 : 0;
  $(ref).style.width = `${pct}%`;
}

function renderLive() {
  const live = state.live;
  $("live-start").hidden = Boolean(live);
  $("live-active").hidden = !live;
  if (!live) {
    $("live-notice").textContent = state.liveNotice || "";
    $("live-notice").hidden = !state.liveNotice;
    return;
  }
  showError("live-start-error", null);

  $("live-code").textContent = formatCode(live.code);
  $("share-live").hidden = typeof navigator.share !== "function";

  const local = totals();
  const me = live.info?.me ?? { answered: local.answered, total: local.total, done: false };
  const partner = live.info?.partner ?? null;
  setBar("live-me-bar", me);
  $("live-me-text").textContent = progressText(me);
  setBar("live-partner-bar", partner);
  $("live-partner-text").textContent = partner ? progressText(partner) : t("live.waitingPartner");
  const dot = $("live-partner-dot");
  dot.hidden = !partner;
  dot.dataset.online = String(Boolean(partner?.connected));
  dot.textContent = partner?.connected ? t("live.online") : t("live.offline");

  const connection = live.status === "open" ? null : live.status === "connecting" ? t("live.connecting") : t("live.reconnecting");
  $("live-connection").textContent = connection || "";
  $("live-connection").hidden = !connection || live.status === "closed";

  const bothDone = me.done && partner?.done;
  const primary = $("live-primary");
  primary.disabled = me.done && !bothDone;
  primary.textContent = bothDone ? t("live.seeResults")
    : me.done ? t("live.waiting")
      : local.answered ? t("live.continue") : t("live.answer");
  $("live-unfinish").hidden = !(me.done && !bothDone);
}

function renderLiveBanner() {
  const banner = $("live-banner");
  const live = state.live;
  banner.hidden = !live;
  if (!live) return;
  const partner = live.info?.partner;
  banner.textContent = partner ? t("live.banner", progressText(partner)) : t("live.bannerWaiting");
}

function renderFinish() {
  $("finish-summary").textContent = answeredSummary();
  updateShareCount("finish-form", "finish-share-count", "finish-preview");
  showError("finish-error", null);
}

function onFinish(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const minShare = Number(form.elements.minShare.value);
  const ratings = sharedRatings(minShare);
  if (Object.keys(ratings).length === 0) return showError("finish-error", t("errors.nothing_shared"));
  const live = state.live;
  if (!live?.client.send({ type: "finish", ratings, minShare })) return showError("finish-error", t("finish.notConnected"));
  showError("finish-error", null);
  live.pendingFinish = true;
  setBusy(form, true);
  setTimeout(() => setBusy(form, false), 3000);
}

async function onJoin(event) {
  event.preventDefault();
  const code = normalizeCode(event.currentTarget.elements.code.value);
  if (!code) return showError("live-start-error", t("compare.badFormat"));
  event.currentTarget.reset();
  joinLive(code);
  renderLive();
}

// ---------- delete ----------

function renderDelete() {
  showError("delete-error", null);
  $("delete-done").hidden = true;
}

async function onDelete(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const code = normalizeCode(form.elements.code.value);
  const deleteKey = normalizeDeleteKey(form.elements.deleteKey.value);
  $("delete-done").hidden = true;

  if (!code || !deleteKey) return showError("delete-error", t("delete.badFormat"));
  if (!window.confirm(t("delete.confirm"))) return;

  showError("delete-error", null);
  setBusy(form, true);
  try {
    await api("/api/delete", { code, deleteKey });
    form.reset();
    $("delete-done").hidden = false;
    if (state.lastCode?.code === code) state.lastCode = null;
    if (normalizeCode(state.codes.mine) === code) state.codes.mine = "";
  } catch (err) {
    showError("delete-error", err.message);
  } finally {
    setBusy(form, false);
  }
}

// ---------- helpers ----------

function safeDecode(text) {
  try { return decodeURIComponent(text); } catch { return ""; }
}

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new Error(t("errors.offline"));
  }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok) throw new Error(data?.error ? t(`errors.${data.error}`) : t("errors.generic"));
  return data;
}

function showError(ref, message) {
  const node = $(ref);
  node.textContent = message || "";
  node.hidden = !message;
}

function setBusy(form, busy) {
  form.setAttribute("aria-busy", String(busy));
  form.querySelector('[type="submit"]').disabled = busy;
}

async function copyText(text, button) {
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch { /* clipboard unavailable */ }
  const label = button.textContent;
  button.textContent = copied ? t("common.copied") : t("common.copyFailed");
  setTimeout(() => { button.textContent = label; }, 2000);
}

async function share(text, url) {
  try {
    await navigator.share({ title: document.title, text, url });
  } catch { /* cancelled or unsupported */ }
}

// ---------- events ----------

const actions = {
  "toggle-image": toggleImage,
  "confirm-age"() {
    state.ageOk = true;
    storage.set("sessionStorage", AGE_KEY, "1");
    route();
  },
  "deny-age"() {
    $("gate-denied").hidden = false;
    $("gate-actions").hidden = true;
  },
  "clear-local"() {
    if (!window.confirm(t("home.clearConfirm"))) return;
    clearProgress();
    renderHome();
  },
  "prev-step"() { changeStep(-1); },
  "next-step"() { changeStep(1); },
  "goto-step"(button) {
    state.step = Number(button.dataset.step);
    $("overview").open = false;
    saveProgress();
    renderTest();
    show("test");
  },
  "skip-category"() {
    fillCategory(state.categories[state.step].items, SKIPPED, true);
    renderTest();
  },
  "reject-category"() {
    const category = state.categories[state.step];
    if (statsFor(category.items).answered > 0 && !window.confirm(t("test.rejectConfirm", category.name))) return;
    fillCategory(category.items, REJECTED, false);
    renderTest();
  },
  "review-blanks"() { reviewStep(firstBlankStep()); },
  "review-step"(button) { reviewStep(Number(button.dataset.step)); },
  "skip-blanks"() {
    $("blank-dialog").close();
    fillCategory(state.list.items, SKIPPED, true);
    go(finishDestination());
  },
  "copy-code"(button) { copyText(formatCode(state.lastCode.code), button); },
  "copy-key"(button) { copyText(formatKey(state.lastCode.deleteKey), button); },
  "copy-link"(button) { copyText(shareUrl(), button); },
  "share-link"() { share(t("code.shareText", formatCode(state.lastCode.code)), shareUrl()); },
  "compare-now"() {
    state.codes.mine = formatCode(state.lastCode.code);
    go("comparar");
  },
  "copy-results"(button) { copyText(resultsText(), button); },
  "compare-again"() { go("comparar"); },

  async "create-live"(button) {
    showError("live-start-error", null);
    button.disabled = true;
    try {
      const { code } = await api("/api/live", {});
      startLive(code, generateToken());
      renderLive();
    } catch (err) {
      showError("live-start-error", err.message);
    } finally {
      button.disabled = false;
    }
  },
  "copy-live-code"(button) { copyText(formatCode(state.live.code), button); },
  "copy-live-link"(button) { copyText(liveUrl(), button); },
  "share-live"() { share(t("live.shareText", formatCode(state.live.code)), liveUrl()); },
  "live-primary"() {
    const info = state.live?.info;
    showError("live-error", null);
    if (info?.me.done && info.partner?.done) return requestLiveResults();
    if (!state.list) return;
    state.step = Math.min(firstBlankStep(), state.categories.length - 1);
    go("teste");
  },
  "live-unfinish"() {
    if (!state.live?.client.send({ type: "unfinish" })) return showError("live-error", t("finish.notConnected"));
    go("teste");
  },
  "end-live"() {
    if (!state.live || !window.confirm(t("live.endConfirm"))) return;
    const live = state.live;
    // If the message can't be sent, the session still expires on its own.
    live.client.send({ type: "end" });
    endLiveLocally(live, t("live.ended"));
  },
};

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (button && actions[button.dataset.action]) actions[button.dataset.action](button);
});
$("test-items").addEventListener("click", onRate);
$("submit-form").addEventListener("change", onSubmitFormChange);
$("submit-form").addEventListener("submit", onSubmit);
$("finish-form").addEventListener("change", () => updateShareCount("finish-form", "finish-share-count", "finish-preview"));
$("finish-form").addEventListener("submit", onFinish);
$("join-form").addEventListener("submit", onJoin);
$("compare-form").addEventListener("submit", onCompare);
$("delete-form").addEventListener("submit", onDelete);
$("safety-dialog").addEventListener("close", onSafetyClose);
$("results-level").addEventListener("change", (event) => {
  state.threshold = Number(event.target.value);
  requestLiveResults(state.threshold);
});
$("language").addEventListener("change", async (event) => {
  await setLanguage(event.target.value);
  rerender();
});
window.addEventListener("hashchange", route);

// ---------- start ----------

await setLanguage(storage.get("localStorage", LANG_KEY) || DEFAULT_LANGUAGE);
document.documentElement.classList.remove("js-pending");
restoreLive();
route();
await loadList();
syncLiveProgress();
route();
