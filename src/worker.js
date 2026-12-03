import list from "../public/data/kinks.json";
import { DELETE_KEY_LENGTH, generateCode, normalizeCode, normalizeDeleteKey } from "./codes.js";
import { codeId, decryptPayload, deletionHash, encryptPayload } from "./crypto.js";
import {
  MIN_SHARE_RANGE,
  THRESHOLD_RANGE,
  computeMatches,
  intInRange,
  sanitizeRatings,
  validateList,
} from "./match.js";

// A malformed list makes the Worker fail at startup, so a bad edit fails the deploy.
validateList(list);

const DAY = 86400;
const MAX_DAYS = 30;
const MAX_USES = 1000;
const MAX_BODY_CHARS = 32 * 1024;

// Same message for unknown, malformed, expired and used-up codes.
const INVALID_CODE = "Código inválido, expirado ou sem usos restantes.";
const INVALID_DELETE = "Código ou chave de exclusão inválidos, ou o código já expirou.";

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
  constructor(status, message) {
    super(message);
    this.status = status;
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
      throw new HttpError(404, "Não encontrado.");
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "Algo deu errado. Tente de novo." }, 500);
    }
  },

  async scheduled(_event, env) {
    await env.DB.prepare("DELETE FROM codes WHERE expires_at <= ?1 OR uses_left <= 0")
      .bind(nowSeconds())
      .run();
  },
};

async function createCode(request, env) {
  await checkRateLimit(env.SUBMIT_LIMITER, request);
  const body = await readJson(request);

  const minShare = intInRange(body.minShare, MIN_SHARE_RANGE);
  const days = intInRange(body.expiryDays, [1, MAX_DAYS]);
  const unlimited = body.maxUses === null;
  const maxUses = unlimited ? null : intInRange(body.maxUses, [1, MAX_USES]);
  if (minShare === null || days === null || (!unlimited && maxUses === null)) {
    throw new HttpError(400, "Configurações inválidas.");
  }

  const ratings = sanitizeRatings(body.ratings, list, minShare);
  if (Object.keys(ratings).length === 0) {
    throw new HttpError(400, "Nenhuma resposta atinge o mínimo escolhido. Responda mais itens ou escolha um mínimo menor.");
  }

  const secret = env.CODE_SECRET;
  const now = nowSeconds();
  const expiresAt = now + days * DAY;
  const deleteKey = generateCode(DELETE_KEY_LENGTH);

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    const id = await codeId(secret, code);
    const data = await encryptPayload(secret, code, id, { r: ratings, m: minShare });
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
  if (threshold === null) throw new HttpError(400, "Nível inválido.");

  const mine = normalizeCode(body.myCode);
  const partner = normalizeCode(body.partnerCode);
  if (!mine || !partner) throw new HttpError(404, INVALID_CODE);
  if (mine === partner) {
    throw new HttpError(400, "Os dois códigos são iguais. Use o seu código e o do(a) parceiro(a).");
  }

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
    throw new HttpError(404, INVALID_CODE);
  }

  const byId = Object.fromEntries(rows.map((row) => [row.id, row.data]));
  let answersMine;
  let answersPartner;
  try {
    [answersMine, answersPartner] = await Promise.all([
      readAnswers(secret, mine, idMine, byId[idMine]),
      readAnswers(secret, partner, idPartner, byId[idPartner]),
    ]);
  } catch (err) {
    console.error(err);
    throw new HttpError(404, INVALID_CODE);
  }
  const result = computeMatches(list, answersMine, answersPartner, threshold);

  // Codes that just ran out are deleted now rather than at the next cron run.
  ctx.waitUntil(
    env.DB.prepare("DELETE FROM codes WHERE id IN (?1, ?2) AND uses_left = 0")
      .bind(idMine, idPartner)
      .run()
      .catch((err) => console.error(err)),
  );

  return json({ threshold, ...result });
}

// Deleting needs the code and its deletion key; the key alone is not enough.
async function deleteCode(request, env) {
  await checkRateLimit(env.LOOKUP_LIMITER, request);
  const body = await readJson(request);

  const code = normalizeCode(body.code);
  const deleteKey = normalizeDeleteKey(body.deleteKey);
  if (!code || !deleteKey) throw new HttpError(404, INVALID_DELETE);

  const secret = env.CODE_SECRET;
  const [id, deleteHash] = await Promise.all([codeId(secret, code), deletionHash(secret, code, deleteKey)]);
  const { meta } = await env.DB.prepare("DELETE FROM codes WHERE id = ?1 AND delete_hash = ?2")
    .bind(id, deleteHash)
    .run();
  if (!meta?.changes) throw new HttpError(404, INVALID_DELETE);
  return json({ deleted: true });
}

async function readAnswers(secret, code, id, blob) {
  const payload = await decryptPayload(secret, code, id, blob);
  const minShare = intInRange(payload?.m, MIN_SHARE_RANGE);
  const ratings = payload?.r;
  if (minShare === null || !ratings || typeof ratings !== "object" || Array.isArray(ratings)) {
    throw new Error("stored payload has an unexpected shape");
  }
  return { ratings, minShare };
}

async function checkRateLimit(limiter, request) {
  if (!limiter) return;
  const key = request.headers.get("cf-connecting-ip") || "unknown";
  const { success } = await limiter.limit({ key });
  if (!success) throw new HttpError(429, "Muitas tentativas. Espere um minuto e tente de novo.");
}

async function readJson(request) {
  if (request.method !== "POST") throw new HttpError(405, "Método não permitido.");

  // Browsers always send Origin on POST; reject other sites calling the API.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, "Origem não permitida.");

  if (!(request.headers.get("content-type") || "").includes("application/json")) {
    throw new HttpError(415, "Formato inválido.");
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY_CHARS * 4) {
    throw new HttpError(413, "Envio grande demais.");
  }

  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) throw new HttpError(413, "Envio grande demais.");
  try {
    const body = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {
    // fall through
  }
  throw new HttpError(400, "Formato inválido.");
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}
