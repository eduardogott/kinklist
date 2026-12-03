// A live session: two people answer at the same time, each sees the other's
// progress, and both see the comparison once both have finished.
//
// One Durable Object per session, named HMAC(secret, "live" | code), so the
// object's name doesn't reveal the code. It holds:
//   meta        { expiresAt }                       (ms)
//   seats       [{ id, answered, total, done }]     id = HMAC(secret, "seat" | code | token)
//   answers:<n> encrypted { r, m } for seat n, only after that person finishes
// Everything is deleted when someone ends the session, or LIVE_TTL after it
// was created (alarm), whichever comes first.
//
// Browser -> object messages (JSON over the WebSocket):
//   { type: "progress", answered, total }
//   { type: "finish", ratings, minShare }   ratings below minShare are dropped
//   { type: "unfinish" }                    only until both have finished
//   { type: "results", threshold }          only once both have finished
//   { type: "end" }                         deletes the session for both
// Object -> browser:
//   { type: "state", seat, expiresAt, me, partner }   partner is null until someone joins
//   { type: "results", threshold, matches, maybe, partnerRatedAllHigh }
//   { type: "error", error }                          error is one of LIVE_ERRORS
//   { type: "ended" }
import { DurableObject } from "cloudflare:workers";
import list from "../public/data/kinks.json";
import {
  MIN_SHARE_RANGE,
  THRESHOLD_RANGE,
  computeMatches,
  intInRange,
  ratedNearlyEverythingHigh,
  sanitizeRatings,
} from "../public/shared/match.js";
import { openAnswers, sealAnswers } from "./crypto.js";

export const LIVE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGE_CHARS = 64 * 1024;
const MAX_SLOTS = 10_000;

export const LIVE_ERRORS = {
  invalid: "invalid_session",
  full: "session_full",
  replaced: "replaced",
  format: "bad_format",
  settings: "invalid_settings",
  nothingShared: "nothing_shared",
  level: "invalid_level",
  locked: "locked",
  notReady: "not_ready",
};

// Close codes the browser uses to decide whether to reconnect.
export const CLOSE = { replaced: 4000, ended: 4001, invalid: 4004, full: 4009 };

const seatTag = (seat) => `seat${seat}`;

function send(ws, message) {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // socket already closed
  }
}

function close(ws, code, reason) {
  try {
    ws.close(code, reason);
  } catch {
    // already closed
  }
}

export class LiveSession extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Keep-alive pings are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // RPC from the Worker. created is false if this code is already taken.
  async init() {
    if (await this.ctx.storage.get("meta")) return { created: false };
    const expiresAt = Date.now() + LIVE_TTL_MS;
    await this.ctx.storage.put({ meta: { expiresAt }, seats: [] });
    await this.ctx.storage.setAlarm(expiresAt);
    return { created: true, expiresAt: Math.floor(expiresAt / 1000) };
  }

  // WebSocket upgrade, forwarded by the Worker after it checked the origin,
  // the rate limit and the code format.
  async fetch(request) {
    const code = request.headers.get("x-live-code");
    const seatId = request.headers.get("x-live-seat");
    const [client, server] = Object.values(new WebSocketPair());

    const reject = (error, closeCode) => {
      server.accept();
      send(server, { type: "error", error });
      close(server, closeCode, error);
      return new Response(null, { status: 101, webSocket: client });
    };

    const meta = await this.ctx.storage.get("meta");
    if (!meta || meta.expiresAt <= Date.now() || !code || !seatId) return reject(LIVE_ERRORS.invalid, CLOSE.invalid);

    const seats = await this.ctx.storage.get("seats");
    let seat = seats.findIndex((s) => s.id === seatId);
    if (seat === -1) {
      if (seats.length >= 2) return reject(LIVE_ERRORS.full, CLOSE.full);
      seats.push({ id: seatId, answered: 0, total: 0, done: false });
      seat = seats.length - 1;
      await this.ctx.storage.put("seats", seats);
    }

    // One connection per seat: a newer tab takes over from an older one.
    for (const old of this.ctx.getWebSockets(seatTag(seat))) {
      send(old, { type: "error", error: LIVE_ERRORS.replaced });
      close(old, CLOSE.replaced, LIVE_ERRORS.replaced);
    }

    this.ctx.acceptWebSocket(server, [seatTag(seat)]);
    server.serializeAttachment({ seat, code });
    this.broadcast(seats, meta);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    const { seat, code } = ws.deserializeAttachment() ?? {};
    const fail = (error) => send(ws, { type: "error", error });

    let msg = null;
    if (typeof raw === "string" && raw.length <= MAX_MESSAGE_CHARS) {
      try { msg = JSON.parse(raw); } catch { /* handled below */ }
    }
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return fail(LIVE_ERRORS.format);

    const meta = await this.ctx.storage.get("meta");
    if (!meta || meta.expiresAt <= Date.now()) {
      send(ws, { type: "ended" });
      return close(ws, CLOSE.ended, "ended");
    }
    const seats = await this.ctx.storage.get("seats");
    const me = seats[seat];
    if (!me) return fail(LIVE_ERRORS.invalid);
    const bothDone = seats.length === 2 && seats.every((s) => s.done);

    switch (msg.type) {
      case "progress": {
        const total = intInRange(msg.total, [0, MAX_SLOTS]);
        const answered = intInRange(msg.answered, [0, MAX_SLOTS]);
        if (total === null || answered === null || answered > total) return fail(LIVE_ERRORS.format);
        if (me.answered === answered && me.total === total) return;
        Object.assign(me, { answered, total });
        await this.ctx.storage.put("seats", seats);
        return this.broadcast(seats, meta);
      }

      case "finish": {
        if (bothDone) return fail(LIVE_ERRORS.locked);
        const minShare = intInRange(msg.minShare, MIN_SHARE_RANGE);
        if (minShare === null) return fail(LIVE_ERRORS.settings);
        const ratings = sanitizeRatings(msg.ratings, list, minShare);
        if (Object.keys(ratings).length === 0) return fail(LIVE_ERRORS.nothingShared);
        const blob = await sealAnswers(this.env.CODE_SECRET, code, this.rowId(seat), { ratings, minShare });
        me.done = true;
        await this.ctx.storage.put({ seats, [`answers:${seat}`]: blob });
        return this.broadcast(seats, meta);
      }

      case "unfinish": {
        if (bothDone) return fail(LIVE_ERRORS.locked);
        if (!me.done) return;
        me.done = false;
        await this.ctx.storage.put("seats", seats);
        await this.ctx.storage.delete(`answers:${seat}`);
        return this.broadcast(seats, meta);
      }

      case "results": {
        if (!bothDone) return fail(LIVE_ERRORS.notReady);
        const threshold = intInRange(msg.threshold, THRESHOLD_RANGE);
        if (threshold === null) return fail(LIVE_ERRORS.level);
        const other = 1 - seat;
        const stored = await this.ctx.storage.get([`answers:${seat}`, `answers:${other}`]);
        const secret = this.env.CODE_SECRET;
        let mine;
        let partner;
        try {
          [mine, partner] = await Promise.all([
            openAnswers(secret, code, this.rowId(seat), stored.get(`answers:${seat}`)),
            openAnswers(secret, code, this.rowId(other), stored.get(`answers:${other}`)),
          ]);
        } catch (err) {
          console.error(err);
          return fail(LIVE_ERRORS.invalid);
        }
        return send(ws, {
          type: "results",
          threshold,
          ...computeMatches(list, mine, partner, threshold),
          partnerRatedAllHigh: ratedNearlyEverythingHigh(list, partner.ratings),
        });
      }

      case "end":
        return this.end();

      default:
        return fail(LIVE_ERRORS.format);
    }
  }

  async webSocketClose(ws, closeCode) {
    // Complete the closing handshake (needed on older compatibility dates).
    close(ws, closeCode === 1005 || closeCode === 1006 ? 1000 : closeCode, "bye");
    await this.notifyPartner(ws);
  }

  async webSocketError(ws) {
    await this.notifyPartner(ws);
  }

  async alarm() {
    await this.end();
  }

  async notifyPartner(gone) {
    const meta = await this.ctx.storage.get("meta");
    if (meta) this.broadcast(await this.ctx.storage.get("seats"), meta, gone);
  }

  async end() {
    for (const ws of this.ctx.getWebSockets()) {
      send(ws, { type: "ended" });
      close(ws, CLOSE.ended, "ended");
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // Associated data for the encrypted answers: a blob only opens on the seat
  // of the session it was written for.
  rowId(seat) {
    return `${this.ctx.id.toString()}:${seat}`;
  }

  openSockets(seat, except) {
    return this.ctx.getWebSockets(seatTag(seat)).filter((ws) => ws !== except && ws.readyState === WebSocket.OPEN);
  }

  // Sends each person their own view: what they did and how far the other is.
  broadcast(seats, meta, except = null) {
    const expiresAt = Math.floor(meta.expiresAt / 1000);
    seats.forEach((self, seat) => {
      const other = seats[1 - seat];
      const message = {
        type: "state",
        seat,
        expiresAt,
        me: { answered: self.answered, total: self.total, done: self.done },
        partner: other
          ? {
            connected: this.openSockets(1 - seat, except).length > 0,
            answered: other.answered,
            total: other.total,
            done: other.done,
          }
          : null,
      };
      for (const ws of this.openSockets(seat, except)) send(ws, message);
    });
  }
}
