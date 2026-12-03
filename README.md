# KinkList

An anonymous kink compatibility matcher. Each adult rates a list on a 1–6 scale (or skips items)
and gets a code. Comparing two codes shows only the items both people rated at or above their own
sharing minimum (and the chosen level). The UI is in pt-BR.

## Layout

```
public/              static site (served as-is)
  index.html         all screens; app.js switches between them (#/teste, #/comparar, #/apagar, ...)
  privacidade.html   privacy policy (fill in the [placeholders])
  app.js             frontend logic, localStorage autosave
  styles.css         light/dark theme
  data/kinks.json    THE kink list, also bundled into the Worker
  _headers           CSP and other security headers for static files
src/
  worker.js          API (/api/codes, /api/compare, /api/delete) + hourly cron purge
  crypto.js          code hashing, answer encryption, deletion-key hashing
  match.js           validation and matching rules (pure, unit tested)
  codes.js           code / deletion-key generation and normalization
migrations/          D1 schema
test/                node:test unit tests (npm test)
```

This is a single Cloudflare **Worker with static assets** rather than Pages + Pages Functions, because
Pages Functions can't run Cron Triggers. One `wrangler deploy` ships the site, API and cron.

## Deploy

Requires Node 20+.

```sh
npm install
npx wrangler login
npx wrangler d1 create sintonia      # copy the database_id into wrangler.toml
npm run db:migrate:remote
npx wrangler secret put CODE_SECRET  # paste 32+ random characters (see below)
npm run deploy
```

To generate a secret: `node -e "console.log(require('crypto').randomBytes(36).toString('base64url'))"`.

**Keep `CODE_SECRET` safe and never change it.** Every code's lookup id and encryption key are
derived from it. Changing it makes all existing codes unreadable. Losing it has the same effect.

The two rate-limit `namespace_id`s in `wrangler.toml` (7301, 7302) must be unique within your
Cloudflare account; change them if they collide with something else.

Local development: `.dev.vars` already holds a random local `CODE_SECRET` (it is gitignored).
Run `npm run db:migrate:local && npm run dev`, then open http://localhost:8787.

## Editing the kink list

Edit `public/data/kinks.json` and redeploy (the Worker bundles the file at deploy time).

- Each item: `id` (lowercase letters, digits, `_`), `category`, `label`, `hasRoles`.
- Optional `roles: { "give": "...", "receive": "..." }` on role items: the labels for each side,
  written from the rater's point of view, e.g. `"Dominar"` / `"Ser dominado(a)"`. Results show
  them as "Você: Dominar · Parceiro(a): Ser dominado(a)". Without it, "Fazer" / "Receber" is used.
- Optional `description`: shown as a tooltip (hover, keyboard focus or tap) in the test and results.
- Categories appear in the order they first show up in the file.
- **Bump `version`** whenever you change the list.
- **Never reuse or rename an `id`** for a different meaning. To change what an item means, or to
  switch `hasRoles`, give it a new id. Old codes keep working: comparisons only use ids that exist
  in the current list and in both answer sets, and role/single shape mismatches are skipped.
- `npm test` validates the file. A malformed list also makes the Worker fail at startup, so a bad
  edit fails the deploy instead of going live.

## Privacy and security

- **The database alone is useless.** Each row holds an HMAC of the code (not the code), the
  answers encrypted with AES-256-GCM under a key derived from the code + `CODE_SECRET`, an HMAC
  of code + deletion key, and expiry / uses left / list version / created_at. Without the secret
  you cannot link a row to a code. Without the code you cannot decrypt it. With both the database
  and the secret, an attacker would still have to brute-force the codes (31^8 ≈ 8.5 × 10^11),
  so keep the secret out of the repo and out of the dashboard notes.
- Ratings below the sharing minimum, and skipped items, are filtered out in the browser
  **and** again on the server, so they are never sent or stored.
- **Deletion key:** 10 characters, shown once when a code is created. Code + key delete the row
  immediately (`#/apagar`). The key alone does nothing.
- **Share link:** `https://<site>/#/comparar/XXXX-XXXX`. The part after `#` never reaches the
  server. The page moves the code into sessionStorage and removes it from the address bar and
  history.
- A comparison uses one credit from each code in a single SQL statement, and only when both
  codes are valid. A wrong partner code never uses up your own code. Codes are deleted as soon as
  their last use is spent; an hourly cron deletes expired ones.
- D1 keeps a 30-day point-in-time restore history (Time Travel), so deleted rows exist there for
  up to 30 days, still encrypted.
- Invalid, malformed, expired and used-up codes all get the same error.
- Per-IP limits use Cloudflare's rate-limiting binding: 10 lookups per minute (comparisons and
  deletions) and 5 new codes per minute. The counters live in Cloudflare's limiter, not in D1.
- In the Cloudflare dashboard, keep **Web Analytics** and **Workers Logs** off for this site. The
  CSP blocks injected beacons anyway, but logs would record IPs next to API calls.
- Results never include ratings, so the results screen has no "show only higher ratings" filter.
  To see stricter matches, compare again at a higher level; that uses another credit from each code.
- `public/privacidade.html` describes all of this for users. Fill in the controller name and
  contact, and have it reviewed before launch.
