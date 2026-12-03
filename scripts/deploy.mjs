#!/usr/bin/env node
// Deploys everything to Cloudflare in one go. Safe to run again and again.
//
//   1. Finds the D1 database "kinklist", or creates it, and writes its id into
//      wrangler.toml (only in this checkout; the committed file keeps the placeholder).
//   2. Applies pending D1 migrations.
//   3. Uploads CODE_SECRET the first time only: once the Worker has it, it is
//      never replaced, because changing it makes every existing code unreadable.
//   4. Deploys the Worker, the static site, the Durable Object and the cron.
//
// Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment
// (or a `wrangler login`), and CODE_SECRET on the first deploy.
// Used by .github/workflows/deploy.yml; also works locally: npm run deploy.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CONFIG = "wrangler.toml";
const DATABASE = "kinklist";
const WORKER = "kinklist";
const WRANGLER = process.env.WRANGLER_BIN || join("node_modules", ".bin", "wrangler");

function wrangler(args, { capture = false, allowFail = false, input } = {}) {
  console.log(`$ wrangler ${args.join(" ")}`);
  try {
    return execFileSync(WRANGLER, args, {
      encoding: "utf8",
      input,
      stdio: [input === undefined ? "inherit" : "pipe", capture ? "pipe" : "inherit", "inherit"],
      env: { ...process.env, CI: process.env.CI || "true" },
    });
  } catch (err) {
    if (allowFail) return null;
    throw err;
  }
}

// wrangler sometimes prints a banner before the JSON.
function parseJson(text) {
  const start = text.search(/[[{]/);
  if (start === -1) throw new Error(`expected JSON from wrangler, got:\n${text}`);
  return JSON.parse(text.slice(start));
}

function findDatabase() {
  const list = parseJson(wrangler(["d1", "list", "--json"], { capture: true }));
  return list.find((db) => db.name === DATABASE)?.uuid ?? null;
}

function ensureDatabase() {
  let id = findDatabase();
  if (id) {
    console.log(`D1 database "${DATABASE}" exists: ${id}`);
  } else {
    console.log(`D1 database "${DATABASE}" not found; creating it.`);
    wrangler(["d1", "create", DATABASE]);
    id = findDatabase();
    if (!id) throw new Error(`created D1 database "${DATABASE}" but could not find it afterwards`);
  }
  const config = readFileSync(CONFIG, "utf8");
  const updated = config.replace(/^database_id = ".*"$/m, `database_id = "${id}"`);
  if (!/^database_id = /m.test(config)) throw new Error(`no database_id line in ${CONFIG}`);
  writeFileSync(CONFIG, updated);
}

// Returns true if the deployed Worker already has CODE_SECRET.
function hasSecret() {
  const out = wrangler(["secret", "list", "--name", WORKER, "--format", "json"], { capture: true, allowFail: true });
  if (out === null) return false; // the Worker doesn't exist yet
  try {
    return parseJson(out).some((secret) => secret.name === "CODE_SECRET");
  } catch {
    return false;
  }
}

function deploy() {
  const args = ["deploy"];
  let secretsDir = null;

  if (hasSecret()) {
    console.log("CODE_SECRET is already set on the Worker; leaving it unchanged.");
  } else {
    const secret = process.env.CODE_SECRET || "";
    if (secret.length < 32) {
      throw new Error(
        "First deploy: set CODE_SECRET (32+ random characters) as a GitHub secret or environment variable.\n" +
        "Generate one with: node -e \"console.log(require('crypto').randomBytes(36).toString('base64url'))\"",
      );
    }
    console.log("Uploading CODE_SECRET with this deploy (first time only).");
    secretsDir = mkdtempSync(join(tmpdir(), "kinklist-"));
    const file = join(secretsDir, "secrets.json");
    writeFileSync(file, JSON.stringify({ CODE_SECRET: secret }), { mode: 0o600 });
    args.push("--secrets-file", file);
  }

  try {
    wrangler(args);
  } finally {
    if (secretsDir) rmSync(secretsDir, { recursive: true, force: true });
  }
}

ensureDatabase();
wrangler(["d1", "migrations", "apply", DATABASE, "--remote"]);
deploy();
console.log("Done.");
