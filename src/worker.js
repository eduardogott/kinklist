import list from "../public/data/kinks.json";
import {
  DELETE_KEY_LENGTH,
  TOKEN_PATTERN,
  generateCode,
  normalizeCode,
  normalizeDeleteKey,
} from "../public/shared/codes.js";
import {
  MIN_SHARE_RANGE,
  THRESHOLD_RANGE,
  computeMatches,
  intInRange,
  ratedNearlyEverythingHigh,
  sanitizeRatings,
  validateList,
} from "../public/shared/match.js";
import { codeId, deletionHash, liveName, openAnswers, sealAnswers, seatHash } from "./crypto.js";

export { LiveSession } from "./live.js";

// A malformed list makes the Worker fail at startup, so a bad edit fails the deploy.
validateList(list);

const DAY = 86400;
const MAX_DAYS = 30;
const MAX_USES = 1000;
const MAX_BODY_CHARS = 32 * 1024;

// Errors are sent as short codes; the browser shows them in the visitor's
// language (see public/i18n/). The same code is used for unknown, malformed,
// expired and used-up codes, so a guess learns nothing.
export const ERRORS = {
  notFound: "not_found",
  method: "method_not_allowed",
  origin: "bad_origin",
  format: "bad_format",
  tooLarge: "too_large",
  rateLimited: "rate_limited",
  settings: "invalid_settings",
  nothingShared: "nothing_shared",
  level: "invalid_level",
  code: "invalid_code",
  sameCode: "same_code",
  deleteKey: "invalid_delete",
  upgrade: "upgrade_required",
  server: "server_error",
};

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

// Decrements both codes in a single statement, and only when both are valid
// right now; otherwise nothing changes. NULL uses_left (unlimited) stays NULL.
// The subquery is uncorrelated, so SQLite evaluates it once, before any update.
const CONSUME_BOTH_SQL = `
  UPDATE codes SET uses_left = uses_left - 1
  WHERE id IN (?1, ?2)
    AND expires_at > ?3
    AND (uses_left IS NULL OR uses_left > 0)
    AND (SELECT COUNT(*) FROM codes
         WHERE id IN (?1, ?2) AND expires_at > ?3 AND (uses_left IS NULL OR uses_left > 0)) = 2
  RETURNING id, data`;

const INSERT_SQL = `
  INSERT INTO codes (id, data, delete_hash, expires_at, uses_left, list_version, created_at)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`;

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    try {
      if (pathname === "/api/codes") return await createCode(request, env);
      if (pathname === "/api/compare") return await compare(request, env, ctx);
      if (pathname === "/api/delete") return await deleteCode(request, env);
      if (pathname === "/api/live") return await createLive(request, env);
      if (pathname === "/api/live/connect") return await connectLive(request, env);
      throw new HttpError(404, ERRORS.notFound);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.code }, err.status);
      console.error(err);
      return json({ error: ERRORS.server }, 500);
    }
  },

  async scheduled(_event, env) {
    await env.DB.prepare("DELETE FROM codes WHERE expires_at <= ?1 OR uses_left <= 0")
      .bind(nowSeconds())
      .run();
  },
};

// ---------- share codes ----------

async function createCode(request, env) {
  await checkRateLimit(env.SUBMIT_LIMITER, request);
  const body = await readJson(request);

  const minShare = intInRange(body.minShare, MIN_SHARE_RANGE);
  const days = intInRange(body.expiryDays, [1, MAX_DAYS]);
  const unlimited = body.maxUses === null;
  const maxUses = unlimited ? null : intInRange(body.maxUses, [1, MAX_USES]);
  if (minShare === null || days === null || (!unlimited && maxUses === null)) {
    throw new HttpError(400, ERRORS.settings);
  }

  const ratings = sanitizeRatings(body.ratings, list, minShare);
  if (Object.keys(ratings).length === 0) throw new HttpError(400, ERRORS.nothingShared);

  const secret = env.CODE_SECRET;
  const now = nowSeconds();
  const expiresAt = now + days * DAY;
  const deleteKey = generateCode(DELETE_KEY_LENGTH);

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    const id = await codeId(secret, code);
    const data = await sealAnswers(secret, code, id, { ratings, minShare });
    const deleteHash = await deletionHash(secret, code, deleteKey);
    try {
      await env.DB.prepare(INSERT_SQL)
        .bind(id, data, deleteHash, expiresAt, maxUses, list.version, now)
        .run();
      return json({ code, deleteKey, expiresAt, maxUses }, 201);
    } catch (err) {
      if (!/UNIQUE/i.test(String(err?.message))) throw err;
    }
  }
  throw new Error("could not allocate a unique code");
}

async function compare(request, env, ctx) {
  await checkRateLimit(env.LOOKUP_LIMITER, request);
  const body = await readJson(request);

  const threshold = intInRange(body.threshold, THRESHOLD_RANGE);
  if (threshold === null) throw new HttpError(400, ERRORS.level);

  const mine = normalizeCode(body.myCode);
  const partner = normalizeCode(body.partnerCode);
  if (!mine || !partner) throw new HttpError(404, ERRORS.code);
  if (mine === partner) throw new HttpError(400, ERRORS.sameCode);

  const secret = env.CODE_SECRET;
  const [idMine, idPartner] = await Promise.all([codeId(secret, mine), codeId(secret, partner)]);
  const { results: rows } = await env.DB.prepare(CONSUME_BOTH_SQL)
    .bind(idMine, idPartner, nowSeconds())
    .all();

  if (rows.length !== 2) {
    // Safety net: never leave one code charged when the comparison failed.
    if (rows.length === 1) {
      await env.DB.prepare("UPDATE codes SET uses_left = uses_left + 1 WHERE id = ?1 AND uses_left IS NOT NULL")
        .bind(rows[0].id)
        .run();
    }
    throw new HttpError(404, ERRORS.code);
  }

  const byId = Object.fromEntries(rows.map((row) => [row.id, row.data]));
  let answersMine;
  let answersPartner;
  try {
    [answersMine, answersPartner] = await Promise.all([
      openAnswers(secret, mine, idMine, byId[idMine]),
      openAnswers(secret, partner, idPartner, byId[idPartner]),
    ]);
  } catch (err) {
    console.error(err);
    throw new HttpError(404, ERRORS.code);
  }
  const result = computeMatches(list, answersMine, answersPartner, threshold);

  // Codes that just ran out are deleted now rather than at the next cron run.
  ctx.waitUntil(
    env.DB.prepare("DELETE FROM codes WHERE id IN (?1, ?2) AND uses_left = 0")
      .bind(idMine, idPartner)
      .run()
      .catch((err) => console.error(err)),
  );

  return json({
    threshold,
    ...result,
    partnerRatedAllHigh: ratedNearlyEverythingHigh(list, answersPartner.ratings),
  });
}

// Deleting needs the code and its deletion key; the key alone is not enough.
async function deleteCode(request, env) {
  await checkRateLimit(env.LOOKUP_LIMITER, request);
  const body = await readJson(request);

  const code = normalizeCode(body.code);
  const deleteKey = normalizeDeleteKey(body.deleteKey);
  if (!code || !deleteKey) throw new HttpError(404, ERRORS.deleteKey);

  const secret = env.CODE_SECRET;
  const [id, deleteHash] = await Promise.all([codeId(secret, code), deletionHash(secret, code, deleteKey)]);
  const { meta } = await env.DB.prepare("DELETE FROM codes WHERE id = ?1 AND delete_hash = ?2")
    .bind(id, deleteHash)
    .run();
  if (!meta?.changes) throw new HttpError(404, ERRORS.deleteKey);
  return json({ deleted: true });
}

// ---------- live sessions (see src/live.js) ----------

async function createLive(request, env) {
  await checkRateLimit(env.SUBMIT_LIMITER, request);
  await readJson(request);

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    const { created, expiresAt } = await liveStub(env, await liveName(env.CODE_SECRET, code)).init();
    if (created) return json({ code, expiresAt }, 201);
  }
  throw new Error("could not allocate a unique session code");
}

// WebSocket upgrade. Browsers can't send a body or custom headers here, so the
// code and the seat token travel in the query string (over HTTPS, logs off).
async function connectLive(request, env) {
  if (request.method !== "GET") throw new HttpError(405, ERRORS.method);
  if ((request.headers.get("upgrade") || "").toLowerCase() !== "websocket") throw new HttpError(426, ERRORS.upgrade);
  checkOrigin(request);
  await checkRateLimit(env.LIVE_LIMITER, request);

  const params = new URL(request.url).searchParams;
  const code = normalizeCode(params.get("code"));
  const token = params.get("token") || "";
  if (!code || !TOKEN_PATTERN.test(token)) throw new HttpError(400, ERRORS.format);

  const secret = env.CODE_SECRET;
  const [name, seat] = await Promise.all([liveName(secret, code), seatHash(secret, code, token)]);
  return liveStub(env, name).fetch("https://live.internal/connect", {
    headers: { upgrade: "websocket", "x-live-code": code, "x-live-seat": seat },
  });
}

function liveStub(env, name) {
  return env.LIVE.get(env.LIVE.idFromName(name));
}

// ---------- helpers ----------

async function checkRateLimit(limiter, request) {
  if (!limiter) return;
  const key = request.headers.get("cf-connecting-ip") || "unknown";
  const { success } = await limiter.limit({ key });
  if (!success) throw new HttpError(429, ERRORS.rateLimited);
}

// Browsers always send Origin on POST and on WebSocket upgrades; reject other
// sites calling the API (including cross-site WebSocket hijacking).
function checkOrigin(request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, ERRORS.origin);
}

async function readJson(request) {
  if (request.method !== "POST") throw new HttpError(405, ERRORS.method);
  checkOrigin(request);

  if (!(request.headers.get("content-type") || "").includes("application/json")) {
    throw new HttpError(415, ERRORS.format);
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY_CHARS * 4) {
    throw new HttpError(413, ERRORS.tooLarge);
  }

  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) throw new HttpError(413, ERRORS.tooLarge);
  try {
    const body = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {
    // fall through
  }
  throw new HttpError(400, ERRORS.format);
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}
