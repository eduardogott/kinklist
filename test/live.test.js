import { env, listDurableObjectIds, runDurableObjectAlarm, SELF } from "cloudflare:test";
import { describe, expect, test } from "vitest";
import { generateToken } from "../public/shared/codes.js";
import { liveName } from "../src/crypto.js";
import { ORIGIN, freshIp, post } from "./helpers.js";

// A WebSocket client that queues incoming messages so tests can await them.
async function connect(code, token = generateToken(), headers = {}) {
  const res = await SELF.fetch(`${ORIGIN}/api/live/connect?code=${code}&token=${token}`, {
    headers: { upgrade: "websocket", origin: ORIGIN, "cf-connecting-ip": freshIp(), ...headers },
  });
  if (!res.webSocket) return { status: res.status, body: await res.json() };

  const ws = res.webSocket;
  const queue = [];
  const waiting = [];
  let closed = null;
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    const i = waiting.findIndex((w) => w.type === message.type);
    if (i === -1) queue.push(message);
    else waiting.splice(i, 1)[0].resolve(message);
  });
  ws.addEventListener("close", (event) => {
    closed = event.code;
  });
  ws.accept();

  return {
    token,
    send: (message) => ws.send(JSON.stringify(message)),
    close: () => ws.close(1000, "done"),
    closedWith: () => closed,
    // Resolves with the next message of this type (skipping others of other types).
    next(type) {
      const i = queue.findIndex((m) => m.type === type);
      if (i !== -1) return Promise.resolve(queue.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), 2000);
        waiting.push({ type, resolve: (m) => { clearTimeout(timer); resolve(m); } });
      });
    },
    // Drops queued messages, so the next state is one sent after this call.
    drain() {
      queue.length = 0;
    },
  };
}

async function createSession() {
  const { status, body } = await post("/api/live", {});
  expect(status).toBe(201);
  return body;
}

// Waits until a state message satisfies the predicate.
async function until(client, predicate) {
  for (;;) {
    const state = await client.next("state");
    if (predicate(state)) return state;
  }
}

describe("live sessions", () => {
  test("creating a session returns a code and an expiry about a day ahead", async () => {
    const { code, expiresAt } = await createSession();
    expect(code).toMatch(/^[2-9A-Z]{8}$/);
    const hours = (expiresAt - Date.now() / 1000) / 3600;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
  });

  test("full flow: progress is relayed, both finish, both see the comparison", async () => {
    const { code } = await createSession();
    const a = await connect(code);
    const first = await a.next("state");
    expect(first).toMatchObject({ seat: 0, me: { answered: 0, done: false }, partner: null });

    const b = await connect(code);
    expect(await b.next("state")).toMatchObject({ seat: 1, partner: { connected: true } });
    await until(a, (s) => s.partner?.connected);

    a.send({ type: "progress", answered: 10, total: 136 });
    expect((await until(b, (s) => s.partner.answered === 10)).partner).toEqual({
      connected: true, answered: 10, total: 136, done: false,
    });

    // Results before both finish are refused.
    a.send({ type: "results", threshold: 3 });
    expect((await a.next("error")).error).toBe("not_ready");

    a.send({ type: "finish", minShare: 2, ratings: { sexo_banho: 5, rapidinha: 6, aftercare: { give: 5, receive: 1 } } });
    await until(b, (s) => s.partner.done);
    b.send({ type: "finish", minShare: 2, ratings: { sexo_banho: 4, rapidinha: 2, aftercare: { give: 1, receive: 6 } } });
    await until(a, (s) => s.partner.done && s.me.done);

    a.send({ type: "results", threshold: 3 });
    expect(await a.next("results")).toEqual({
      type: "results",
      threshold: 3,
      matches: [{ id: "aftercare", directions: ["give"] }, { id: "sexo_banho" }],
      maybe: [{ id: "rapidinha" }],
      notApplicable: [],
      partnerRatedAllHigh: false,
    });

    // The partner sees the same thing from their side.
    b.send({ type: "results", threshold: 3 });
    expect((await b.next("results")).matches).toEqual([{ id: "aftercare", directions: ["receive"] }, { id: "sexo_banho" }]);

    // Any level can be asked for, with no credits involved.
    b.send({ type: "results", threshold: 5 });
    expect(await b.next("results")).toMatchObject({
      threshold: 5,
      matches: [{ id: "aftercare", directions: ["receive"] }],
      maybe: [{ id: "rapidinha" }, { id: "sexo_banho" }],
      notApplicable: [],
    });

    // Answers can't change once both have finished.
    a.send({ type: "unfinish" });
    expect((await a.next("error")).error).toBe("locked");
  });

  test("\"doesn't apply\" is shown to both, from each side", async () => {
    const { code } = await createSession();
    const a = await connect(code);
    const b = await connect(code);
    a.send({ type: "finish", minShare: 6, ratings: { oral_penis: { give: 6, receive: -1 } } });
    await until(b, (s) => s.partner.done);
    b.send({ type: "finish", minShare: 3, ratings: { oral_penis: { give: 5, receive: 5 } } });
    await until(a, (s) => s.partner?.done && s.me.done);

    a.send({ type: "results", threshold: 4 });
    expect(await a.next("results")).toMatchObject({
      matches: [{ id: "oral_penis", directions: ["give"] }],
      notApplicable: [{ id: "oral_penis", directions: ["receive"], by: "me" }],
    });
    b.send({ type: "results", threshold: 4 });
    expect(await b.next("results")).toMatchObject({
      matches: [{ id: "oral_penis", directions: ["receive"] }],
      notApplicable: [{ id: "oral_penis", directions: ["give"], by: "partner" }],
    });
  });

  test("a third person can't join, but a seat's owner can reconnect", async () => {
    const { code } = await createSession();
    const a = await connect(code);
    const b = await connect(code);
    await b.next("state");

    const c = await connect(code);
    expect((await c.next("error")).error).toBe("session_full");

    a.send({ type: "progress", answered: 3, total: 10 });
    await until(b, (s) => s.partner.answered === 3);

    // Same token from another tab: takes over seat 0, keeps its progress, old tab is told.
    const again = await connect(code, a.token);
    expect((await a.next("error")).error).toBe("replaced");
    expect(await again.next("state")).toMatchObject({ seat: 0, me: { answered: 3, total: 10 } });
  });

  test("the partner sees when the other disconnects", async () => {
    const { code } = await createSession();
    const a = await connect(code);
    const b = await connect(code);
    await until(a, (s) => s.partner?.connected);
    b.close();
    await until(a, (s) => s.partner && !s.partner.connected);
  });

  test("unfinish lets a person edit until the other finishes", async () => {
    const { code } = await createSession();
    const a = await connect(code);
    const b = await connect(code);
    a.send({ type: "finish", minShare: 3, ratings: { sexo_banho: 5 } });
    await until(b, (s) => s.partner.done);
    a.send({ type: "unfinish" });
    await until(b, (s) => !s.partner.done);
    await until(a, (s) => !s.me.done);
  });

  test("finishing validates the answers", async () => {
    const { code } = await createSession();
    const a = await connect(code);
    a.send({ type: "finish", minShare: 9, ratings: { sexo_banho: 5 } });
    expect((await a.next("error")).error).toBe("invalid_settings");
    a.send({ type: "finish", minShare: 5, ratings: { sexo_banho: 4 } });
    expect((await a.next("error")).error).toBe("nothing_shared");
    a.send({ type: "progress", answered: 5, total: 2 });
    expect((await a.next("error")).error).toBe("bad_format");
    a.send({ type: "dance" });
    expect((await a.next("error")).error).toBe("bad_format");
  });

  test("answers are stored encrypted, and ending the session deletes everything", async () => {
    const { code } = await createSession();
    const a = await connect(code);
    const b = await connect(code);
    a.send({ type: "finish", minShare: 2, ratings: { sexo_banho: 5 } });
    await until(b, (s) => s.partner.done);

    const stub = env.LIVE.get(env.LIVE.idFromName(await liveName(env.CODE_SECRET, code)));
    const { runInDurableObject } = await import("cloudflare:test");
    const stored = await runInDurableObject(stub, async (_instance, state) => state.storage.get("answers:0"));
    expect(typeof stored).toBe("string");
    expect(stored).not.toContain("sexo_banho");

    b.send({ type: "end" });
    await a.next("ended");
    await b.next("ended");
    const left = await runInDurableObject(stub, async (_instance, state) => [...(await state.storage.list()).keys()]);
    expect(left).toEqual([]);

    const late = await connect(code);
    expect((await late.next("error")).error).toBe("invalid_session");
  });

  test("sessions delete themselves when they expire", async () => {
    const { code } = await createSession();
    const a = await connect(code);
    await a.next("state");
    const stub = env.LIVE.get(env.LIVE.idFromName(await liveName(env.CODE_SECRET, code)));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await a.next("ended");
    expect((await (await connect(code)).next("error")).error).toBe("invalid_session");
  });

  test("unknown codes and malformed requests are refused", async () => {
    expect((await (await connect("ZZZZZZZZ")).next("error")).error).toBe("invalid_session");
    expect((await connect("bad")).body.error).toBe("bad_format");
    expect((await connect("ZZZZZZZZ", "short")).body.error).toBe("bad_format");
    expect((await connect("ZZZZZZZZ", generateToken(), { origin: "https://evil.test" })).body.error).toBe("bad_origin");

    const plain = await SELF.fetch(`${ORIGIN}/api/live/connect?code=ZZZZZZZZ&token=${generateToken()}`);
    expect(plain.status).toBe(426);
  });

  test("session codes don't work as share codes and vice versa", async () => {
    const { code } = await createSession();
    const share = (await post("/api/codes", { ratings: { sexo_banho: 5 }, minShare: 2, expiryDays: 1, maxUses: 1 })).body;
    expect((await post("/api/compare", { myCode: code, partnerCode: share.code, threshold: 3 })).body.error).toBe("invalid_code");
    expect((await (await connect(share.code)).next("error")).error).toBe("invalid_session");
    expect((await listDurableObjectIds(env.LIVE)).length).toBeGreaterThan(0);
  });
});
