"use strict";

(() => {
  const SCALE = [
    "",
    "Nunca faria",
    "Não me atrai, mas poderia tentar",
    "Curiosidade, talvez eu goste",
    "Gosto",
    "Gosto muito",
    "Preciso disso",
  ];
  const DEFAULT_ROLES = { give: "Fazer", receive: "Receber" };
  const SKIPPED = 0;
  const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  const PROGRESS_KEY = "sintonia:progresso";
  const AGE_KEY = "sintonia:18";
  const SAFETY_KEY = "sintonia:seguranca";
  const PARTNER_KEY = "sintonia:parceiro";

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
    ageOk: storage.get("sessionStorage", AGE_KEY) === "1",
    safetyOk: storage.get("sessionStorage", SAFETY_KEY) === "1",
    list: null,
    listError: null,
    itemsById: new Map(),
    categories: [],
    // id -> 0..6, or { give, receive } for role items. 0 = skipped; a missing value = blank.
    ratings: {},
    step: 0,
    reviewBlanks: false,
    lastCode: null,
    codes: { mine: "", partner: savedPartner },
    partnerFromLink: Boolean(savedPartner),
    threshold: 3,
    results: null,
  };

  const $ = (ref) => document.querySelector(`[data-ref="${ref}"]`);
  const views = [...document.querySelectorAll("[data-view]")];
  const isAnswer = (v) => Number.isInteger(v) && v >= 0 && v <= 6;
  const sidesOf = (item) => (item.hasRoles ? ["give", "receive"] : [""]);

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

  function route() {
    if (!state.ageOk) return show("gate");
    let path = location.hash.replace(/^#\/?/, "");

    // Share links look like #/comparar/XXXX-XXXX. The code is kept in this tab
    // only and removed from the address bar and the browser history.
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

    if ((path === "teste" || path === "enviar") && !state.list) {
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
        if (!state.safetyOk) return go("teste", true);
        if (totals().blank > 0) {
          state.step = firstBlankStep();
          go("teste", true);
          return openBlankDialog();
        }
        renderSubmit();
        return show("submit");
      case "codigo":
        if (!state.lastCode) return go("", true);
        renderCode();
        return show("code");
      case "comparar":
        renderCompare();
        return show("compare");
      case "resultado":
        if (!state.results) return go("comparar", true);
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

  // ---------- list & local progress ----------

  async function loadList() {
    try {
      const res = await fetch("/data/kinks.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(String(res.status));
      const list = await res.json();
      const byCategory = new Map();
      for (const item of list.items) {
        if (!byCategory.has(item.category)) byCategory.set(item.category, []);
        byCategory.get(item.category).push(item);
      }
      state.list = list;
      state.itemsById = new Map(list.items.map((item) => [item.id, item]));
      state.categories = [...byCategory].map(([name, items]) => ({ name, items }));
      restoreProgress();
    } catch {
      state.listError = "Não foi possível carregar a lista. Verifique a conexão e recarregue a página.";
    }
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
        for (const side of ["give", "receive"]) if (isAnswer(value[side])) kept[side] = value[side];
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
      version: state.list.version,
      step: state.step,
      ratings: state.ratings,
    }));
  }

  function clearProgress() {
    state.ratings = {};
    state.step = 0;
    state.reviewBlanks = false;
    storage.remove("localStorage", PROGRESS_KEY);
  }

  function getRating(id, side) {
    const value = state.ratings[id];
    return side ? value?.[side] : value;
  }

  // value: 1..6, SKIPPED, or undefined to clear.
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

  function skipBlanks(items) {
    for (const item of items) {
      for (const side of sidesOf(item)) {
        if (getRating(item.id, side) === undefined) setRating(item.id, side, SKIPPED);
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
  function sharedRatings(minShare) {
    const out = {};
    for (const [id, value] of Object.entries(state.ratings)) {
      if (typeof value === "number") {
        if (value >= minShare) out[id] = value;
        continue;
      }
      const kept = {};
      if (value.give >= minShare) kept.give = value.give;
      if (value.receive >= minShare) kept.receive = value.receive;
      if (Object.keys(kept).length) out[id] = kept;
    }
    return out;
  }

  // ---------- home ----------

  function renderHome() {
    const { total, answered } = totals();
    $("home-start").textContent = answered ? "Continuar" : "Começar";
    $("home-progress").textContent = answered
      ? `Você já respondeu ${answered} de ${total}.`
      : "Leva uns 10 minutos.";
    $("home-clear").hidden = !answered;
    showError("home-error", state.listError);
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
    } else if (/^#\/(teste|enviar)/.test(location.hash)) {
      go("", true);
    }
  }

  function openBlankDialog() {
    const withBlanks = categoryStats().filter((s) => s.blank > 0);
    const blank = withBlanks.reduce((n, s) => n + s.blank, 0);
    $("blank-title").textContent = blank === 1
      ? "Ficou 1 resposta em branco"
      : `Ficaram ${blank} respostas em branco`;
    $("blank-list").replaceChildren(...withBlanks.map((s) => h("li", {},
      h("button", { type: "button", class: "link", "data-action": "review-step", "data-step": s.index }, s.name),
      h("span", { class: "muted" }, ` · ${s.blank} em branco`),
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

  // ---------- test ----------

  function renderTest() {
    const last = state.categories.length - 1;
    const category = state.categories[state.step];
    $("test-step").textContent = `Parte ${state.step + 1} de ${state.categories.length}`;
    $("test-category").textContent = category.name;
    const items = $("test-items");
    items.classList.toggle("review", state.reviewBlanks);
    items.replaceChildren(...category.items.map(itemCard));
    $("next-step").textContent = state.step === last ? "Concluir" : "Próxima";
    $("prev-step").textContent = state.step === 0 ? "Início" : "Voltar";
    updateProgress();
  }

  function itemCard(item) {
    const li = h("li", { class: "item" }, termLabel(item, "p", "item-label", "t"));
    for (const side of sidesOf(item)) li.append(scaleRow(item, side));
    markBlank(li, item);
    return li;
  }

  function markBlank(li, item) {
    li.classList.toggle("is-blank", sidesOf(item).some((side) => getRating(item.id, side) === undefined));
  }

  // Label with an optional explanation: shown on hover (mouse), focus
  // (keyboard) or tap (touch).
  function termLabel(item, tag, className, idPrefix) {
    if (!item.description) return h(tag, { class: className }, item.label);
    const tipId = `${idPrefix}-${item.id}`;
    return h(tag, { class: `${className} has-tip` },
      h("button", { type: "button", class: "term", "aria-expanded": "false", "aria-describedby": tipId },
        item.label, " ", h("span", { class: "tip-icon", "aria-hidden": "true" }, "?")),
      h("span", { class: "tip", role: "tooltip", id: tipId }, item.description),
    );
  }

  function scaleRow(item, side) {
    const sideLabel = side ? (item.roles || DEFAULT_ROLES)[side] : "";
    const name = sideLabel ? `${item.label}: ${sideLabel}` : item.label;
    const group = h("div", { class: "scale", role: "group", "aria-label": name });
    for (let n = 1; n <= 6; n++) {
      group.append(h("button", {
        type: "button",
        class: "opt",
        "data-value": n,
        "aria-label": `${n}: ${SCALE[n]}`,
        title: SCALE[n],
      }, String(n)));
    }
    const row = h("div", { class: "scale-row", "data-id": item.id, "data-side": side },
      sideLabel ? h("span", { class: "side" }, sideLabel) : "",
      group,
      h("div", { class: "row-foot" },
        h("span", { class: "caption", "aria-hidden": "true" }),
        h("button", { type: "button", class: "skip", "aria-label": `Pular: ${name}` }),
      ),
    );
    paintRow(row, getRating(item.id, side));
    return row;
  }

  function paintRow(row, value) {
    row.dataset.state = value === undefined ? "blank" : value === SKIPPED ? "skipped" : "rated";
    for (const opt of row.querySelectorAll(".opt")) {
      opt.setAttribute("aria-pressed", String(Number(opt.dataset.value) === value));
    }
    const skip = row.querySelector(".skip");
    skip.setAttribute("aria-pressed", String(value === SKIPPED));
    skip.textContent = value === SKIPPED ? "Pulado" : "Pular";
    row.querySelector(".caption").textContent =
      value === undefined ? "Sem resposta" : value === SKIPPED ? "Não será compartilhado" : SCALE[value];
  }

  function onRate(event) {
    const button = event.target.closest("button.opt, button.skip");
    if (!button) return;
    const row = button.closest(".scale-row");
    const { id, side } = row.dataset;
    const value = button.classList.contains("skip") ? SKIPPED : Number(button.dataset.value);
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
    $("progress-text").textContent = `${answered} de ${total} respondidas${skipped ? ` · ${skipped} puladas` : ""}`;

    const stats = categoryStats();
    const complete = stats.filter((s) => s.blank === 0).length;
    $("overview-summary").textContent = `· ${complete} de ${stats.length} completas`;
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
      h("span", { class: "ov-count" }, s.blank === 0 ? "Completa" : `${s.answered}/${s.total}`),
      h("span", { class: "ov-bar", "aria-hidden": "true" }, fill),
    ));
  }

  function changeStep(delta) {
    const next = state.step + delta;
    if (next < 0) return go("");
    if (next >= state.categories.length) {
      return totals().blank > 0 ? openBlankDialog() : go("enviar");
    }
    state.step = next;
    saveProgress();
    renderTest();
    show("test");
  }

  // ---------- submit ----------

  function renderSubmit() {
    const { total, skipped } = totals();
    $("submit-summary").textContent = skipped
      ? `Você avaliou ${total - skipped} de ${total} e pulou ${skipped}. O que foi pulado não será compartilhado.`
      : `Você avaliou todos os ${total}.`;
    updateShareCount();
    showError("submit-error", null);
  }

  function updateShareCount() {
    const form = $("submit-form");
    const minShare = Number(form.elements.minShare.value);
    const rated = countRated();
    $("min-share-count").textContent = rated === 0
      ? ""
      : `Com esse mínimo, ${countRated(minShare)} de ${rated} respostas avaliadas podem aparecer numa comparação. As outras, e as puladas, nem saem do seu aparelho.`;
  }

  function onSubmitFormChange(event) {
    const form = event.currentTarget;
    if (event.target.name === "minShare") updateShareCount();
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
      return showError("submit-error", "A validade deve ser de 1 a 30 dias.");
    }
    if (!unlimited && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000)) {
      return showError("submit-error", "O número de comparações deve ser de 1 a 1000.");
    }
    const ratings = sharedRatings(minShare);
    if (Object.keys(ratings).length === 0) {
      return showError("submit-error", "Nenhuma resposta atinge o mínimo escolhido. Responda mais itens ou escolha um mínimo menor.");
    }

    showError("submit-error", null);
    setBusy(form, true);
    try {
      state.lastCode = await api("/api/codes", { ratings, minShare, expiryDays, maxUses });
      if (!form.elements.keepLocal.checked) clearProgress();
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
    const until = new Date(expiresAt * 1000).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
    const uses = maxUses === null ? "comparações ilimitadas" : maxUses === 1 ? "1 comparação" : `${maxUses} comparações`;
    $("code-meta").textContent = `Válido até ${until} · ${uses}.`;
    $("share-link").hidden = typeof navigator.share !== "function";
  }

  // The code travels in the URL fragment, which browsers never send to the server.
  function shareUrl() {
    return `${location.origin}/#/comparar/${formatCode(state.lastCode.code)}`;
  }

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

    if (!mine || !partner) {
      return showError("compare-error", "Cada código tem 8 caracteres: letras e números, sem 0, O, 1, I ou L.");
    }
    if (mine === partner) {
      return showError("compare-error", "Os dois códigos são iguais. Use o seu código e o do(a) parceiro(a).");
    }

    showError("compare-error", null);
    setBusy(form, true);
    try {
      state.results = await api("/api/compare", { myCode: mine, partnerCode: partner, threshold: state.threshold });
      go("resultado");
    } catch (err) {
      showError("compare-error", err.message);
    } finally {
      setBusy(form, false);
    }
  }

  // ---------- results ----------

  function directionText(direction, roles = DEFAULT_ROLES) {
    const [you, partner] = direction === "give" ? [roles.give, roles.receive] : [roles.receive, roles.give];
    return `Você: ${you} · Parceiro(a): ${partner}`;
  }

  function renderResults() {
    const { total, threshold, categories } = state.results;
    $("results-title").textContent = total === 0
      ? "Nenhuma combinação"
      : total === 1 ? "1 combinação" : `${total} combinações`;
    $("results-meta").textContent =
      `Itens que os dois avaliaram ${threshold} (${SCALE[threshold]}) ou mais, respeitando o mínimo de compartilhamento de cada um.`;

    const list = $("results-list");
    if (total === 0) {
      list.replaceChildren(h("p", { class: "empty" },
        "Nada combinou nesse nível. Se os códigos ainda tiverem usos, tentem um nível mais baixo."));
    } else {
      list.replaceChildren(...categories.map((category) => h("section", { class: "result-group" },
        h("h2", {}, category.name),
        h("ul", {}, ...category.items.map((item) => h("li", {},
          termLabel(item, "span", "result-label", "r"),
          ...(item.directions || []).map((dir) => h("span", { class: "badge" }, directionText(dir, item.roles))),
        ))),
      )));
    }
    $("copy-results").hidden = total === 0;
  }

  function resultsText() {
    const { total, threshold, categories } = state.results;
    const lines = [`KinkList: ${total} ${total === 1 ? "combinação" : "combinações"} (nível ${threshold} ou mais)`];
    for (const category of categories) {
      lines.push("", category.name);
      for (const item of category.items) {
        const dirs = (item.directions || []).map((dir) => directionText(dir, item.roles)).join("; ");
        lines.push(`• ${item.label}${dirs ? ` (${dirs})` : ""}`);
      }
    }
    return lines.join("\n");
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
    const deleteKey = normalizeKey(form.elements.deleteKey.value);
    $("delete-done").hidden = true;

    if (!code || !deleteKey) {
      return showError("delete-error", "Confira os dados: o código tem 8 caracteres e a chave de exclusão tem 10.");
    }
    if (!window.confirm("Apagar este código e as respostas dele? Isso não pode ser desfeito.")) return;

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

  function normalize(value, length) {
    const text = String(value || "").toUpperCase().replace(/[\s-]/g, "");
    return text.length === length && [...text].every((ch) => ALPHABET.includes(ch)) ? text : null;
  }
  const normalizeCode = (value) => normalize(value, 8);
  const normalizeKey = (value) => normalize(value, 10);
  const formatCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;
  const formatKey = (key) => `${key.slice(0, 5)}-${key.slice(5)}`;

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
      throw new Error("Sem conexão. Verifique a internet e tente de novo.");
    }
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON error page */ }
    if (!res.ok) throw new Error(data?.error || "Algo deu errado. Tente de novo.");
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
    button.dataset.label ||= button.textContent;
    button.textContent = copied ? "Copiado" : "Não deu para copiar";
    setTimeout(() => { button.textContent = button.dataset.label; }, 2000);
  }

  function closeTips(except = null) {
    for (const term of document.querySelectorAll('.term[aria-expanded="true"]')) {
      if (term !== except) term.setAttribute("aria-expanded", "false");
    }
  }

  // ---------- static parts & events ----------

  function buildStatic() {
    $("legend-list").replaceChildren(...SCALE.slice(1).map((label, i) =>
      h("li", { "data-value": i + 1 }, h("span", { class: "dot" }, String(i + 1)), label)));

    $("min-share").replaceChildren(...[2, 3, 4, 5, 6].map((n) => h("label", { class: "choice" },
      h("input", { type: "radio", name: "minShare", value: n, checked: n === 3 }),
      h("span", {},
        h("strong", {}, `Só compartilhar o que avaliei ${n}${n < 6 ? " ou mais" : ""}`),
        h("small", {}, `${n} = ${SCALE[n]}`)),
    )));

    $("threshold").replaceChildren(...[2, 3, 4, 5, 6].map((n) =>
      h("option", { value: n, selected: n === 3 }, `${n}: ${SCALE[n]}${n < 6 ? " ou mais" : ""}`)));
  }

  const actions = {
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
      if (!window.confirm("Apagar as respostas salvas neste aparelho?")) return;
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
      skipBlanks(state.categories[state.step].items);
      renderTest();
    },
    "review-blanks"() { reviewStep(firstBlankStep()); },
    "review-step"(button) { reviewStep(Number(button.dataset.step)); },
    "skip-blanks"() {
      $("blank-dialog").close();
      skipBlanks(state.list.items);
      go("enviar");
    },
    "copy-code"(button) { copyText(formatCode(state.lastCode.code), button); },
    "copy-key"(button) { copyText(formatKey(state.lastCode.deleteKey), button); },
    "copy-link"(button) { copyText(shareUrl(), button); },
    async "share-link"() {
      try {
        await navigator.share({ title: document.title, text: `Meu código: ${formatCode(state.lastCode.code)}`, url: shareUrl() });
      } catch { /* cancelled or unsupported */ }
    },
    "compare-now"() {
      state.codes.mine = formatCode(state.lastCode.code);
      go("comparar");
    },
    "copy-results"(button) { copyText(resultsText(), button); },
    "compare-again"() { go("comparar"); },
  };

  document.addEventListener("click", (event) => {
    const term = event.target.closest(".term");
    closeTips(term);
    if (term) term.setAttribute("aria-expanded", String(term.getAttribute("aria-expanded") !== "true"));

    const button = event.target.closest("[data-action]");
    if (button && actions[button.dataset.action]) actions[button.dataset.action](button);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeTips();
  });
  $("test-items").addEventListener("click", onRate);
  $("submit-form").addEventListener("change", onSubmitFormChange);
  $("submit-form").addEventListener("submit", onSubmit);
  $("compare-form").addEventListener("submit", onCompare);
  $("delete-form").addEventListener("submit", onDelete);
  $("safety-dialog").addEventListener("close", onSafetyClose);
  window.addEventListener("hashchange", route);

  buildStatic();
  route();
  loadList().then(route);
})();
