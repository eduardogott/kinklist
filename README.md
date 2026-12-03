# KinkList

An anonymous kink compatibility matcher for two adults. Each person rates a list on a 1–6 scale
(or skips items), and the result shows only the items both rated at or above the chosen level,
plus a "maybe" section. The UI is in Portuguese (default) and English.

Two ways to use it:

- **Live session:** one person creates a session and sends the code or link. Both answer at the
  same time on their own devices, see each other's progress, and both see the result when both
  have finished. Either can change the level freely or end the session (which deletes it).
- **Share code:** answer at your own pace, get a code, and compare it with someone else's code
  later. Each comparison uses one of the code's uses.

## Layout

```
public/                 static site (served as-is)
  index.html            all screens; app.js switches between them (#/ao-vivo, #/teste, #/comparar, ...)
  app.js                frontend logic (ES module), localStorage autosave
  live-client.js        WebSocket client for live sessions (reconnects on its own)
  i18n/                 interface text: pt-BR.js (main), en.js, index.js (language list)
  data/kinks.json       THE kink list (Portuguese text), also bundled into the Worker
  data/kinks.en.json    English text for the list
  shared/               code used by both the browser and the Worker
    codes.js            code / key / token generation and normalization
    match.js            validation and matching rules
  privacidade.html      privacy policy (pt-BR); privacy.html is the English version
  _headers              CSP and other security headers for static files
src/
  worker.js             API (/api/codes, /api/compare, /api/delete, /api/live*) + hourly cron purge
  live.js               LiveSession Durable Object: one per live session
  crypto.js             code hashing, answer encryption, deletion-key hashing
scripts/deploy.mjs      one-step deploy (D1, migrations, secret, Worker)
migrations/             D1 schema
test/                   vitest tests that run inside the Workers runtime (npm test)
.github/workflows/      CI (tests) and Deploy (tests, then deploy to Cloudflare)
```

This is a single Cloudflare **Worker with static assets** rather than Pages + Pages Functions,
because Pages Functions can't run Cron Triggers or define Durable Objects. One deploy ships the
site, the API, the live sessions and the cron.

## Deploy with GitHub Actions (recommended)

Every push to `main` runs the tests and, if they pass, deploys. You can also run it by hand:
**Actions → Deploy → Run workflow**. The deploy creates the D1 database if it doesn't exist,
applies migrations, uploads `CODE_SECRET` on the first deploy, and deploys the Worker.

One-time setup, in the GitHub repository: **Settings → Secrets and variables → Actions → New
repository secret**:

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare dashboard → Workers & Pages → Account ID (right side) |
| `CLOUDFLARE_API_TOKEN` | Cloudflare dashboard → My Profile → API Tokens → Create Token → template **Edit Cloudflare Workers**, then add the permission **Account → D1 → Edit** |
| `CODE_SECRET` | 32+ random characters: `node -e "console.log(require('crypto').randomBytes(36).toString('base64url'))"` |

If your Cloudflare account has never used Workers, open **Workers & Pages** in the dashboard once
so it creates your `workers.dev` subdomain. The site will be at
`https://kinklist.<your-subdomain>.workers.dev`; add a custom domain in the dashboard if you want.

**Keep `CODE_SECRET` safe and never change it.** Every code's lookup id and encryption key are
derived from it. Changing it makes all existing codes and live sessions unreadable, and losing it
has the same effect. The deploy only uploads it when the Worker doesn't have it yet, so changing
the GitHub secret later does nothing; keep it there as your backup.

The three rate-limit `namespace_id`s in `wrangler.toml` (7301, 7302, 7303) must be unique within
your Cloudflare account; change them if they collide with something else.

### Deploy from your computer

```sh
npm ci
npx wrangler login
CODE_SECRET=... npm run deploy   # CODE_SECRET is only needed the first time
```

## Local development

Requires Node 20+.

```sh
npm ci
echo "CODE_SECRET=$(node -e "console.log(require('crypto').randomBytes(36).toString('base64url'))")" > .dev.vars
npm run db:migrate:local
npm run dev          # http://localhost:8787
npm test             # all tests, inside the Workers runtime
npm run check        # bundles the Worker without deploying
```

`.dev.vars` is gitignored. To try a live session locally, open the site in two different browser
profiles (or a normal and a private window).

## Editing the kink list

Edit `public/data/kinks.json` and push (the Worker bundles the file at deploy time).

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

**English text for the list** lives in `public/data/kinks.en.json`: `categories` maps each
Portuguese category name to its English name, and `items` maps each id to `label`, and optionally
`description` and `roles`. Anything missing falls back to Portuguese, but `npm test` currently
requires every item and category to be translated (see `test/i18n.test.js` to relax that). When
you add or rename a category, update its key here too.

## Translating the interface

All interface text is in `public/i18n/pt-BR.js`; `en.js` has the same keys in English. The HTML
has no text of its own: elements point to keys with `data-i18n`, `data-i18n-html` or
`data-i18n-attr`. Server errors come back as short codes (`invalid_code`, ...) and are shown from
the `errors` section.

To add a language, e.g. Spanish:

1. Copy `public/i18n/en.js` to `public/i18n/es.js` and translate the values.
2. Add it to `LANGUAGES` in `public/i18n/index.js` (with `list: "/data/kinks.es.json"` if you
   translate the list, and a `privacy` page).
3. Optionally add `public/data/kinks.es.json` in the same format as `kinks.en.json`.
4. Add it to `dictionaries` in `test/i18n.test.js`. `npm test` checks that it has exactly the
   same keys as `pt-BR.js` and a message for every server error.

Portuguese stays the default; the choice is remembered on the device.

## Privacy and security

- **The database alone is useless.** Each row holds an HMAC of the code (not the code), the
  answers encrypted with AES-256-GCM under a key derived from the code + `CODE_SECRET`, an HMAC
  of code + deletion key, and expiry / uses left / list version / created_at. Without the secret
  you cannot link a row to a code. Without the code you cannot decrypt it. With both the database
  and the secret, an attacker would still have to brute-force the codes (31^8 ≈ 8.5 × 10^11),
  so keep the secret out of the repo and out of the dashboard notes.
- **Live sessions** use the same scheme: the Durable Object is named by an HMAC of the session
  code, each seat by an HMAC of code + a random token the browser keeps, and each person's answers
  are encrypted under the session code. A session holds two seats at most, deletes itself 24 hours
  after creation (alarm), and either person can end it at once, which deletes everything.
- Ratings below the sharing minimum, and skipped items, are filtered out in the browser
  **and** again on the server, so they are never sent or stored.
- **The probing problem:** whoever compares with you can rate everything at 6 and see every item
  you shared, and by comparing at several levels, deduce your ratings. This is inherent to any
  matcher; the UI warns about it on the share-code screens and in the privacy section, the
  default number of uses is 1, and the sharing minimum lets people limit what can be found out.
- **Deletion key:** 10 characters, shown once when a code is created. Code + key delete the row
  immediately (`#/apagar`). The key alone does nothing.
- **Links:** `https://<site>/#/comparar/XXXX-XXXX` and `https://<site>/#/ao-vivo/XXXX-XXXX`. The
  part after `#` never reaches the server. The page moves the code out of the address bar and history.
- The live WebSocket URL carries the session code and seat token in its query string (browsers
  can't send headers on WebSocket upgrades). It is HTTPS-only and logs are off.
- A comparison uses one credit from each code in a single SQL statement, and only when both
  codes are valid. A wrong partner code never uses up your own code. Codes are deleted as soon as
  their last use is spent; an hourly cron deletes expired ones.
- D1 and Durable Object storage keep a 30-day point-in-time restore history, so deleted data
  exists there for up to 30 days, still encrypted.
- Invalid, malformed, expired and used-up codes all get the same error.
- Per-IP limits use Cloudflare's rate-limiting binding: 10 lookups per minute (comparisons and
  deletions), 5 new codes or sessions per minute, 20 live connections per minute. The counters
  live in Cloudflare's limiter, not in D1.
- The API checks `Origin` on every POST and on WebSocket upgrades (against cross-site WebSocket
  hijacking).
- In the Cloudflare dashboard, keep **Web Analytics** and **Workers Logs** off for this site. The
  CSP blocks injected beacons anyway, but logs would record IPs next to API calls.
- `public/privacidade.html` and `public/privacy.html` describe all of this for users. Fill in the
  controller name and contact, and have it reviewed before launch.
