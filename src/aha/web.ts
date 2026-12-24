// The front door of the AHA app and of the AHA endpoints. gate.ts calls it.
//
//   /app/…      people. The hub password counts for nothing here (every agent has it, and a browser sends it to every
//               path). The proof is a session cookie, made only with AHA_PERSON_PASSWORD. A cookie can end in a file of
//               the browser that an agent can read. So the cookie alone cannot decide: a decision needs a second key,
//               which the server gives for 15 minutes after the password, and which only the memory of the page holds.
//   /v1/aha/…   agents, with the hub password. They submit and read. They never reach a /person/ path of the store.
import { limitedCheck, type LimitKv } from '../../vendor/loginLimit.js';
import { hex, isObj, sha256, utf8 } from './canon.ts';
import { AHA_SPACE, SESSION_MS, tokenHash } from './store.ts';

/** The one person of this system (A9). Each record holds the ID, so more people can follow later. */
export const PERSON = 'owner';
/** A shorter password counts as not set. */
export const MIN_PASSWORD = 12;
const COOKIE = '__Host-aha';
const MAX_APP_BODY = 100_000;

export interface AhaEnv {
  HUB: { idFromName(name: string): unknown; get(id: never): { fetch(request: Request): Promise<Response> } };
  AGENT_HUB_TOKEN?: string;
  /** The password of the person. Not set, too short or the same as the hub password = nobody can sign in or decide. */
  AHA_PERSON_PASSWORD?: string;
  LOGIN_LIMIT?: LimitKv;
  /** The static files of the app (wrangler.jsonc). The Worker runs first, so they are never public. */
  ASSETS?: { fetch(request: Request): Promise<Response> };
}
/** A request to the space of a project (gate.ts knows the names of the spaces). */
export type Call = (project: string, method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Response>;

const BASE = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  // "no-referrer" would make a browser send "Origin: null" with the sign-in form.
  'referrer-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};
const json = (status: number, value: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...BASE, ...extra } });

/** Only the files of the app run as code: not another path of this host, where the text of an agent can be. */
export const appCsp = (origin: string): string =>
  `default-src 'none'; script-src ${origin}/app/static/; style-src ${origin}/app/static/; connect-src ${origin}/app/api/; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`;

const random = (): string => hex(crypto.getRandomValues(new Uint8Array(32)));

/** The password of the person, or null when nobody can sign in. */
export function personPassword(env: AhaEnv): string | null {
  const p = env.AHA_PERSON_PASSWORD ?? '';
  return p.length >= MIN_PASSWORD && p !== (env.AGENT_HUB_TOKEN ?? '') ? p : null;
}

/** The stored name of a session. It depends on the password, so a new password ends every session. */
async function sessionHash(token: string, password: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', utf8(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, utf8(`aha-session\n${token}`)));
}
async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
function cookieToken(request: Request): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === COOKIE && v && /^[0-9a-f]{64}$/.test(v)) return v;
  }
  return null;
}

/** One request to the AHA store. `door` is ours: a caller never selects it. */
function store(env: AhaEnv, door: 'agent' | 'person' | 'door', method: string, path: string, o: { body?: unknown; project?: string; agent?: string | null; session?: string; key?: string } = {}): Promise<Response> {
  const h = new Headers({ 'x-hub-space': AHA_SPACE, 'x-hub-project': o.project ?? '' });
  if (o.agent) h.set('x-hub-agent', o.agent);
  if (o.session) h.set('x-aha-session', o.session);
  if (o.key) h.set('x-aha-key', o.key);
  return env.HUB.get(env.HUB.idFromName(AHA_SPACE) as never).fetch(new Request(`https://hub/${door}${path}`, { method, headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) }));
}

/** Gives the waiting messages to the hub of each project. A failed one stays and goes with the next write. */
async function deliver(env: AhaEnv, call: Call): Promise<void> {
  let messages: { id: number; key: string; project: string; recipient: string; body: string; data: unknown }[] = [];
  try {
    ({ messages } = (await (await store(env, 'door', 'GET', '/outbox')).json()) as { messages: typeof messages });
  } catch { /* the next write tries again */ }
  for (const m of messages) {
    try {
      // The key makes a second try harmless: the hub gives its first answer again. It is random, so no agent can use it first.
      const sent = await call(m.project, 'POST', '/v1/messages', { to: m.recipient, body: m.body, data: m.data }, { 'x-hub-agent': 'aha', 'idempotency-key': m.key });
      // A 4xx never gets better. The agent still finds the message in the state of its plan.
      if (sent.ok || (sent.status >= 400 && sent.status < 500)) await store(env, 'door', 'DELETE', '/outbox', { body: { id: m.id } });
      if (!sent.ok) console.warn(JSON.stringify({ event: 'aha_message_refused', status: sent.status }));
    } catch {
      console.warn(JSON.stringify({ event: 'aha_deliver_failed' }));
    }
  }
}

const clean = (res: Response): Response => {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(BASE)) out.headers.set(k, v);
  return out;
};

// ── Agents: /v1/aha/… ───────────────────────────────────────────────────────────────────────────────

/** gate.ts checked the hub password, the project and the agent name. `path` starts with /v1/aha. */
export async function agentAha(request: Request, env: AhaEnv, call: Call, projects: () => Promise<string[]>, o: { path: string; search: string; project: string; agent: string | null }): Promise<Response> {
  // A space that is not in the list of projects would give the person rows that nobody can open.
  if (!(await projects()).includes(o.project)) return json(404, { error: 'unknown_project', message: `There is no project ${o.project}. GET /v1/projects lists them.` });
  const path = o.path.slice('/v1/aha'.length);
  const write = request.method !== 'GET' && request.method !== 'HEAD';
  let body: unknown;
  if (write) {
    body = await request.json().catch(() => undefined);
    if (body === undefined) return json(400, { error: 'bad_json', message: 'The body is not valid JSON.' });
  }
  let res = await store(env, 'agent', request.method === 'HEAD' ? 'GET' : request.method, `${path}${o.search}`, { body, project: o.project, agent: o.agent });
  const build = /^\/plans\/([^/]+)\/build$/.exec(path);
  if (build && write && res.ok) res = await makeTasks(res, env, call, o);
  if (path === '/inbox' && res.ok) res = json(200, { ...((await res.json()) as object), ...(await personMessages(call, await projects())) });
  if (write) await deliver(env, call);
  return clean(res);
}

/** Makes one hub task for each system of an approved plan. A second start finds the same tasks (ext). */
async function makeTasks(res: Response, env: AhaEnv, call: Call, o: { project: string; agent: string | null }): Promise<Response> {
  const b = (await res.json()) as { plan: string; version: number; hash: string; tasks: { ext: string; title: string; context: string; data: object }[]; before: { id: number; system: string }[] };
  const agent = { 'x-hub-agent': o.agent ?? 'aha' };
  const made = await call(o.project, 'POST', '/v1/batch', { ops: b.tasks.map((t) => ({ method: 'POST', path: '/v1/items', body: t })) }, agent);
  if (!made.ok) return json(502, { error: 'tasks_failed', message: 'The plan is approved, but the hub did not make the tasks. Start the build again.' });
  const { results } = (await made.json()) as { results: { body: { id: number; state: string; context: string; existed?: boolean } }[] };
  // A newer approved version of the plan can change the text of a task that exists, or drop a system.
  const old = results.flatMap((r, i) => (r.body.existed && r.body.context !== b.tasks[i]!.context ? [{ method: 'PATCH', path: `/v1/items/${r.body.id}`, body: { title: b.tasks[i]!.title, context: b.tasks[i]!.context, data: b.tasks[i]!.data } }] : []));
  const dropped = b.before.filter((t) => !results.some((r) => r.body.id === t.id));
  for (const t of dropped) old.push({ method: 'PATCH', path: `/v1/items/${t.id}`, body: { title: `[dropped] ${b.plan}: ${t.system}`, context: `Version ${b.version} of the plan "${b.plan}" does not have this system any more. Do not build it.`, data: {} } });
  if (old.length && !(await call(o.project, 'POST', '/v1/batch', { ops: old }, agent)).ok) return json(502, { error: 'tasks_failed', message: 'The hub did not change the old tasks. Start the build again.' });
  const tasks = results.map((r, i) => ({ id: r.body.id, system: b.tasks[i]!.ext.split(':').at(-1), state: r.body.state, existed: r.body.existed === true }));
  await store(env, 'door', 'POST', '/tasks', { project: o.project, body: { plan: b.plan, hash: b.hash, tasks } });
  return json(200, { plan: b.plan, version: b.version, hash: b.hash, tasks, dropped });
}

// ── People: /app/… ──────────────────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** A path inside the app, and nothing else: after the sign-in the browser goes there. */
const nextPath = (v: unknown): string => (typeof v === 'string' && /^\/app\/[A-Za-z0-9/_-]*$/.test(v) && !v.includes('//') ? v : '/app/');

function signInPage(status: number, next: string, message: string, extra: Record<string, string> = {}): Response {
  const nonce = random();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · AHA</title><style nonce="${nonce}">
:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:light-dark(#f4f6f5,#101614);color:light-dark(#17211d,#e4ebe7)}
form{width:min(20rem,calc(100vw - 3rem))}h1{font-size:1.25rem;margin:0 0 .25rem}p{margin:0 0 1rem}label{display:block;font-weight:600}
input,button{font:inherit;box-sizing:border-box;width:100%;min-height:44px;border-radius:6px;padding:.5rem .75rem;margin-top:.5rem;border:1px solid light-dark(#7b8a83,#6d7d76);background:light-dark(#fff,#18211e);color:inherit}
button{background:light-dark(#0b5d4a,#7fd6bd);color:light-dark(#fff,#06231b);border-color:transparent;font-weight:600;cursor:pointer}:focus-visible{outline:3px solid light-dark(#c25e00,#ffb35c);outline-offset:2px}.bad{color:light-dark(#a3231b,#ff9d94)}</style></head>
<body><form method="post" action="/app/signin"><h1>AHA</h1><p>Approve plans and review code.</p>${message ? `<p class="bad" role="alert">${esc(message)}</p>` : ''}<input type="hidden" name="next" value="${esc(next)}"><label for="p">Your password</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus><button>Sign in</button></form></body></html>`;
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...BASE, 'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`, ...extra } });
}

/** The password check with its own limit for wrong passwords. null = right. */
async function wrongPassword(request: Request, env: AhaEnv, given: unknown): Promise<{ status: number; code: string; message: string; retry?: string } | null> {
  const expected = personPassword(env);
  if (!expected) return { status: 503, code: 'no_person', message: 'Nobody can sign in. The owner must set the secret AHA_PERSON_PASSWORD (12 characters or more, not the hub password).' };
  const right = typeof given === 'string' && given ? await limitedCheck(request, () => same(given, expected), { site: 'aha-person', kv: env.LOGIN_LIMIT }) : false;
  if (right instanceof Response) return { status: 429, code: 'too_many', message: 'Too many wrong passwords. Wait, then try again.', retry: right.headers.get('retry-after') ?? '30' };
  return right ? null : { status: 401, code: 'wrong_password', message: 'The password is wrong.' };
}

export async function appGate(request: Request, env: AhaEnv, o: { call: Call; projects: () => Promise<string[]> }): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === '/app') return new Response(null, { status: 302, headers: { location: '/app/', ...BASE } });
  const write = request.method !== 'GET' && request.method !== 'HEAD';
  // A page of another site cannot write here, also when the browser would send the cookie.
  if (write && request.headers.get('origin') !== url.origin) return json(403, { error: 'bad_origin', message: 'A write must come from the app itself.' });

  let body: Record<string, unknown> = {};
  const isJson = /^application\/json\b/i.test(request.headers.get('content-type') ?? '');
  if (write) {
    const raw = await request.text();
    if (raw.length > MAX_APP_BODY) return json(413, { error: 'too_large', message: 'The request is too large.' });
    try {
      const v: unknown = isJson ? JSON.parse(raw || '{}') : path === '/app/signin' ? Object.fromEntries(new URLSearchParams(raw)) : null;
      if (!isObj(v)) return json(415, { error: 'bad_body', message: 'Send JSON.' });
      body = v;
    } catch {
      return json(400, { error: 'bad_json', message: 'The body is not valid JSON.' });
    }
  }

  const password = personPassword(env);
  const token = cookieToken(request);
  const session = token && password ? await sessionHash(token, password) : undefined;

  // The app signs in again without a new page, so no written text is lost.
  if ((path === '/app/signin' || path === '/app/api/signin') && request.method === 'POST') {
    const next = nextPath(body.next);
    const wrong = await wrongPassword(request, env, body.password);
    if (wrong) {
      const retry: Record<string, string> = wrong.retry ? { 'retry-after': wrong.retry } : {};
      return isJson ? json(wrong.status, { error: wrong.code, message: wrong.message }, retry) : signInPage(wrong.status, next, wrong.message, retry);
    }
    const fresh = random();
    await store(env, 'door', 'POST', '/session', { session: await sessionHash(fresh, password!), body: { person: PERSON } });
    // No Max-Age: the browser forgets the cookie when it closes. The server ends the session after 12 hours.
    const cookie = { 'set-cookie': `${COOKIE}=${fresh}; Path=/; Secure; HttpOnly; SameSite=Strict` };
    return isJson ? json(200, { person: PERSON, hours: SESSION_MS / 3600_000 }, cookie) : new Response(null, { status: 303, headers: { location: next, ...BASE, ...cookie } });
  }
  const valid = session ? (await store(env, 'person', 'GET', '/session', { session })).ok : false;
  if (path === '/app/api/signout' && request.method === 'POST') {
    if (session) await store(env, 'door', 'DELETE', '/session', { session });
    return json(200, { ok: true }, { 'set-cookie': `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0` });
  }

  if (!valid) {
    if (path.startsWith('/app/api/') || path.startsWith('/app/static/') || write) return json(401, { error: 'sign_in', message: 'Sign in first.' });
    // A link from another site comes without the (Strict) cookie. One reload from our own page sends it.
    if (!token && request.headers.get('sec-fetch-site') === 'cross-site') return new Response('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0"><title>AHA</title>', { headers: { 'content-type': 'text/html; charset=utf-8', ...BASE, 'content-security-policy': "default-src 'none'; frame-ancestors 'none'" } });
    return signInPage(200, nextPath(path), password ? '' : 'Nobody can sign in yet. The owner must set the secret AHA_PERSON_PASSWORD.');
  }

  if (path.startsWith('/app/api/')) return appApi(request, env, o, { path: path.slice('/app/api'.length), search: url.search, body, session: session!, write });
  if (write) return json(405, { error: 'method_not_allowed', message: 'GET only.' });
  const file = path.startsWith('/app/static/') ? path.slice('/app/static'.length) : '/index.html';
  if (!/^\/[a-z0-9-]+\.(html|js|css)$/.test(file) || !env.ASSETS) return json(404, { error: 'not_found', message: 'There is no such file.' });
  const res = clean(await env.ASSETS.fetch(new Request(`${url.origin}${file}`)));
  res.headers.set('content-security-policy', appCsp(url.origin));
  return res;
}

/** R23: the unread hub messages to the person, of every project. */
async function personMessages(call: Call, projects: string[]): Promise<{ messages: object[]; more_messages: string[]; failed: string[] }> {
  const [failed, more]: [string[], string[]] = [[], []];
  const all = await Promise.all(projects.map(async (project) => {
    const m = await call(project, 'GET', `/v1/messages?unread=1&limit=500&to=person:${PERSON}`).catch(() => null);
    if (!m?.ok) { failed.push(project); return []; }
    const rows = ((await m.json()) as { messages: object[] }).messages;
    if (rows.length === 500) more.push(project);
    return rows.map((x) => ({ ...x, project }));
  }));
  return { messages: all.flat(), more_messages: more, failed };
}

async function appApi(request: Request, env: AhaEnv, o: { call: Call; projects: () => Promise<string[]> }, r: { path: string; search: string; body: Record<string, unknown>; session: string; write: boolean }): Promise<Response> {
  const { path, session, body } = r;
  if (path === '/key' && request.method === 'POST') {
    const wrong = await wrongPassword(request, env, body.password);
    if (wrong) return json(wrong.status, { error: wrong.code, message: wrong.message }, wrong.retry ? { 'retry-after': wrong.retry } : {});
    const key = random();
    const res = await store(env, 'door', 'POST', '/key', { session, key: await tokenHash(key) });
    return json(res.status, res.ok ? { key, ...((await res.json()) as object) } : await res.json());
  }
  if (path === '/inbox' && request.method === 'GET') {
    const res = await store(env, 'person', 'GET', '/inbox', { session });
    return json(res.status, { ...((await res.json()) as object), ...(await personMessages(o.call, await o.projects())) });
  }
  if (path === '/session' && request.method === 'GET') {
    const res = await store(env, 'person', 'GET', '/session', { session });
    return json(res.status, { ...((await res.json()) as object), projects: await o.projects() });
  }
  // /p/<project>/… : one project.
  const m = /^\/p\/([a-z0-9][a-z0-9-]{0,39})(\/.*)$/.exec(path);
  if (!m) return json(404, { error: 'not_found', message: 'There is no such address.' });
  const project = m[1]!;
  if (!(await o.projects()).includes(project)) return json(404, { error: 'unknown_project', message: 'There is no such project.' });
  if (m[2] === '/messages/read' && r.write) return clean(await o.call(project, 'POST', '/v1/messages/read', { ids: Array.isArray(body.ids) ? body.ids.slice(0, 500) : [] }, { 'x-hub-agent': `person:${PERSON}` }));
  const key = request.headers.get('x-aha-key');
  const res = await store(env, 'person', request.method, `${m[2]!}${r.search}`, { project, session, key: key ? await tokenHash(key) : undefined, body: r.write ? body : undefined });
  if (r.write) await deliver(env, o.call);
  return clean(res);
}
