// The agent hub's front door: checks the token, picks the space, and hands the request to that space's
// Durable Object (do.ts → hub.ts). No import of the Durable Object class here, so the tests run it in Node.

/** The Durable Object namespace as gate.ts needs it (structural: the tests pass a fake). */
export interface HubNamespace {
  idFromName(name: string): unknown;
  get(id: never): { fetch(request: Request): Promise<Response> };
}

export interface Env {
  HUB: HubNamespace;
  /** The shared secret every agent sends. Unset = the hub is locked (401 for everything). */
  AGENT_HUB_TOKEN?: string;
}

const AGENT = /^[A-Za-z0-9._:@/-]{1,64}$/;
const SPACE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_BODY = 4 * 1024 * 1024;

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

export async function gate(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain', ...HEADERS } });
  const token = presentedToken(request.headers.get('authorization'));
  const expected = env.AGENT_HUB_TOKEN ?? '';
  if (!expected || !token || !(await sameSecret(token, expected))) {
    return reply(401, { error: 'unauthorized', message: expected ? 'send Authorization: Bearer <AGENT_HUB_TOKEN>' : 'the hub has no token configured' }, { 'www-authenticate': 'Bearer realm="agent-hub", Basic realm="agent-hub"' });
  }
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BODY) return reply(413, { error: 'too_large', message: `the body is larger than ${MAX_BODY} bytes` });

  let path = url.pathname;
  let space = 'main';
  const s = /^\/s\/([^/]+)(\/.*)?$/.exec(path);
  if (s && s[1] !== undefined) {
    if (!SPACE.test(s[1])) return reply(400, { error: 'bad_space', message: 'space = a-z 0-9 -, up to 40 characters' });
    space = s[1];
    path = s[2] ?? '/';
  }
  const agent = request.headers.get('x-agent');
  if (agent !== null && !AGENT.test(agent)) return reply(400, { error: 'bad_agent', message: 'X-Agent = 1-64 of A-Z a-z 0-9 . _ : @ / -' });

  const headers = new Headers({ 'x-hub-space': space });
  if (agent) headers.set('x-hub-agent', agent);
  const idem = request.headers.get('idempotency-key');
  if (idem) headers.set('idempotency-key', idem);
  const stub = env.HUB.get(env.HUB.idFromName(space) as never);
  const res = await stub.fetch(new Request(`https://hub${path}${url.search}`, { method: request.method, headers, body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body }));
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(HEADERS)) out.headers.set(k, v);
  return out;
}
