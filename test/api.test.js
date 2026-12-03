import { createScheduledController, createExecutionContext, env, SELF, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, test } from "vitest";
import list from "../public/data/kinks.json";
import worker from "../src/worker.js";
import { ORIGIN, createCode, post } from "./helpers.js";

const countRows = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM codes").first()).n;
const usesLeft = async () => (await env.DB.prepare("SELECT uses_left FROM codes ORDER BY uses_left").all()).results.map((r) => r.uses_left);

describe("POST /api/codes", () => {
  test("creates a code and stores only derived, encrypted data", async () => {
    const { status, body } = await createCode({ massagem: { give: 5, receive: 1 }, banho_juntos: 4 });
    expect(status).toBe(201);
    expect(body.code).toMatch(/^[2-9A-Z]{8}$/);
    expect(body.deleteKey).toMatch(/^[2-9A-Z]{10}$/);
    expect(body.maxUses).toBe(3);

    const row = await env.DB.prepare("SELECT * FROM codes").first();
    expect(row.id).toMatch(/^[0-9a-f]{64}$/);
    expect(row.id).not.toContain(body.code.toLowerCase());
    expect(row.data).not.toContain("massagem");
    expect(row.uses_left).toBe(3);
  });

  test("refuses answers that are all below the sharing minimum", async () => {
    const { status, body } = await createCode({ banho_juntos: 2 }, { minShare: 4 });
    expect(status).toBe(400);
    expect(body.error).toBe("nothing_shared");
    expect(await countRows()).toBe(0);
  });

  test("validates the settings", async () => {
    for (const bad of [{ minShare: 0 }, { minShare: 7 }, { expiryDays: 31 }, { maxUses: 0 }, { maxUses: "3" }]) {
      const { status, body } = await createCode({ banho_juntos: 5 }, bad);
      expect(status).toBe(400);
      expect(body.error).toBe("invalid_settings");
    }
  });

  test("allows sharing from 1, if the person chooses to", async () => {
    const { status } = await createCode({ banho_juntos: 1 }, { minShare: 1 });
    expect(status).toBe(201);
  });

  test("accepts unlimited uses", async () => {
    const { status, body } = await createCode({ banho_juntos: 5 }, { maxUses: null });
    expect(status).toBe(201);
    expect(body.maxUses).toBeNull();
  });
});

describe("request checks", () => {
  test("rejects other origins, methods, content types and bad JSON", async () => {
    expect((await post("/api/codes", {}, { origin: "https://evil.test" })).body.error).toBe("bad_origin");
    expect((await post("/api/codes", {}, { "content-type": "text/plain" })).body.error).toBe("bad_format");
    expect((await post("/api/codes", "{not json")).body.error).toBe("bad_format");
    expect((await post("/api/codes", "[]")).body.error).toBe("bad_format");
    expect((await post("/api/codes", "x".repeat(40_000))).status).toBe(413);

    const get = await SELF.fetch(`${ORIGIN}/api/codes`);
    expect(get.status).toBe(405);
    expect((await post("/api/nope", {})).status).toBe(404);
  });

  test("limits new codes per IP", async () => {
    const ip = { "cf-connecting-ip": "192.0.2.1" };
    const statuses = [];
    for (let i = 0; i < 7; i++) statuses.push((await post("/api/codes", {}, ip)).status);
    expect(statuses.slice(0, 5)).toEqual([400, 400, 400, 400, 400]);
    expect(statuses.at(-1)).toBe(429);
  });

  test("serves the static site outside /api/", async () => {
    const res = await SELF.fetch(`${ORIGIN}/data/kinks.json`);
    expect(res.status).toBe(200);
    expect((await res.json()).items.length).toBeGreaterThan(0);
  });
});

describe("POST /api/compare", () => {
  test("returns ids of matches and maybes, and uses one credit from each code", async () => {
    const a = (await createCode({ banho_juntos: 5, motel: 6, massagem: { give: 5, receive: 2 } })).body;
    const b = (await createCode({ banho_juntos: 4, motel: 2, massagem: { give: 2, receive: 5 } })).body;

    const { status, body } = await post("/api/compare", { myCode: a.code, partnerCode: b.code, threshold: 3 });
    expect(status).toBe(200);
    expect(body).toEqual({
      threshold: 3,
      matches: [{ id: "massagem", directions: ["give"] }, { id: "banho_juntos" }],
      maybe: [{ id: "motel" }],
      notApplicable: [],
      partnerRatedAllHigh: false,
    });
    expect(JSON.stringify(body)).not.toMatch(/Massagem|Banho/); // no labels from the server
    expect(await usesLeft()).toEqual([2, 2]);
  });

  test("warns when the partner rated nearly everything high", async () => {
    const all = Object.fromEntries(list.items.map((item) => [item.id, item.hasRoles ? { give: 6, receive: 6 } : 6]));
    const honest = (await createCode({ banho_juntos: 5, motel: 4 })).body;
    const prober = (await createCode(all, { maxUses: 2 })).body;

    const victimView = await post("/api/compare", { myCode: honest.code, partnerCode: prober.code, threshold: 4 });
    expect(victimView.body.partnerRatedAllHigh).toBe(true);
    expect(victimView.body.matches).toEqual([{ id: "banho_juntos" }, { id: "motel" }]);

    const proberView = await post("/api/compare", { myCode: prober.code, partnerCode: honest.code, threshold: 4 });
    expect(proberView.body.partnerRatedAllHigh).toBe(false);
  });

  test("a wrong partner code doesn't use up your own", async () => {
    const a = (await createCode({ banho_juntos: 5 })).body;
    const { status, body } = await post("/api/compare", { myCode: a.code, partnerCode: "ZZZZZZZZ", threshold: 3 });
    expect(status).toBe(404);
    expect(body.error).toBe("invalid_code");
    expect(await usesLeft()).toEqual([3]);
  });

  test("codes are deleted when their last use is spent, then look like any invalid code", async () => {
    const a = (await createCode({ banho_juntos: 5 }, { maxUses: 1 })).body;
    const b = (await createCode({ banho_juntos: 5 })).body;
    expect((await post("/api/compare", { myCode: a.code, partnerCode: b.code, threshold: 3 })).status).toBe(200);

    // The deletion runs in waitUntil; give it a moment.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await countRows()).toBe(1);
    const again = await post("/api/compare", { myCode: a.code, partnerCode: b.code, threshold: 3 });
    expect(again.body.error).toBe("invalid_code");
    expect(await usesLeft()).toEqual([2]);
  });

  test("expired codes are rejected and purged by the cron", async () => {
    const a = (await createCode({ banho_juntos: 5 })).body;
    const b = (await createCode({ banho_juntos: 5 })).body;
    await env.DB.prepare("UPDATE codes SET expires_at = 1").run();
    expect((await post("/api/compare", { myCode: a.code, partnerCode: b.code, threshold: 3 })).body.error).toBe("invalid_code");

    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController(), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(await countRows()).toBe(0);
  });

  test("validates the level and the codes", async () => {
    const a = (await createCode({ banho_juntos: 5 })).body;
    expect((await post("/api/compare", { myCode: a.code, partnerCode: a.code, threshold: 1 })).body.error).toBe("invalid_level");
    expect((await post("/api/compare", { myCode: a.code, partnerCode: a.code, threshold: 3 })).body.error).toBe("same_code");
    expect((await post("/api/compare", { myCode: "bad", partnerCode: a.code, threshold: 3 })).body.error).toBe("invalid_code");
  });
});

describe("POST /api/delete", () => {
  test("needs the code and its deletion key", async () => {
    const a = (await createCode({ banho_juntos: 5 })).body;
    const other = (await createCode({ banho_juntos: 5 })).body;

    expect((await post("/api/delete", { code: a.code, deleteKey: other.deleteKey })).body.error).toBe("invalid_delete");
    expect((await post("/api/delete", { code: a.code, deleteKey: "bad" })).body.error).toBe("invalid_delete");
    expect(await countRows()).toBe(2);

    const { status, body } = await post("/api/delete", { code: a.code, deleteKey: a.deleteKey });
    expect(status).toBe(200);
    expect(body).toEqual({ deleted: true });
    expect(await countRows()).toBe(1);
  });
});
