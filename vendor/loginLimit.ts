// A limit on wrong passwords for the internal Basic-auth sites (hub #977, owner decision
// 2026-11-15: keep the shared password instead of Cloudflare Access, but stop guessing).
// Used by the standalone briefing Worker (./index.ts), the docs Worker
// (web/docs/worker/index.ts) and, through ./index.ts, the briefing.* host of the
// EnglishBright Worker. Always on: these Workers have no feature-flag table.
//
// Rule (per client = the visitor's IP from CF-Connecting-IP, an IPv6 address by its /64,
// stored only as a SHA-256 hash):
// - the first FREE_FAILS wrong passwords answer the normal 401;
// - each further wrong password locks the client for BASE_LOCK_S · 2^(n−1) seconds, at most
//   WINDOW_S (15 min), and answers 429 + Retry-After;
// - while locked EVERY request with credentials is a 429 (the password is not even checked),
//   so a lock is never longer than the window, also for the owner;
// - the count is forgotten WINDOW_S after the last wrong password, and a right password
//   (outside a lock) forgets it at once.
// A request without credentials (the browser's first visit) never counts. No client id
// (no CF-Connecting-IP: only tests / local calls, Cloudflare always sets it) = not limited.
// The store is a KV namespace when one is given, else the Cache API of the location;
// any store error lets the request through (fail open). The given password is never
// stored or logged.

/** The part of a KV namespace this needs (a real KVNamespace fits). */
export interface LimitKv {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete?(key: string): Promise<void>;
}

export const FREE_FAILS = 5;
export const BASE_LOCK_S = 30;
export const WINDOW_S = 15 * 60;

interface Record {
  /** Wrong passwords since the count was last forgotten. */
  fails: number;
  /** Epoch ms until which the client is locked (0 = not locked). */
  lockedUntil: number;
}

/** The lock (seconds) after the n-th wrong password: none for the first FREE_FAILS, then doubling up to the window. */
export function lockSeconds(fails: number): number {
  if (fails <= FREE_FAILS) return 0;
  return Math.min(WINDOW_S, BASE_LOCK_S * 2 ** Math.min(fails - FREE_FAILS - 1, 20));
}

const encoder = new TextEncoder();

/** The client's id: a hash of its IP (IPv6 by the /64 prefix), or null without one. */
export async function clientKey(request: Request, site: string): Promise<string | null> {
  const ip = request.headers.get('cf-connecting-ip')?.trim().toLowerCase();
  if (!ip || ip.length > 64) return null;
  let id = ip;
  if (ip.includes(':')) {
    // expand '::' so the first four groups are the /64 network
    const [head = '', tail = ''] = ip.split('::');
    const h = head ? head.split(':') : [];
    const t = ip.includes('::') ? (tail ? tail.split(':') : []) : [];
    const groups = ip.includes('::') ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
    id = groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(`${site}\n${id}`)));
  return `login-fail:${site}:${Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Reads / writes one record in KV or, without KV, the Cache API. */
/** The Workers default cache. The DOM `CacheStorage` type (used when the dashboard's typecheck reads this file) has no `default`. */
const edgeCache = (): Cache => (caches as unknown as { default: Cache }).default;

function storeFor(kv: LimitKv | undefined) {
  const url = (key: string) => `https://login-limit.internal/${encodeURIComponent(key)}`;
  return {
    async read(key: string): Promise<Record | null> {
      const raw = kv ? await kv.get(key) : await (await edgeCache().match(url(key)))?.text();
      if (!raw) return null;
      const value = JSON.parse(raw) as Partial<Record>;
      const fails = Number(value.fails);
      const lockedUntil = Number(value.lockedUntil);
      if (!Number.isFinite(fails) || fails < 0 || !Number.isFinite(lockedUntil)) return null;
      return { fails: Math.floor(fails), lockedUntil };
    },
    async write(key: string, value: Record): Promise<void> {
      const body = JSON.stringify(value);
      if (kv) return kv.put(key, body, { expirationTtl: WINDOW_S });
      await edgeCache().put(url(key), new Response(body, { headers: { 'Cache-Control': `max-age=${WINDOW_S}` } }));
    },
    async remove(key: string): Promise<void> {
      if (kv) return kv.delete ? kv.delete(key) : kv.put(key, JSON.stringify({ fails: 0, lockedUntil: 0 }), { expirationTtl: 60 });
      await edgeCache().delete(url(key));
    },
  };
}

const tooMany = (seconds: number) =>
  new Response('Terlalu banyak percobaan kata sandi. Coba lagi nanti.', {
    status: 429,
    headers: { 'Retry-After': String(Math.max(1, Math.ceil(seconds))), 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
  });

export interface LoginLimitOptions {
  /** Which site the count belongs to (briefing / docs): separate counts. */
  site: string;
  kv?: LimitKv;
  now?: () => number;
}

/**
 * Wraps a password check. `check()` runs only when the client is not locked; its result
 * decides the count. Returns a 429 response while locked (or when this wrong password locks
 * the client), else the check's boolean.
 */
export async function limitedCheck(request: Request, check: () => Promise<boolean>, options: LoginLimitOptions): Promise<boolean | Response> {
  const now = options.now ?? Date.now;
  let key: string | null = null;
  let record: Record | null = null;
  const store = storeFor(options.kv);
  try {
    key = await clientKey(request, options.site);
    if (key) record = await store.read(key);
  } catch (err) {
    console.warn(JSON.stringify({ event: 'login_limit_unavailable', site: options.site, error: err instanceof Error ? err.name : 'error' }));
    key = null;
  }
  if (record && record.lockedUntil > now()) return tooMany((record.lockedUntil - now()) / 1000);
  const ok = await check();
  if (!key) return ok;
  try {
    if (ok) {
      if (record) await store.remove(key);
      return true;
    }
    const fails = (record?.fails ?? 0) + 1;
    const lock = lockSeconds(fails);
    await store.write(key, { fails, lockedUntil: lock ? now() + lock * 1000 : 0 });
    if (lock) {
      console.warn(JSON.stringify({ event: 'login_limited', site: options.site, fails, lockSeconds: lock }));
      return tooMany(lock);
    }
  } catch (err) {
    console.warn(JSON.stringify({ event: 'login_limit_unavailable', site: options.site, error: err instanceof Error ? err.name : 'error' }));
  }
  return ok;
}
