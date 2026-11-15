// The Durable Object: one per space, SQLite storage, holds the Hub (hub.ts). The Worker (index.ts) has
// already checked the token and passes the caller's agent name + space in headers it set itself.
import { DurableObject } from 'cloudflare:workers';
import { Hub, type Db } from './hub.js';

export class AgentHub extends DurableObject {
  private hub: Hub;

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    const db: Db = {
      all: (q, ...p) => sql.exec(q, ...(p as (string | number | null | ArrayBuffer)[])).toArray() as Record<string, unknown>[],
      tx: (fn) => ctx.storage.transactionSync(fn),
    };
    this.hub = new Hub(db);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    let body: unknown;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const text = await request.text();
      if (text.trim()) {
        try {
          body = JSON.parse(text);
        } catch {
          return json(400, { error: 'bad_json', message: 'the body is not valid JSON' });
        }
      }
    }
    const idem = request.headers.get('idempotency-key');
    if (idem) url.searchParams.set('_idem', idem.slice(0, 200));
    const res = await this.hub.handle({
      method: request.method,
      path: url.pathname,
      query: url.searchParams,
      body,
      agent: request.headers.get('x-hub-agent'),
      env: request.headers.get('x-hub-env'),
      space: request.headers.get('x-hub-space') ?? 'main',
    });
    if (res.text !== undefined) return new Response(res.text, { status: res.status, headers: { 'content-type': res.contentType ?? 'text/plain; charset=utf-8' } });
    return json(res.status, res.json ?? null, url.searchParams.has('pretty'));
  }
}

function json(status: number, value: unknown, pretty = false): Response {
  return new Response(JSON.stringify(value, null, pretty ? 2 : undefined), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}
