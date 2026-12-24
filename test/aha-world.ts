/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// The complete server in memory: the real gate, the real Durable Object class (do.ts) on node:sqlite, the real app files.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import type { Io } from '../cli/types';
import { gate } from '../src/gate';

vi.doMock('cloudflare:workers', () => ({ DurableObject: class { constructor(readonly ctx: unknown, readonly env: unknown) {} } }));
const { AgentHub } = await import('../src/do');
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const appDir = join(dirname(fileURLToPath(import.meta.url)), '../app');

// Node wants `duplex` when a request passes the body of another one on; the Workers runtime does not.
const NodeRequest = globalThis.Request;
globalThis.Request = class extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input as never, init?.body instanceof ReadableStream ? ({ ...init, duplex: 'half' } as never) : (init as never));
  }
} as never;

export const HUB_PASSWORD = 'hub-password-of-the-tests';
export const PERSON_PASSWORD = 'person-password-of-the-tests';
export const ORIGIN = 'http://localhost:8787';

function storage(db: InstanceType<typeof DatabaseSync>) {
  let depth = 0;
  return {
    sql: { exec: (q: string, ...p: any[]) => { const rows = db.prepare(q).all(...p); return { toArray: () => rows }; } },
    transactionSync<T>(fn: () => T): T {
      const sp = `sp${depth++}`;
      db.exec(`SAVEPOINT ${sp}`);
      try {
        const out = fn();
        db.exec(`RELEASE ${sp}`);
        return out;
      } catch (e) {
        db.exec(`ROLLBACK TO ${sp}`);
        db.exec(`RELEASE ${sp}`);
        throw e;
      } finally {
        depth--;
      }
    },
  };
}

export function world(o: { env?: Record<string, unknown> } = {}) {
  const spaces = new Map<string, { fetch(r: Request): Promise<Response> }>();
  const dbs = new Map<string, InstanceType<typeof DatabaseSync>>();
  const env: any = {
    AGENT_HUB_TOKEN: HUB_PASSWORD,
    AHA_PERSON_PASSWORD: PERSON_PASSWORD,
    HUB: {
      idFromName: (n: string) => n,
      get: (id: never) => {
        if (!spaces.has(id)) {
          dbs.set(id, new DatabaseSync(':memory:'));
          spaces.set(id, new AgentHub({ storage: storage(dbs.get(id)!) } as never, {} as never) as never);
        }
        return spaces.get(id)!;
      },
    },
    ASSETS: { fetch: async (r: Request) => {
      const f = join(appDir, new URL(r.url).pathname);
      const type = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css' }[f.split('.').at(-1)!];
      return existsSync(f) ? new Response(readFileSync(f), { headers: { 'content-type': type ?? 'application/octet-stream' } }) : new Response('no', { status: 404 });
    } },
    ...o.env,
  };
  const raw = (path: string, init: RequestInit = {}) => gate(new Request(`${ORIGIN}${path}`, { redirect: 'manual', ...init }), env);
  /** A request of an agent, with the hub password. */
  const agent = async (method: string, path: string, body?: unknown, name = 'cloud-1') => {
    const r = await raw(path, { method, headers: { authorization: `Bearer ${HUB_PASSWORD}`, 'x-agent': name }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, j: (await r.json()) as any };
  };
  /** The person: signs in and keeps the cookie and the decision key as the app does. */
  const person = async (password = PERSON_PASSWORD) => {
    const s = await raw('/app/signin', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    const headers: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json', cookie: (s.headers.get('set-cookie') ?? '').split(';')[0]! };
    const api = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
      const r = await raw(`/app/api${path}`, { method, headers: { ...headers, ...extra }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
      return { status: r.status, j: (await r.json()) as any };
    };
    const unlock = async () => {
      const k = await api('POST', '/key', { password });
      if (k.status === 200) headers['x-aha-key'] = k.j.key;
      return k;
    };
    return { status: s.status, headers, api, unlock };
  };
  /** What `aha` needs to reach this server. */
  const io = (extra: Record<string, string | undefined> = {}): Partial<Io> => ({
    env: { AGENT_HUB_TOKEN: HUB_PASSWORD, AHA_URL: ORIGIN, AHA_AGENT: 'cloud-1', ...extra },
    fetch: (url, init) => gate(new Request(url, init), env),
  });
  return { env, raw, agent, person, io, db: (space: string) => dbs.get(space)! };
}
