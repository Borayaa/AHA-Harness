// The agent hub's front door: checks the token (every request, reads too: owner order 2026-12-18), picks the project (= one space), and hands the request to
// that space's Durable Object (do.ts → hub.ts). Projects: /p/<project>/… or the header X-Project; the list
// of projects is kept in a registry space of its own (REGISTRY). The old /s/<space>/… prefix still works. No import of the Durable Object class here, so the tests run it in Node.
import { limitedCheck, type LimitKv } from '../vendor/loginLimit.js';
import { agentAha, appGate, type Call } from './aha/web.ts';

/** The Durable Object namespace as gate.ts needs it (structural: the tests pass a fake). */
export interface HubNamespace {
  idFromName(name: string): unknown;
  get(id: never): { fetch(request: Request): Promise<Response> };
}

export interface Env {
  HUB: HubNamespace;
  /** The shared secret of EVERY request, reads too (owner order 2026-12-18; reads were public from 2026-12-12). Unset = nothing works (401). */
  AGENT_HUB_TOKEN?: string;
  /** Where wrong tokens are counted (optional KV; none = the Cache API of the location). */
  LOGIN_LIMIT?: LimitKv;
  /** The password of the person who approves and reviews (src/aha/web.ts). Never the hub password. */
  AHA_PERSON_PASSWORD?: string;
  /** The static files of the app at /app/. */
  ASSETS?: { fetch(request: Request): Promise<Response> };
}

const AGENT = /^[A-Za-z0-9._:@/-]{1,64}$/;
/** X-Env: the caller's environment (local, cloud, …). */
const ENV = /^[a-z0-9-]{1,32}$/;
const SPACE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_BODY = 4 * 1024 * 1024;

/** The space that holds the project list (its kv). Not a valid project id, so no project can reach it. */
export const REGISTRY = '_projects';
/** The project of every request that names none: the first project, which lives in the space "main". */
export const DEFAULT_PROJECT = 'englishbright';
const BUILTIN: Record<string, ProjectInfo> = { [DEFAULT_PROJECT]: { title: 'EnglishBright', description: 'The first project of the hub (space "main").' } };

export interface ProjectInfo { title: string; description?: string; repo?: string; archived?: boolean }

/** A project id → the space that holds it. The first project keeps its old space name. */
export const spaceOf = (project: string): string => (project === DEFAULT_PROJECT ? 'main' : project);

const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/** The body of PUT /v1/projects/<id> → a clean record, or the problem as text. */
export function projectInput(body: unknown): ProjectInfo | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'send {title, description?, repo?, archived?}';
  const b = body as Record<string, unknown>;
  const title = text(b.title, 80);
  if (!title) return 'title is required (1-80 characters)';
  const repo = text(b.repo, 200);
  if (repo && !/^https:\/\/[^\s]+$/.test(repo)) return 'repo must be an https:// address';
  const description = text(b.description, 500);
  return { title, ...(description ? { description } : {}), ...(repo ? { repo } : {}), ...(b.archived === true ? { archived: true } : {}) };
}

const HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
};

function reply(status: number, value: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...HEADERS, ...extra } });
}

/** The token from `Authorization: Bearer <t>` or Basic (any user, password = t). */
export function presentedToken(header: string | null): string | null {
  if (!header) return null;
  const bearer = /^Bearer\s+(.+)$/i.exec(header);
  if (bearer) return (bearer[1] ?? '').trim();
  const basic = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header.trim());
  if (!basic) return null;
  try {
    const decoded = atob(basic[1] ?? '');
    const i = decoded.indexOf(':');
    return i < 0 ? null : decoded.slice(i + 1);
  } catch {
    return null;
  }
}

/** Constant-time comparison of two strings through their SHA-256 digests. */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const u = new Uint8Array(x);
  const v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= (u[i] ?? 0) ^ (v[i] ?? 0);
  return diff === 0;
}

/** The registered projects (the first one is always there). */
async function projectList(env: Env): Promise<Record<string, ProjectInfo>> {
  const res = await env.HUB.get(env.HUB.idFromName(REGISTRY) as never).fetch(new Request('https://hub/v1/kv?prefix=project:&values=1', { headers: { 'x-hub-space': REGISTRY } }));
  const rows = res.ok ? (((await res.json()) as { keys?: { key: string; value: unknown }[] }).keys ?? []) : [];
  const out: Record<string, ProjectInfo> = { ...BUILTIN };
  for (const r of rows) if (r.value && typeof r.value === 'object') out[r.key.slice('project:'.length)] = r.value as ProjectInfo;
  return out;
}

export async function gate(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain', ...HEADERS } });
  /** A request to the space of a project, for the AHA app and its endpoints. */
  const aha: Call = (project, method, path, body, headers = {}) => env.HUB.get(env.HUB.idFromName(spaceOf(project)) as never)
    .fetch(new Request(`https://hub${path}`, { method, headers: { 'x-hub-space': spaceOf(project), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }));
  // People: the app has its own password. A browser that opens the address of the hub goes to the app.
  if (url.pathname === '/' && request.method === 'GET' && request.headers.get('sec-fetch-mode') === 'navigate') return new Response(null, { status: 302, headers: { location: '/app/', ...HEADERS } });
  if (url.pathname === '/app' || url.pathname.startsWith('/app/')) return appGate(request, env, { call: aha, projects: async () => Object.keys(await projectList(env)) });
  const token = presentedToken(request.headers.get('authorization'));
  const expected = env.AGENT_HUB_TOKEN ?? '';
  // Wrong tokens are limited per client (429 + Retry-After; the rule of the briefing and docs sites,
  // web/briefing/src/loginLimit.ts). The hub holds patches that agents apply, so guessing must stop.
  // A request without a token never counts. No KV here: the count is in the Cache API of the location.
  const ok = !expected || !token ? false : await limitedCheck(request, () => sameSecret(token, expected), { site: 'agent-hub', kv: env.LOGIN_LIMIT });
  if (ok instanceof Response) return ok;
  // Locked (owner order 2026-12-18): every request needs the password, reads too. The password is the only thing an
  // agent needs: the guide (GET /v1/guide) tells the rest. A browser gets the Basic prompt (any user name).
  if (!ok) {
    return reply(401, { error: 'unauthorized', message: expected ? 'The agent hub is locked. Send Authorization: Bearer <password> on every request (agents: the env var AGENT_HUB_TOKEN; a browser: any user name and the password). Ask the owner for the password. Then read GET /v1/guide.' : 'the hub has no token configured' }, { 'www-authenticate': 'Bearer realm="agent-hub", Basic realm="agent-hub"' });
  }
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BODY) return reply(413, { error: 'too_large', message: `the body is larger than ${MAX_BODY} bytes` });

  const agent = request.headers.get('x-agent');
  if (agent !== null && !AGENT.test(agent)) return reply(400, { error: 'bad_agent', message: 'X-Agent = 1-64 of A-Z a-z 0-9 . _ : @ / -' });
  // Messages to person:<id> are for a person. No agent may read them away or write as that person.
  // "aha" is the server itself: it sends the decisions of the person.
  if (agent && (agent.startsWith('person:') || agent === 'aha')) return reply(400, { error: 'bad_agent', message: 'X-Agent must not be "aha" or start with "person:": these names are for the server and for people' });
  const envName = request.headers.get('x-env');
  if (envName !== null && !ENV.test(envName)) return reply(400, { error: 'bad_env', message: 'X-Env = 1-32 of a-z 0-9 -' });
  const call = (space: string, method: string, path: string, body?: unknown): Promise<Response> => {
    const h = new Headers({ 'x-hub-space': space });
    if (agent) h.set('x-hub-agent', agent);
    return env.HUB.get(env.HUB.idFromName(space) as never).fetch(new Request(`https://hub${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }));
  };
  const projects = () => projectList(env);

  let path = url.pathname;
  let space = 'main';
  // The project list: not inside any project.
  const pr = /^\/v1\/projects(?:\/([^/]+))?$/.exec(path);
  if (pr) {
    const id = pr[1];
    if (id === undefined && request.method === 'GET') {
      const all = await projects();
      const list = await Promise.all(Object.entries(all).map(async ([pid, info]) => {
        const st = await call(spaceOf(pid), 'GET', '/v1/stats').then((r) => (r.ok ? (r.json() as Promise<Record<string, unknown>>) : null)).catch(() => null);
        return { id: pid, ...info, path: `/p/${pid}`, tasks: st?.by_state ?? {}, open: st?.open ?? 0, agents_alive: st?.agents_alive ?? 0 };
      }));
      return reply(200, { projects: list, default: DEFAULT_PROJECT });
    }
    if (id !== undefined && !SPACE.test(id)) return reply(400, { error: 'bad_project', message: 'project = a-z 0-9 -, up to 40 characters' });
    if (id !== undefined && request.method === 'GET') {
      const info = (await projects())[id];
      return info ? reply(200, { id, ...info, path: `/p/${id}` }) : reply(404, { error: 'unknown_project', message: `no project ${id} — GET /v1/projects lists them` });
    }
    if (id !== undefined && request.method === 'PUT') {
      if (!agent) return reply(400, { error: 'agent_required', message: 'send X-Agent on every write' });
      if (id === 'main') return reply(409, { error: 'reserved', message: `"main" is the space of the project ${DEFAULT_PROJECT}` });
      const input = projectInput(await request.json().catch(() => null));
      if (typeof input === 'string') return reply(422, { error: 'bad_project', message: input });
      const existed = id in (await projects());
      const res = await call(REGISTRY, 'PUT', `/v1/kv/project:${id}`, { value: input });
      if (!res.ok) return reply(502, { error: 'registry_failed', message: 'the project list could not be written' });
      return reply(existed ? 200 : 201, { id, ...input, path: `/p/${id}`, created: !existed });
    }
    return reply(405, { error: 'method_not_allowed', message: 'GET /v1/projects, GET|PUT /v1/projects/<id>' });
  }
  // A project: /p/<project>/… or the header X-Project. It must be in the list (a typing error makes no new project).
  const p = /^\/p\/([^/]+)(\/.*)?$/.exec(path);
  const named = p?.[1] ?? request.headers.get('x-project') ?? undefined;
  if (p) path = p[2] ?? '/';
  if (named !== undefined) {
    if (!SPACE.test(named)) return reply(400, { error: 'bad_project', message: 'project = a-z 0-9 -, up to 40 characters' });
    if (named !== DEFAULT_PROJECT && !Object.hasOwn(await projects(), named)) {
      return reply(404, { error: 'unknown_project', message: `no project ${named} — GET /v1/projects lists them; PUT /v1/projects/${named} {"title": "…"} makes it` });
    }
    space = spaceOf(named);
  }
  const s = p ? null : /^\/s\/([^/]+)(\/.*)?$/.exec(path);
  if (s && s[1] !== undefined) {
    if (!SPACE.test(s[1])) return reply(400, { error: 'bad_space', message: 'space = a-z 0-9 -, up to 40 characters' });
    space = s[1];
    path = s[2] ?? '/';
  }

  if (path === '/v1/aha' || path.startsWith('/v1/aha/')) return agentAha(request, env, aha, async () => Object.keys(await projects()), { path, search: url.search, project: space === 'main' ? DEFAULT_PROJECT : space, agent });

  const headers = new Headers({ 'x-hub-space': space });
  if (agent) headers.set('x-hub-agent', agent);
  if (envName) headers.set('x-hub-env', envName);
  const idem = request.headers.get('idempotency-key');
  if (idem) headers.set('idempotency-key', idem);
  const stub = env.HUB.get(env.HUB.idFromName(space) as never);
  const project = space === 'main' ? DEFAULT_PROJECT : space;
  headers.set('x-hub-project', project);
  const res = await stub.fetch(new Request(`https://hub${path}${url.search}`, { method: request.method, headers, body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body }));
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(HEADERS)) out.headers.set(k, v);
  out.headers.set('x-hub-project', project);
  return out;
}
