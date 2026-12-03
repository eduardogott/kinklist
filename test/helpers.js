import { SELF } from "cloudflare:test";

export const ORIGIN = "https://kinklist.test";

// The rate limiters are real in tests. Each request gets its own fake IP unless
// a test sets one, so only the rate-limit test runs into them.
let ipCounter = 0;
export const freshIp = () => `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

export async function post(path, body, headers = {}) {
  const res = await SELF.fetch(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "cf-connecting-ip": freshIp(), ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

export async function createCode(ratings, overrides = {}) {
  return post("/api/codes", { ratings, minShare: 2, expiryDays: 7, maxUses: 3, ...overrides });
}
