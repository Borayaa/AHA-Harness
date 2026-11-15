// The agent hub's logic: a work tracker made for AI agents, not people (agent.blacksnake.my.id).
// One Hub = one "space" (the Worker keeps one Durable Object per space). Everything is plain JSON over
// HTTP; GET / (spec.ts) tells an agent the whole API.
//
// Storage is SQL through the small `Db` interface, so the same code runs on the Durable Object's
// SQLite (do.ts) and on node:sqlite in the tests. Every write runs in ONE transaction and appends
// events (the feed agents follow with GET /v1/events?since=…&wait=…).
//
// Why not Linear: free-form states, kinds and JSON data per item; atomic claims with leases and
// "claim the next ready item"; named locks and compare-and-set key/value for shared resources;
// agent-to-agent messages; long-poll events; batch transactions; a one-line-per-item output.

import { API_INDEX, GUIDE } from './spec.js';

export type Row = Record<string, unknown>;
export interface Db {
  /** Runs one statement; returns the rows (empty for writes without RETURNING). */
  all(sql: string, ...params: unknown[]): Row[];
  /** Runs fn in one transaction: a throw rolls everything back. */
  tx<T>(fn: () => T): T;
}

export interface HubRequest {
  method: string;
  /** Path below the space, starting with /v1 (or / for the index). */
  path: string;
  query: URLSearchParams;
  body: unknown;
  /** The calling agent (X-Agent header); null = anonymous, may only read. */
  agent: string | null;
  space: string;
  /** The caller's environment (X-Env header, checked by the gate); null / absent = not sent. */
  env?: string | null;
}

export interface HubResponse {
  status: number;
  json?: unknown;
  text?: string;
  contentType?: string;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const fail = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): never => {
  throw new HttpError(status, code, message, extra);
};

/** States that count as finished: they unblock dependants and leave "open" lists. */
/**
 * The pipeline (owner spec 2026-11-08): every task starts todo → a CODING agent attaches its code → coded →
 * an INTEGRATOR applies it to the whole codebase → integrated → a TEST agent tests the integrated behaviour →
 * done. cancelled = dropped. parked = kept for later (owner 2026-11-12: low-value tasks leave the queues; no role's
 * queue or claim-next offers a parked task; its code, if any, stays attached). The stage moves only through the
 * role actions (code / integrate / pass / reject / cancel / reopen / park / unpark), never by PATCH.
 */
export const STAGES = ['todo', 'coded', 'integrated', 'done', 'cancelled', 'parked'] as const;
export type Stage = (typeof STAGES)[number];
export const CLOSED_STATES = ['done', 'cancelled'] as const;
const CLOSED_SQL = CLOSED_STATES.map((s) => `'${s}'`).join(',');
/** A blocker no longer holds an integration back once it is integrated, done or cancelled. */
const RESOLVED_SQL = `'integrated','done','cancelled'`;
export const ROLES = ['coding', 'integrator', 'test'] as const;
export type Role = (typeof ROLES)[number];
/** The stage each role takes work from. */
export const QUEUE: Record<Role, Stage> = { coding: 'todo', integrator: 'coded', test: 'integrated' };
/** Integrators may register helper agents (parent → child) down to this depth (root = 0). */
export const MAX_INTEGRATOR_DEPTH = 3;
/** Largest attached content (a patch, a report): the Durable Object's SQLite keeps a value under 2 MB. */
export const ARTIFACT_MAX = 1_800_000;
export const LIMITS = {
  title: 500,
  body: 200_000,
  data: 100_000,
  labels: 50,
  label: 60,
  name: 64,
  list: 500,
  import: 1000,
  batch: 200,
  lease: 7 * 24 * 3600,
  wait: 25,
  message: 20_000,
  kvValue: 200_000,
};
const NAME = /^[A-Za-z0-9._:@/-]{1,64}$/;
const WORD = /^[a-z0-9][a-z0-9_.-]{0,39}$/;

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'task',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  context TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'todo',
  priority INTEGER NOT NULL DEFAULT 50,
  labels TEXT NOT NULL DEFAULT '[]',
  parent INTEGER,
  assignee TEXT,
  lease_until INTEGER,
  ext TEXT UNIQUE,
  data TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  updated_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER,
  scope TEXT NOT NULL DEFAULT '[]',
  rev INTEGER NOT NULL DEFAULT 0,
  claim_role TEXT,
  claim_root TEXT
);
CREATE INDEX IF NOT EXISTS items_state ON items(state, priority DESC, id);
CREATE INDEX IF NOT EXISTS items_updated ON items(updated_at);
CREATE INDEX IF NOT EXISTS items_parent ON items(parent);
CREATE INDEX IF NOT EXISTS items_assignee ON items(assignee);
CREATE TABLE IF NOT EXISTS deps (item INTEGER NOT NULL, blocked_by INTEGER NOT NULL, PRIMARY KEY (item, blocked_by));
CREATE INDEX IF NOT EXISTS deps_by ON deps(blocked_by);
CREATE TABLE IF NOT EXISTS comments (id INTEGER PRIMARY KEY AUTOINCREMENT, item INTEGER NOT NULL, agent TEXT, kind TEXT NOT NULL DEFAULT 'note', body TEXT NOT NULL, data TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS comments_item ON comments(item, id);
CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, agent TEXT, type TEXT NOT NULL, item INTEGER, data TEXT);
CREATE INDEX IF NOT EXISTS events_item ON events(item, seq);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, sender TEXT, recipient TEXT NOT NULL, item INTEGER, body TEXT NOT NULL, data TEXT, read_at INTEGER);
CREATE INDEX IF NOT EXISTS messages_to ON messages(recipient, id);
CREATE TABLE IF NOT EXISTS locks (name TEXT PRIMARY KEY, holder TEXT NOT NULL, until INTEGER NOT NULL, note TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, version INTEGER NOT NULL, updated_by TEXT, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS agents (name TEXT PRIMARY KEY, status TEXT, doing TEXT, item INTEGER, seen_at INTEGER NOT NULL, first_seen INTEGER NOT NULL, role TEXT, parent TEXT, root TEXT, depth INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS artifacts (id INTEGER PRIMARY KEY AUTOINCREMENT, item INTEGER NOT NULL, rev INTEGER NOT NULL, kind TEXT NOT NULL, agent TEXT, role TEXT, content TEXT, data TEXT, files TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS artifacts_item ON artifacts(item, id);
CREATE TABLE IF NOT EXISTS idem (key TEXT PRIMARY KEY, status INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS seqs (name TEXT PRIMARY KEY, value INTEGER NOT NULL, holder TEXT, env TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS seq_allocs (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, value INTEGER NOT NULL, holder TEXT, env TEXT, note TEXT, at INTEGER NOT NULL, UNIQUE (name, value));
CREATE TABLE IF NOT EXISTS lines (name TEXT PRIMARY KEY, branch TEXT NOT NULL, head TEXT NOT NULL, remote INTEGER NOT NULL DEFAULT 0, note TEXT, env TEXT, updated_by TEXT, updated_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS line_merges (id INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL, from_line TEXT NOT NULL, head TEXT NOT NULL, upto_art INTEGER NOT NULL, agent TEXT, env TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS line_merges_line ON line_merges(line, from_line, id);
`;

/**
 * Columns added after a space's database was first made. CREATE TABLE IF NOT EXISTS leaves an existing table as it
 * is, so the Hub adds each missing column with ALTER TABLE … ADD COLUMN (checked with PRAGMA table_info first). The
 * rows stay; a NULL env is read as the env the agent name implies (envFromName).
 */
export const UPGRADES: [table: string, column: string, type: string][] = [
  ['agents', 'env', 'TEXT'],
  ['events', 'env', 'TEXT'],
  ['messages', 'via', 'TEXT'],
];

/** An environment (local, cloud, …), a sequence name, a line name. */
const ENV_RE = /^[a-z0-9-]{1,32}$/;
const SLUG_RE = /^[a-z0-9-]{1,40}$/;
const HEX_RE = /^[0-9a-f]{7,64}$/;
/** An agent counts as active this long after its last write. */
export const ACTIVE_MS = 15 * 60 * 1000;
/** Bound of every list the environment endpoints answer. */
const ENV_LIST = 200;

/** The env an agent name implies: "cloud-…" → cloud, anything else → local. */
export const envFromName = (name: string | null | undefined): string => (name && name.toLowerCase().startsWith('cloud-') ? 'cloud' : 'local');
/** The same rule in SQL, for a column that holds an agent name. */
const envFromNameSql = (col: string) => `CASE WHEN ${col} LIKE 'cloud-%' THEN 'cloud' ELSE 'local' END`;
/** The env of an agents row (a NULL env comes from an older database). */
const AGENT_ENV_SQL = `COALESCE(env, ${envFromNameSql('name')})`;
/**
 * The newest integration of every integrated / done item, with its line. An integration without a line (older than
 * the lines) is on the line its agent's name implies.
 */
const INTEGRATIONS_SQL = `SELECT i.id AS item, i.title, i.state, a.id AS art, a.at, a.agent, json_extract(a.data, '$.commit') AS commit_sha,
    COALESCE(json_extract(a.data, '$.line'), ${envFromNameSql('a.agent')}) AS line
  FROM items i JOIN artifacts a ON a.id = (SELECT MAX(x.id) FROM artifacts x WHERE x.item = i.id AND x.kind = 'integration')
  WHERE i.state IN ('integrated', 'done')`;

const ITEM_COLS = 'id, kind, title, body, context, state, priority, labels, parent, assignee, lease_until, ext, data, version, created_by, updated_by, created_at, updated_at, closed_at, scope, rev, claim_role, claim_root';
const LIST_FIELDS = ['id', 'kind', 'title', 'state', 'priority', 'labels', 'parent', 'assignee', 'claim_role', 'claimed', 'lease_until', 'ext', 'rev', 'version', 'updated_at'];

const iso = (ms: unknown) => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const parseJson = (s: unknown, fallback: unknown) => {
  if (typeof s !== 'string') return fallback;
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** RFC 7386 JSON merge patch: null deletes a key, objects merge, anything else replaces. */
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (!isObj(patch)) return patch;
  const out: Record<string, unknown> = isObj(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

// ── Validation helpers ─────────────────────────────────────────────────────────────────────────────

function str(v: unknown, field: string, max: number, opts: { min?: number; re?: RegExp } = {}): string {
  if (typeof v !== 'string') fail(422, 'invalid', `${field} must be a string`, { field });
  const s = (v as string).trim();
  if (s.length < (opts.min ?? 0)) fail(422, 'invalid', `${field} is empty`, { field });
  if (s.length > max) fail(422, 'too_long', `${field} is longer than ${max}`, { field, max });
  if (opts.re && !opts.re.test(s)) fail(422, 'invalid', `${field} has a bad format (${opts.re})`, { field });
  return s;
}
function int(v: unknown, field: string, min: number, max: number): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) fail(422, 'invalid', `${field} must be an integer ${min}..${max}`, { field });
  return n as number;
}
function labelsOf(v: unknown): string[] {
  if (!Array.isArray(v)) fail(422, 'invalid', 'labels must be an array of strings', { field: 'labels' });
  const arr = v as unknown[];
  if (arr.length > LIMITS.labels) fail(422, 'too_long', `at most ${LIMITS.labels} labels`, { field: 'labels' });
  return [...new Set(arr.map((x) => str(x, 'label', LIMITS.label, { min: 1 })))].sort();
}
function dataOf(v: unknown, field = 'data'): Record<string, unknown> {
  if (!isObj(v)) fail(422, 'invalid', `${field} must be a JSON object`, { field });
  if (JSON.stringify(v).length > LIMITS.data) fail(422, 'too_long', `${field} is larger than ${LIMITS.data} bytes`, { field });
  return v as Record<string, unknown>;
}
const body = (b: unknown): Record<string, unknown> => (isObj(b) ? b : b === undefined || b === null ? {} : fail(400, 'bad_body', 'the body must be a JSON object'));
const truthy = (v: string | null) => v !== null && v !== '0' && v !== 'false' && v !== 'no';

// ── The hub ────────────────────────────────────────────────────────────────────────────────────────

export class Hub {
  private waiters = new Set<() => void>();
  /** The agent and the X-Env of the request being routed (routing is synchronous: no two requests mix). */
  private ctxAgent: string | null = null;
  private ctxEnv: string | null = null;

  constructor(
    private db: Db,
    private now: () => number = () => Date.now(),
  ) {
    for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) this.db.all(stmt);
    for (const [table, column, type] of UPGRADES) {
      const has = this.db.all(`PRAGMA table_info(${table})`).some((c) => c.name === column);
      if (!has) this.db.all(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  /** The env of an agent: its registration, else the request's X-Env, else what its name implies. */
  private envOf(agent: string | null): string | null {
    if (!agent) return this.ctxEnv;
    const row = this.db.all('SELECT env FROM agents WHERE name = ?', agent)[0];
    if (row && typeof row.env === 'string' && row.env) return row.env;
    return this.ctxEnv ?? envFromName(agent);
  }

  /** Wakes every long-poll waiting for events or messages. */
  private notify() {
    const w = [...this.waiters];
    this.waiters.clear();
    for (const f of w) f();
  }

  private waitForChange(seconds: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, seconds * 1000);
      this.waiters.add(done);
    });
  }

  async handle(req: HubRequest): Promise<HubResponse> {
    try {
      const wait = req.query.get('wait');
      let res = this.route(req);
      // Long-poll: an empty feed answer waits for the next write (or the timeout), then asks again. A write that the
      // filters leave out (env=, not_env=, not_agent=, …) does not end the wait: it waits on until the deadline.
      if (wait && req.method === 'GET' && /^\/v1\/(events|messages)$/.test(req.path)) {
        const secs = Math.min(LIMITS.wait, Math.max(0, Number(wait) || 0));
        const empty = (r: HubResponse) => {
          const j = r.json as { events?: unknown[]; messages?: unknown[] } | undefined;
          return r.status === 200 && !!j && (j.events ?? j.messages ?? []).length === 0;
        };
        const deadline = Date.now() + secs * 1000;
        while (secs > 0 && empty(res)) {
          const left = deadline - Date.now();
          if (left <= 0) break;
          await this.waitForChange(left / 1000);
          res = this.route(req);
        }
      }
      return res;
    } catch (e) {
      return this.errorResponse(e);
    }
  }

  private errorResponse(e: unknown): HubResponse {
    if (e instanceof HttpError) return { status: e.status, json: { error: e.code, message: e.message, ...e.extra } };
    const message = e instanceof Error ? e.message : String(e);
    if (/UNIQUE constraint failed: items\.ext/.test(message)) return { status: 409, json: { error: 'ext_taken', message: 'another item has this ext' } };
    console.error(JSON.stringify({ event: 'agent_hub_error', message }));
    return { status: 500, json: { error: 'internal', message: 'internal error' } };
  }

  private needAgent(req: HubRequest): string {
    if (!req.agent) fail(400, 'agent_required', 'writes need the header X-Agent: <your agent name>');
    return req.agent as string;
  }

  /** Appends one event; it records the env of the acting agent (or `env` when the caller knows it better). */
  private event(agent: string | null, type: string, item: number | null, data?: unknown, env?: string) {
    this.db.all('INSERT INTO events (at, agent, type, item, data, env) VALUES (?, ?, ?, ?, ?, ?)', this.now(), agent, type, item, data === undefined ? null : JSON.stringify(data), env ?? this.envOf(agent));
  }

  /** Writes run in one transaction (the writing agent counts as seen), then wake the long-polls. */
  private write<T>(fn: () => T): T {
    const out = this.db.tx(() => {
      const r = fn();
      if (this.ctxAgent) this.db.all('UPDATE agents SET seen_at = ? WHERE name = ?', this.now(), this.ctxAgent);
      return r;
    });
    this.notify();
    return out;
  }

  // ── Routing ──────────────────────────────────────────────────────────────────────────────────────
  route(req: HubRequest): HubResponse {
    const { method, path } = req;
    this.ctxAgent = req.agent;
    this.ctxEnv = req.env == null || req.env === '' ? null : str(req.env, 'X-Env', 32, { re: ENV_RE });
    const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
    if (seg.length === 0 || (seg.length === 1 && seg[0] === 'v1')) {
      if (method !== 'GET') fail(405, 'method', 'GET only');
      return { status: 200, json: { ...API_INDEX, project: req.space === 'main' ? 'englishbright' : req.space, space: req.space, you: req.agent } };
    }
    if (seg[0] !== 'v1') fail(404, 'not_found', 'every endpoint is under /v1 — GET / lists them');
    const [, a, b, c, d] = seg;
    const q = req.query;
    const key = `${method} ${a ?? ''}`;
    // Idempotency for POSTs: the same Idempotency-Key replays the first answer (24 h).
    const idem = method === 'POST' ? (q.get('_idem') ?? null) : null;
    if (idem) {
      const hit = this.db.all('SELECT status, body FROM idem WHERE key = ?', `${req.agent ?? ''}|${idem}`)[0];
      if (hit) return { status: Number(hit.status), json: parseJson(hit.body, null) };
    }
    const res = this.dispatch(req, seg, key, a, b, c, d, q);
    if (idem && res.status < 500) {
      this.db.all('INSERT OR REPLACE INTO idem (key, status, body, at) VALUES (?, ?, ?, ?)', `${req.agent ?? ''}|${idem}`, res.status, JSON.stringify(res.json ?? null), this.now());
      this.db.all('DELETE FROM idem WHERE at < ?', this.now() - 24 * 3600 * 1000);
    }
    return res;
  }

  private dispatch(req: HubRequest, seg: string[], key: string, _a?: string, b?: string, c?: string, d?: string, q = req.query): HubResponse {
    switch (true) {
      case key === 'GET guide':
        return { status: 200, text: GUIDE, contentType: 'text/markdown; charset=utf-8' };
      case key === 'GET items' && !b:
        return this.listItems(q);
      case key === 'POST items' && !b:
        return this.createItem(req);
      case key === 'GET items' && !!b && !c:
        return this.getItem(b!, q);
      case key === 'PATCH items' && !!b && !c:
        return this.patchItem(req, b!);
      case key === 'POST items' && !!b && c === 'code':
        return this.submitCode(req, b!);
      case key === 'POST items' && !!b && c === 'integrate':
        return this.integrate(req, b!);
      case key === 'POST items' && !!b && c === 'pass':
        return this.pass(req, b!);
      case key === 'POST items' && !!b && c === 'reject':
        return this.reject(req, b!);
      case key === 'POST items' && !!b && c === 'cancel':
        return this.cancelOrReopen(req, b!, 'cancelled');
      case key === 'POST items' && !!b && c === 'reopen':
        return this.cancelOrReopen(req, b!, 'todo');
      case key === 'POST items' && !!b && c === 'park':
        return this.park(req, b!);
      case key === 'POST items' && !!b && c === 'unpark':
        return this.unpark(req, b!);
      case key === 'GET items' && !!b && c === 'artifacts' && !d:
        return this.listArtifacts(b!);
      case key === 'GET items' && !!b && c === 'artifacts' && !!d:
        return this.getArtifact(b!, d!, q);
      case key === 'GET items' && !!b && c === 'brief':
        return this.brief(b!);
      case key === 'GET items' && !!b && c === 'patch':
        return this.getPatch(b!, q);
      case key === 'POST agents' && b === 'register':
        return this.registerAgent(req);
      case key === 'GET board':
        return this.board();
      case key === 'POST items' && !!b && c === 'claim':
        return this.claim(req, b!);
      case key === 'POST items' && !!b && c === 'release':
        return this.release(req, b!);
      case key === 'POST items' && !!b && c === 'heartbeat':
        return this.heartbeat(req, b!);
      case key === 'GET items' && !!b && c === 'comments':
        return this.listComments(b!, q);
      case key === 'POST items' && !!b && c === 'comments':
        return this.addComment(req, b!);
      case key === 'POST items' && !!b && c === 'deps':
        return this.addDeps(req, b!);
      case key === 'DELETE items' && !!b && c === 'deps' && !!d:
        return this.removeDep(req, b!, d!);
      case key === 'POST claim-next':
        return this.claimNext(req);
      case key === 'POST import':
        return this.importItems(req);
      case key === 'GET events':
        return this.events(q);
      case key === 'GET messages':
        return this.listMessages(req);
      case key === 'POST messages' && !b:
        return this.sendMessage(req);
      case key === 'POST messages' && b === 'read':
        return this.readMessages(req);
      case key === 'GET locks' && !b:
        return this.listLocks();
      case key === 'POST locks' && !!b:
        return this.acquireLock(req, seg.slice(2).join('/'));
      case key === 'DELETE locks' && !!b:
        return this.releaseLock(req, seg.slice(2).join('/'));
      case key === 'GET kv' && !b:
        return this.listKv(q);
      case key === 'GET kv' && !!b:
        return this.getKv(seg.slice(2).join('/'));
      case key === 'PUT kv' && !!b:
        return this.putKv(req, seg.slice(2).join('/'));
      case key === 'DELETE kv' && !!b:
        return this.deleteKv(req, seg.slice(2).join('/'));
      case key === 'GET agents':
        return this.listAgents(q);
      case key === 'POST agents' && b === 'heartbeat':
        return this.agentHeartbeat(req);
      case key === 'GET stats':
        return this.stats();
      case key === 'POST batch':
        return this.batch(req);
      case key === 'GET presence' && !b:
        return this.presence();
      case key === 'GET seq' && !b:
        return this.listSeqs();
      case key === 'POST seq' && !!b && c === 'next' && !d:
        return this.nextSeq(req, b!);
      case key === 'PUT seq' && !!b && !c:
        return this.raiseSeq(req, b!);
      case key === 'GET lines' && !b:
        return this.listLines();
      case key === 'PUT lines' && !!b && !c:
        return this.putLine(req, b!);
      case key === 'POST lines' && !!b && c === 'merge' && !d:
        return this.mergeLine(req, b!);
      case key === 'GET lines' && !!b && c === 'missing' && !d:
        return this.missingOn(b!);
      default:
        return fail(404, 'not_found', `no endpoint ${req.method} ${req.path} — GET / lists them`);
    }
  }

  // ── Items ────────────────────────────────────────────────────────────────────────────────────────

  /** `12`, `#12` or an ext ("linear:DEV-123") → the item row, else 404. */
  private find(ref: string): Row {
    const n = /^#?(\d{1,12})$/.exec(ref);
    const row = n ? this.db.all(`SELECT ${ITEM_COLS} FROM items WHERE id = ?`, Number(n[1]))[0] : this.db.all(`SELECT ${ITEM_COLS} FROM items WHERE ext = ?`, ref)[0];
    if (!row) fail(404, 'no_item', `no item ${ref}`);
    return row!;
  }

  private claimedNow(row: Row) {
    return row.assignee != null && (row.lease_until == null || Number(row.lease_until) > this.now());
  }

  private present(row: Row, fields?: Set<string> | null, extras: Record<string, unknown> = {}): Record<string, unknown> {
    const full: Record<string, unknown> = {
      id: row.id,
      kind: row.kind,
      title: row.title,
      body: row.body,
      context: row.context ?? '',
      state: row.state,
      priority: row.priority,
      labels: parseJson(row.labels, []),
      parent: row.parent ?? null,
      assignee: row.assignee ?? null,
      claim_role: this.claimedNow(row) ? (row.claim_role ?? null) : null,
      claimed: this.claimedNow(row),
      lease_until: iso(row.lease_until),
      scope: parseJson(row.scope, []),
      rev: row.rev ?? 0,
      ext: row.ext ?? null,
      data: parseJson(row.data, {}),
      version: row.version,
      created_by: row.created_by ?? null,
      updated_by: row.updated_by ?? null,
      created_at: iso(row.created_at),
      updated_at: iso(row.updated_at),
      closed_at: iso(row.closed_at),
      ...extras,
    };
    if (!fields) return full;
    return Object.fromEntries(Object.entries(full).filter(([k]) => fields.has(k)));
  }

  /** Blockers of an item; `holds` = it still keeps the item from being integrated. */
  private blockedBy(id: number): { id: number; state: string; holds: boolean }[] {
    return this.db
      .all(`SELECT i.id, i.state FROM deps d JOIN items i ON i.id = d.blocked_by WHERE d.item = ? ORDER BY i.id`, id)
      .map((r) => ({ id: Number(r.id), state: String(r.state), holds: !['integrated', 'done', 'cancelled'].includes(String(r.state)) }));
  }

  private listItems(q: URLSearchParams): HubResponse {
    const where: string[] = [];
    const p: unknown[] = [];
    const multi = (name: string, col: string) => {
      const vals = q.getAll(name).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
      if (!vals.length) return;
      const neg = vals.filter((v) => v.startsWith('-')).map((v) => v.slice(1));
      const pos = vals.filter((v) => !v.startsWith('-'));
      if (pos.length) {
        where.push(`${col} IN (${pos.map(() => '?').join(',')})`);
        p.push(...pos);
      }
      if (neg.length) {
        where.push(`${col} NOT IN (${neg.map(() => '?').join(',')})`);
        p.push(...neg);
      }
    };
    multi('state', 'state');
    multi('kind', 'kind');
    multi('ext', 'ext');
    for (const l of q.getAll('label').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean)) {
      const neg = l.startsWith('-');
      where.push(`${neg ? 'NOT ' : ''}EXISTS (SELECT 1 FROM json_each(items.labels) WHERE value = ?)`);
      p.push(neg ? l.slice(1) : l);
    }
    const assignee = q.get('assignee');
    if (assignee === 'none') { where.push(`(assignee IS NULL OR (lease_until IS NOT NULL AND lease_until <= ?))`); p.push(this.now()); }
    else if (assignee) { where.push(`assignee = ? AND (lease_until IS NULL OR lease_until > ?)`); p.push(assignee, this.now()); }
    const parent = q.get('parent');
    if (parent === 'none') where.push('parent IS NULL');
    else if (parent) { where.push('parent = ?'); p.push(Number(parent)); }
    if (truthy(q.get('open'))) where.push(`state NOT IN (${CLOSED_SQL})`);
    if (q.get('open') === '0' || q.get('open') === 'false') where.push(`state IN (${CLOSED_SQL})`);
    const role = q.get('for');
    if (role) {
      if (!(ROLES as readonly string[]).includes(role)) fail(422, 'invalid', `for = ${ROLES.join(' | ')}`);
      // That role's queue: items in its stage that nobody holds (integrator: every blocker resolved too).
      where.push(`state = ? AND (assignee IS NULL OR (lease_until IS NOT NULL AND lease_until <= ?))`);
      p.push(QUEUE[role as Role], this.now());
      if (role === 'integrator') where.push(`NOT EXISTS (SELECT 1 FROM deps d JOIN items b ON b.id = d.blocked_by WHERE d.item = items.id AND b.state NOT IN (${RESOLVED_SQL}))`);
    }
    const since = q.get('since');
    if (since) {
      const t = /^\d+$/.test(since) ? Number(since) : Date.parse(since);
      if (!Number.isFinite(t)) fail(422, 'invalid', 'since = ms epoch or ISO time');
      where.push('updated_at > ?'); p.push(t);
    }
    const term = q.get('q');
    if (term) {
      const like = `%${term.slice(0, 100).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      where.push(`(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' OR context LIKE ? ESCAPE '\\' OR ext LIKE ? ESCAPE '\\')`);
      p.push(like, like, like, like);
    }
    const order = { priority: 'priority DESC, id', id: 'id', '-id': 'id DESC', updated: 'updated_at DESC, id DESC', created: 'created_at DESC, id DESC' }[q.get('order') ?? 'priority'];
    if (!order) fail(422, 'invalid', 'order = priority | id | -id | updated | created');
    const limit = q.get('limit') ? int(q.get('limit'), 'limit', 1, LIMITS.list) : 100;
    const offset = q.get('cursor') ? int(q.get('cursor'), 'cursor', 0, 10_000_000) : 0;
    const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db.all(`SELECT ${ITEM_COLS} FROM items ${sqlWhere} ORDER BY ${order} LIMIT ? OFFSET ?`, ...p, limit + 1, offset);
    const total = Number(this.db.all(`SELECT COUNT(*) AS n FROM items ${sqlWhere}`, ...p)[0]!.n);
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    if (q.get('format') === 'lines') {
      // Compact: one item per line, tab-separated. Cheap for an agent to read.
      const lines = page.map((r) => [`#${r.id}`, r.state, `p${r.priority}`, this.claimedNow(r) ? `@${r.assignee}` : '-', r.kind, r.ext ?? '-', String(r.title).replace(/\s+/g, ' ')].join('\t'));
      const head = `# ${page.length} of ${total} items${more ? ` · next: cursor=${offset + limit}` : ''} · columns: id state priority assignee kind ext title`;
      return { status: 200, text: `${head}\n${lines.join('\n')}\n`, contentType: 'text/plain; charset=utf-8' };
    }
    const fieldsParam = q.get('fields');
    const fields = new Set(fieldsParam ? fieldsParam.split(',').map((s) => s.trim()) : LIST_FIELDS);
    return { status: 200, json: { items: page.map((r) => this.present(r, fields)), total, next: more ? String(offset + limit) : null } };
  }

  private getItem(ref: string, q: URLSearchParams): HubResponse {
    const row = this.find(ref);
    const id = Number(row.id);
    const include = new Set((q.get('include') ?? 'deps,children,comments').split(',').map((s) => s.trim()));
    const extras: Record<string, unknown> = {};
    if (include.has('deps')) {
      extras.blocked_by = this.blockedBy(id);
      extras.blocks = this.db.all('SELECT item AS id FROM deps WHERE blocked_by = ? ORDER BY item', id).map((r) => Number(r.id));
    }
    if (include.has('children')) extras.children = this.db.all('SELECT id, state, title FROM items WHERE parent = ? ORDER BY id', id);
    if (include.has('comments')) extras.comments = this.comments(id, 0, 200);
    if (include.has('events')) extras.events = this.db.all('SELECT seq, at, agent, env, type, data FROM events WHERE item = ? ORDER BY seq DESC LIMIT 100', id).map((e) => ({ ...e, at: iso(e.at), data: parseJson(e.data, null) }));
    extras.integration = this.integrationOf(id);
    return { status: 200, json: this.present(row, null, extras) };
  }

  /** The newest integration of an item: its line (inferred for an older one), commit, branch, agent, time; or null. */
  private integrationOf(id: number): { line: string; commit: string | null; branch: string | null; agent: string | null; at: string | null; artifact: number } | null {
    const a = this.db.all("SELECT id, agent, data, at FROM artifacts WHERE item = ? AND kind = 'integration' ORDER BY id DESC LIMIT 1", id)[0];
    if (!a) return null;
    const d = parseJson(a.data, {}) as Record<string, unknown>;
    return {
      line: typeof d.line === 'string' && d.line ? d.line : envFromName(a.agent as string | null),
      commit: typeof d.commit === 'string' ? d.commit : null,
      branch: typeof d.branch === 'string' ? d.branch : null,
      agent: (a.agent as string | null) ?? null,
      at: iso(a.at),
      artifact: Number(a.id),
    };
  }

  /** Reads the writable item fields from a body (create = all, patch = what is sent). */
  private itemFields(b: Record<string, unknown>, creating: boolean) {
    const f: Record<string, unknown> = {};
    if (creating || 'title' in b) f.title = str(b.title, 'title', LIMITS.title, { min: 1 });
    if ('body' in b) f.body = b.body === null ? '' : str(b.body, 'body', LIMITS.body);
    // Every task carries its context: what a coding agent needs to do it, and an integrator to judge the code.
    if (creating || 'context' in b) f.context = str(b.context, 'context', LIMITS.body, { min: 1 });
    if ('kind' in b) f.kind = str(b.kind, 'kind', 40, { re: WORD });
    if ('state' in b) {
      // The stage moves through the role actions only. A new item starts todo.
      if (!creating) fail(422, 'use_transition', 'state changes through the role actions: code, integrate, pass, reject, cancel, reopen');
      f.state = str(b.state, 'state', 40, { re: WORD });
      if (f.state !== 'todo') fail(422, 'invalid', 'a new item starts todo (POST /v1/import may set any stage)');
    }
    if ('assignee' in b) fail(422, 'use_claim', 'take an item with POST /v1/items/{ref}/claim (or claim-next)');
    if ('priority' in b) f.priority = int(b.priority, 'priority', 0, 100);
    if ('labels' in b) f.labels = labelsOf(b.labels);
    if ('ext' in b) f.ext = b.ext === null ? null : str(b.ext, 'ext', 200, { min: 1 });
    if ('parent' in b) f.parent = b.parent === null ? null : Number(this.find(String(b.parent)).id);
    return f;
  }

  private createItem(req: HubRequest): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    const f = this.itemFields(b, true);
    const data = 'data' in b ? dataOf(b.data) : {};
    const blockers = 'blocked_by' in b ? this.refsOf(b.blocked_by) : [];
    return this.write(() => {
      if (typeof f.ext === 'string') {
        const existing = this.db.all(`SELECT ${ITEM_COLS} FROM items WHERE ext = ?`, f.ext)[0];
        if (existing) return { status: 200, json: { ...this.present(existing), existed: true } };
      }
      const now = this.now();
      const state = 'todo';
      const row = this.db.all(
        `INSERT INTO items (kind, title, body, context, state, priority, labels, parent, ext, data, created_by, updated_by, created_at, updated_at, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${ITEM_COLS}`,
        f.kind ?? 'task',
        f.title,
        f.body ?? '',
        f.context,
        state,
        f.priority ?? 50,
        JSON.stringify(f.labels ?? []),
        f.parent ?? null,
        f.ext ?? null,
        JSON.stringify(data),
        agent,
        agent,
        now,
        now,
        null,
      )[0]!;
      const id = Number(row.id);
      for (const dep of blockers) this.linkDep(id, dep);
      this.event(agent, 'item.created', id, { title: row.title, kind: row.kind, state: row.state });
      return { status: 201, json: this.present(row, null, { blocked_by: this.blockedBy(id) }) };
    });
  }

  private refsOf(v: unknown): number[] {
    if (!Array.isArray(v)) fail(422, 'invalid', 'a list of item ids / exts is expected');
    return (v as unknown[]).map((r) => Number(this.find(String(r)).id));
  }

  private linkDep(id: number, dep: number) {
    if (id === dep) fail(422, 'dep_cycle', 'an item cannot block itself');
    // Refuse a cycle: dep must not (transitively) depend on id.
    const seen = new Set<number>([dep]);
    const stack = [dep];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const r of this.db.all('SELECT blocked_by FROM deps WHERE item = ?', cur)) {
        const nxt = Number(r.blocked_by);
        if (nxt === id) fail(422, 'dep_cycle', `#${dep} already depends on #${id}`);
        if (!seen.has(nxt)) { seen.add(nxt); stack.push(nxt); }
      }
    }
    this.db.all('INSERT OR IGNORE INTO deps (item, blocked_by) VALUES (?, ?)', id, dep);
  }

  private patchItem(req: HubRequest, ref: string): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    return this.write(() => {
      const row = this.find(ref);
      const id = Number(row.id);
      if ('if_version' in b && Number(b.if_version) !== Number(row.version)) fail(409, 'version_conflict', `the item is at version ${row.version}`, { current: this.present(row) });
      const f = this.itemFields(b, false);
      if ('parent' in f && f.parent === id) fail(422, 'invalid', 'an item cannot be its own parent');
      let labels = parseJson(row.labels, []) as string[];
      if ('labels' in f) labels = f.labels as string[];
      if ('labels_add' in b) labels = labelsOf([...labels, ...labelsOf(b.labels_add)]);
      if ('labels_remove' in b) {
        const rm = new Set(labelsOf(b.labels_remove));
        labels = labels.filter((l) => !rm.has(l));
      }
      let data = parseJson(row.data, {});
      if ('data' in b) data = dataOf(mergePatch(data, dataOf(b.data)));
      if ('data_replace' in b) data = dataOf(b.data_replace, 'data_replace');
      const next: Record<string, unknown> = {
        title: f.title ?? row.title,
        body: f.body ?? row.body,
        context:
          'context_append' in b
            ? `${String(f.context ?? row.context ?? '')}\n\n---\nAdded by ${agent} at ${iso(this.now())}:\n${str(b.context_append, 'context_append', LIMITS.body, { min: 1 })}`.slice(0, LIMITS.body)
            : (f.context ?? row.context),
        kind: f.kind ?? row.kind,
        state: row.state,
        priority: f.priority ?? row.priority,
        labels: JSON.stringify(labels),
        parent: 'parent' in f ? f.parent : row.parent,
        ext: 'ext' in f ? f.ext : row.ext,
        data: JSON.stringify(data),
        assignee: row.assignee,
        lease_until: row.lease_until,
      };
      const changed = Object.keys(next).filter((k) => (next[k] ?? null) !== (row[k] ?? null));
      const depAdd = 'blocked_by_add' in b ? this.refsOf(b.blocked_by_add) : [];
      const depRemove = 'blocked_by_remove' in b ? this.refsOf(b.blocked_by_remove) : [];
      for (const dep of depAdd) this.linkDep(id, dep);
      for (const dep of depRemove) this.db.all('DELETE FROM deps WHERE item = ? AND blocked_by = ?', id, dep);
      if (!changed.length && !depAdd.length && !depRemove.length) return { status: 200, json: { ...this.present(row), unchanged: true } };
      const wasClosed = (CLOSED_STATES as readonly string[]).includes(String(row.state));
      const isClosed = (CLOSED_STATES as readonly string[]).includes(String(next.state));
      const closedAt = isClosed ? (wasClosed ? row.closed_at : this.now()) : null;
      const updated = this.db.all(
        `UPDATE items SET title = ?, body = ?, context = ?, kind = ?, state = ?, priority = ?, labels = ?, parent = ?, ext = ?, data = ?, assignee = ?, lease_until = ?,
           closed_at = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? RETURNING ${ITEM_COLS}`,
        next.title,
        next.body,
        next.context,
        next.kind,
        next.state,
        next.priority,
        next.labels,
        next.parent ?? null,
        next.ext ?? null,
        next.data,
        next.assignee ?? null,
        next.lease_until ?? null,
        closedAt ?? null,
        agent,
        this.now(),
        id,
      )[0]!;
      const summary: Record<string, unknown> = {};
      for (const k of changed) summary[k] = k === 'body' ? '(changed)' : k === 'labels' || k === 'data' ? parseJson(next[k], null) : next[k];
      if (depAdd.length) summary.blocked_by_add = depAdd;
      if (depRemove.length) summary.blocked_by_remove = depRemove;
      this.event(agent, 'item.updated', id, summary);
      if (!wasClosed && isClosed) this.event(agent, 'item.closed', id, { state: next.state });
      return { status: 200, json: this.present(updated, null, { blocked_by: this.blockedBy(id) }) };
    });
  }

  private leaseOf(b: Record<string, unknown>): number | null {
    const s = 'lease_s' in b ? int(b.lease_s, 'lease_s', 0, LIMITS.lease) : 900;
    return s === 0 ? null : this.now() + s * 1000;
  }

  // ── Roles ────────────────────────────────────────────────────────────────────────────────────────

  /** The caller's registration; 403 unless registered (with one of `roles`, when given). */
  private needRole(req: HubRequest, roles?: readonly Role[]): { name: string; role: Role; root: string; depth: number } {
    const name = this.needAgent(req);
    const a = this.db.all('SELECT role, root, depth FROM agents WHERE name = ?', name)[0];
    if (!a || !a.role) fail(403, 'role_required', `register first: POST /v1/agents/register {"role": "${ROLES.join('|')}"}`);
    const role = String(a!.role) as Role;
    if (roles && !roles.includes(role)) fail(403, 'wrong_role', `this needs a ${roles.join(' or ')} agent; you are ${role}`, { role });
    return { name, role, root: String(a!.root ?? name), depth: Number(a!.depth ?? 0) };
  }

  private registerAgent(req: HubRequest): HubResponse {
    const name = this.needAgent(req);
    const b = body(req.body);
    const role = str(b.role, 'role', 20) as Role;
    if (!(ROLES as readonly string[]).includes(role)) fail(422, 'invalid', `role = ${ROLES.join(' | ')}`);
    const parentName = b.parent == null ? null : str(b.parent, 'parent', LIMITS.name, { re: NAME });
    // The env, in this order: the body, the X-Env header, the name ("cloud-…" = cloud), else local.
    const env = b.env == null ? (this.ctxEnv ?? envFromName(name)) : str(b.env, 'env', 32, { re: ENV_RE });
    return this.write(() => {
      let root = name;
      let depth = 0;
      if (parentName) {
        if (parentName === name) fail(422, 'invalid', 'an agent cannot be its own parent');
        const parent = this.db.all('SELECT role, root, depth FROM agents WHERE name = ?', parentName)[0];
        if (!parent || !parent.role) fail(422, 'no_parent', `${parentName} is not registered`);
        if (parent!.role !== 'integrator' || role !== 'integrator') fail(422, 'no_children', 'only an integrator registers helper agents, and they are integrators too');
        depth = Number(parent!.depth ?? 0) + 1;
        if (depth > MAX_INTEGRATOR_DEPTH) fail(422, 'too_deep', `helper depth ${depth} > ${MAX_INTEGRATOR_DEPTH}: do this level's work yourself`, { max: MAX_INTEGRATOR_DEPTH });
        root = String(parent!.root ?? parentName);
      }
      const cur = this.db.all('SELECT role, parent FROM agents WHERE name = ?', name)[0];
      if (cur?.role && (cur.role !== role || (cur.parent ?? null) !== parentName)) {
        const held = this.db.all('SELECT id FROM items WHERE assignee = ? AND (lease_until IS NULL OR lease_until > ?)', name, this.now());
        if (held.length) fail(409, 'busy', `release your items first (${held.map((r) => `#${r.id}`).join(', ')}) to change role or parent`);
      }
      const now = this.now();
      this.db.all(
        `INSERT INTO agents (name, status, seen_at, first_seen, role, parent, root, depth, env) VALUES (?, 'registered', ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET role = excluded.role, parent = excluded.parent, root = excluded.root, depth = excluded.depth, seen_at = excluded.seen_at, env = excluded.env`,
        name,
        now,
        now,
        role,
        parentName,
        root,
        depth,
        env,
      );
      this.event(name, 'agent.registered', null, { role, parent: parentName, depth, env }, env);
      return { status: 200, json: { name, role, parent: parentName, root, depth, env, takes: QUEUE[role] } };
    });
  }

  // ── Claims ───────────────────────────────────────────────────────────────────────────────────────

  /** Open integration claims of OTHER integrator families whose scope overlaps `scope`. */
  private scopeConflicts(scope: string[], root: string, exceptId: number) {
    const rows = this.db.all(
      `SELECT id, assignee, scope FROM items WHERE claim_role = 'integrator' AND assignee IS NOT NULL AND (lease_until IS NULL OR lease_until > ?)
         AND id <> ? AND (claim_root IS NULL OR claim_root <> ?)`,
      this.now(),
      exceptId,
      root,
    );
    return rows
      .map((r) => ({ item: Number(r.id), holder: String(r.assignee), files: scopesOverlap(scope, parseJson(r.scope, []) as string[]) }))
      .filter((c) => c.files.length);
  }

  /** Why `who` may not take `row` now, or null. */
  private claimBlocker(row: Row, who: { name: string; role: Role; root: string }): HttpError | null {
    const id = Number(row.id);
    if (row.state !== QUEUE[who.role]) return new HttpError(409, 'wrong_stage', `#${id} is ${row.state}; a ${who.role} agent takes ${QUEUE[who.role]} items`, { state: row.state });
    if (who.role === 'coding') {
      const other = this.db.all('SELECT id FROM items WHERE assignee = ? AND id <> ? AND (lease_until IS NULL OR lease_until > ?) LIMIT 1', who.name, id, this.now())[0];
      if (other) return new HttpError(409, 'one_task', `a coding agent holds one task at a time: finish or release #${other.id} first`, { holding: other.id });
    }
    if (who.role === 'integrator') {
      const holding = this.blockedBy(id).filter((d) => d.holds);
      if (holding.length) return new HttpError(409, 'blocked', `#${id} waits for ${holding.map((d) => `#${d.id} (${d.state})`).join(', ')}`, { blocked_by: holding });
      const conflicts = this.scopeConflicts(parseJson(row.scope, []) as string[], who.root, id);
      if (conflicts.length) return new HttpError(409, 'scope_conflict', `another integrator works on the same files: ${conflicts.map((c) => `#${c.item} (${c.holder})`).join(', ')}`, { conflicts });
    }
    return null;
  }

  private takeClaim(row: Row, who: { name: string; role: Role; root: string }, lease: number | null) {
    const updated = this.db.all(
      `UPDATE items SET assignee = ?, lease_until = ?, claim_role = ?, claim_root = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? RETURNING ${ITEM_COLS}`,
      who.name,
      lease,
      who.role,
      who.root,
      who.name,
      this.now(),
      row.id,
    )[0]!;
    this.event(who.name, 'item.claimed', Number(row.id), { role: who.role, lease_until: iso(updated.lease_until) });
    return updated;
  }

  private claim(req: HubRequest, ref: string): HubResponse {
    const who = this.needRole(req);
    const b = body(req.body);
    return this.write(() => {
      const row = this.find(ref);
      if (this.claimedNow(row) && row.assignee !== who.name && !b.force) {
        fail(409, 'claimed', `#${row.id} is held by ${row.assignee}`, { holder: row.assignee, lease_until: iso(row.lease_until) });
      }
      const why = this.claimBlocker(row, who);
      if (why) throw why;
      return { status: 200, json: this.present(this.takeClaim(row, who, this.leaseOf(b))) };
    });
  }

  private heartbeat(req: HubRequest, ref: string): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    return this.write(() => {
      const row = this.find(ref);
      if (row.assignee !== agent || !this.claimedNow(row)) fail(409, 'not_holder', `you do not hold #${row.id}`, { holder: this.claimedNow(row) ? row.assignee : null });
      const updated = this.db.all(`UPDATE items SET lease_until = ? WHERE id = ? RETURNING ${ITEM_COLS}`, this.leaseOf(b), row.id)[0]!;
      return { status: 200, json: this.present(updated) };
    });
  }

  /** Lets go of an item WITHOUT moving its stage (the stage moves through the role actions). */
  private release(req: HubRequest, ref: string): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    if ('state' in b) fail(422, 'use_transition', 'release keeps the stage; use code / integrate / pass / reject');
    return this.write(() => {
      const row = this.find(ref);
      if (this.claimedNow(row) && row.assignee !== agent && !b.force) fail(409, 'not_holder', `#${row.id} is held by ${row.assignee}`, { holder: row.assignee });
      const updated = this.dropClaim(Number(row.id), agent, row.state as Stage);
      this.event(agent, 'item.released', Number(row.id), {});
      if (typeof b.comment === 'string' && b.comment.trim()) this.insertComment(Number(row.id), agent, 'handoff', b.comment, null);
      return { status: 200, json: this.present(updated) };
    });
  }

  /** Clears the claim and sets the stage (closed_at follows), in the caller's transaction. */
  private dropClaim(id: number, agent: string, stage: Stage, extra: { scope?: string[]; rev?: number } = {}) {
    const closed = (CLOSED_STATES as readonly string[]).includes(stage);
    return this.db.all(
      `UPDATE items SET assignee = NULL, lease_until = NULL, claim_role = NULL, claim_root = NULL, state = ?,
         closed_at = CASE WHEN ? THEN COALESCE(closed_at, ?) ELSE NULL END, scope = COALESCE(?, scope), rev = COALESCE(?, rev),
         version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? RETURNING ${ITEM_COLS}`,
      stage,
      closed ? 1 : 0,
      this.now(),
      extra.scope ? JSON.stringify(extra.scope) : null,
      extra.rev ?? null,
      agent,
      this.now(),
      id,
    )[0]!;
  }

  private claimNext(req: HubRequest): HubResponse {
    const who = this.needRole(req);
    const b = body(req.body);
    return this.write(() => {
      const q = new URLSearchParams({ for: who.role, order: 'priority', limit: '500', fields: 'id' });
      for (const k of ['kind', 'label', 'q', 'parent'] as const) {
        const v = b[k];
        if (typeof v === 'string') q.set(k, v);
        else if (Array.isArray(v)) q.set(k, v.map(String).join(','));
      }
      if (who.role === 'coding') {
        const mine = this.db.all('SELECT id FROM items WHERE assignee = ? AND (lease_until IS NULL OR lease_until > ?) LIMIT 1', who.name, this.now())[0];
        if (mine) fail(409, 'one_task', `a coding agent holds one task at a time: finish or release #${mine.id} first`, { holding: mine.id });
      }
      const ids = (this.listItems(q).json as { items: { id: number }[] }).items.map((i) => i.id);
      let skipped = 0;
      for (const id of ids) {
        const row = this.find(String(id));
        if (this.claimBlocker(row, who)) {
          skipped++;
          continue;
        }
        return { status: 200, json: { item: this.present(this.takeClaim(row, who, this.leaseOf(b))), skipped } };
      }
      return { status: 200, json: { item: null, skipped, message: skipped ? `nothing free: ${skipped} candidates conflict with other integrators' scopes` : `no ${QUEUE[who.role]} item matches` } };
    });
  }

  // ── Stage actions ────────────────────────────────────────────────────────────────────────────────

  /** The row, after checking the caller may act on it now: right stage, and holder (or free when allowed). */
  private actionRow(ref: string, who: { name: string }, stages: readonly Stage[], mustHold: boolean): Row {
    const row = this.find(ref);
    if (!stages.includes(row.state as Stage)) fail(409, 'wrong_stage', `#${row.id} is ${row.state}; this needs ${stages.join(' or ')}`, { state: row.state });
    const held = this.claimedNow(row);
    if (held && row.assignee !== who.name) fail(409, 'claimed', `#${row.id} is held by ${row.assignee}`, { holder: row.assignee });
    if (mustHold && !held) fail(409, 'not_holder', `claim #${row.id} first (POST /v1/items/${row.id}/claim)`);
    return row;
  }

  private artifact(item: number, rev: number, kind: string, who: { name: string; role: Role }, content: string | null, data: Record<string, unknown>, files: string[] = []) {
    const row = this.db.all(
      'INSERT INTO artifacts (item, rev, kind, agent, role, content, data, files, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
      item,
      rev,
      kind,
      who.name,
      who.role,
      content,
      JSON.stringify(data),
      JSON.stringify(files),
      this.now(),
    )[0]!;
    return Number(row.id);
  }

  /** Coding agent: attaches the code (a patch, or a pushed branch + commit) → coded. Blockers are ignored. */
  private submitCode(req: HubRequest, ref: string): HubResponse {
    const who = this.needRole(req, ['coding']);
    const b = body(req.body);
    // Kept byte for byte (no trim): `git apply` needs the patch exactly as written, final newline included.
    if (b.patch != null && (typeof b.patch !== 'string' || !b.patch.trim())) fail(422, 'invalid', 'patch must be the git diff text', { field: 'patch' });
    if (typeof b.patch === 'string' && b.patch.length > ARTIFACT_MAX) fail(413, 'too_long', `patch is larger than ${ARTIFACT_MAX} bytes: attach a branch + commit instead`, { field: 'patch' });
    const patch = typeof b.patch === 'string' ? b.patch : null;
    const branch = b.branch == null ? null : str(b.branch, 'branch', 200, { min: 1 });
    const commit = b.commit == null ? null : str(b.commit, 'commit', 64, { min: 7, re: /^[0-9a-f]{7,64}$/ });
    const base = b.base == null ? null : str(b.base, 'base', 64, { min: 7, re: /^[0-9a-f]{7,64}$/ });
    const notes = b.notes == null ? null : str(b.notes, 'notes', LIMITS.message);
    if (!patch && !(branch && commit)) fail(422, 'no_code', 'attach the code: patch (git diff text, ≤ 1.8 MB) or branch + commit');
    const declared = Array.isArray(b.files) ? (b.files as unknown[]).map((f) => normalizePath(str(f, 'files[]', 500, { min: 1 }))) : [];
    const files = [...new Set([...(patch ? filesOfPatch(patch) : []), ...declared])].sort();
    if (!files.length) fail(422, 'no_files', 'name the files the code touches: they are the scope integrators check for conflicts (send files: [...])');
    return this.write(() => {
      const row = this.actionRow(ref, who, ['todo', 'parked'], false);
      const id = Number(row.id);
      const rev = Number(row.rev ?? 0) + 1;
      // A task parked while its coding agent worked: the code is stored, the task stays parked (unpark → coded).
      const next: Stage = row.state === 'parked' ? 'parked' : 'coded';
      const art = this.artifact(id, rev, 'code', who, patch, { branch, commit, base, notes, has_patch: !!patch, bytes: patch?.length ?? 0 }, files);
      if (notes) this.insertComment(id, who.name, 'result', notes, { artifact: art, rev });
      const updated = this.dropClaim(id, who.name, next, { scope: files, rev });
      this.event(who.name, 'item.coded', id, { rev, artifact: art, files: files.length, branch, commit });
      return { status: 200, json: { ...this.present(updated), artifact: art } };
    });
  }

  /** Integrator: the code is applied to the whole codebase (commit) → integrated. Blockers must be resolved. */
  private integrate(req: HubRequest, ref: string): HubResponse {
    const who = this.needRole(req, ['integrator']);
    const b = body(req.body);
    const commit = str(b.commit, 'commit', 64, { min: 7, re: /^[0-9a-f]{7,64}$/ });
    const branch = b.branch == null ? null : str(b.branch, 'branch', 200, { min: 1 });
    const notes = b.notes == null ? null : str(b.notes, 'notes', LIMITS.message);
    // The integration line (the integration branch of one environment); default = the integrator's env.
    const line = b.line == null ? null : str(b.line, 'line', 40, { re: SLUG_RE });
    return this.write(() => {
      const row = this.actionRow(ref, who, ['coded'], true);
      const id = Number(row.id);
      const holding = this.blockedBy(id).filter((d) => d.holds);
      if (holding.length) fail(409, 'blocked', `#${id} waits for ${holding.map((d) => `#${d.id} (${d.state})`).join(', ')}`, { blocked_by: holding });
      const onLine = line ?? this.envOf(who.name) ?? envFromName(who.name);
      const art = this.artifact(id, Number(row.rev ?? 0), 'integration', who, notes, { commit, branch, line: onLine }, parseJson(row.scope, []) as string[]);
      const updated = this.dropClaim(id, who.name, 'integrated');
      this.event(who.name, 'item.integrated', id, { commit, branch, line: onLine, artifact: art });
      return { status: 200, json: { ...this.present(updated), artifact: art, integration: this.integrationOf(id) } };
    });
  }

  /** Test agent: the integrated behaviour works → done (the report is kept). */
  private pass(req: HubRequest, ref: string): HubResponse {
    const who = this.needRole(req, ['test']);
    const b = body(req.body);
    const report = str(b.report, 'report', ARTIFACT_MAX, { min: 1 });
    const commit = b.commit == null ? null : str(b.commit, 'commit', 64, { min: 7, re: /^[0-9a-f]{7,64}$/ });
    return this.write(() => {
      const row = this.actionRow(ref, who, ['integrated'], true);
      const id = Number(row.id);
      const art = this.artifact(id, Number(row.rev ?? 0), 'test', who, report, { result: 'pass', commit });
      const updated = this.dropClaim(id, who.name, 'done');
      this.event(who.name, 'item.done', id, { artifact: art, commit });
      return { status: 200, json: { ...this.present(updated), artifact: art } };
    });
  }

  /**
   * Sends work back with a reason. Integrator: coded → todo (the code cannot be used). Test agent:
   * integrated → coded (the integration is wrong) or → todo (the code is wrong).
   */
  private reject(req: HubRequest, ref: string): HubResponse {
    const who = this.needRole(req, ['integrator', 'test']);
    const b = body(req.body);
    const reason = str(b.reason, 'reason', LIMITS.message, { min: 1 });
    const to = str(b.to ?? 'todo', 'to', 20) as Stage;
    const from: Stage = who.role === 'integrator' ? 'coded' : 'integrated';
    const allowed: Stage[] = who.role === 'integrator' ? ['todo'] : ['coded', 'todo'];
    if (!allowed.includes(to)) fail(422, 'invalid', `a ${who.role} agent sends ${from} work back to ${allowed.join(' or ')}`);
    return this.write(() => {
      const row = this.actionRow(ref, who, [from], true);
      const id = Number(row.id);
      const art = this.artifact(id, Number(row.rev ?? 0), who.role === 'test' ? 'test' : 'rejection', who, reason, { result: 'fail', from, to });
      this.insertComment(id, who.name, 'rejection', reason, { artifact: art, from, to });
      const updated = this.dropClaim(id, who.name, to);
      this.event(who.name, 'item.rejected', id, { from, to, artifact: art });
      return { status: 200, json: { ...this.present(updated), artifact: art } };
    });
  }

  /** Integrator: cancel an open item, or reopen a done / cancelled one (→ todo). */
  private cancelOrReopen(req: HubRequest, ref: string, to: 'cancelled' | 'todo'): HubResponse {
    const who = this.needRole(req, ['integrator']);
    const b = body(req.body);
    const reason = b.reason == null ? null : str(b.reason, 'reason', LIMITS.message, { min: 1 });
    return this.write(() => {
      const row = this.actionRow(ref, who, to === 'cancelled' ? ['todo', 'coded', 'integrated'] : ['done', 'cancelled'], false);
      const id = Number(row.id);
      if (reason) this.insertComment(id, who.name, to === 'cancelled' ? 'cancel' : 'reopen', reason, null);
      const updated = this.dropClaim(id, who.name, to);
      this.event(who.name, to === 'cancelled' ? 'item.cancelled' : 'item.reopened', id, { from: row.state });
      return { status: 200, json: this.present(updated) };
    });
  }

  /**
   * Integrator: todo / coded → parked ("later": the task adds little value now). It leaves every queue; a claim on it
   * ends; attached code stays. The reason is required: it is the record of why the task waits.
   */
  private park(req: HubRequest, ref: string): HubResponse {
    const who = this.needRole(req, ['integrator']);
    const reason = str(body(req.body).reason, 'reason', LIMITS.message, { min: 1 });
    return this.write(() => {
      // Not actionRow: a park also ends another agent's claim (that agent may still attach its code, see submitCode).
      const row = this.find(ref);
      if (row.state !== 'todo' && row.state !== 'coded') fail(409, 'wrong_stage', `#${row.id} is ${row.state}; this needs todo or coded`, { state: row.state });
      const id = Number(row.id);
      this.insertComment(id, who.name, 'park', reason, { from: row.state });
      const updated = this.dropClaim(id, who.name, 'parked');
      this.event(who.name, 'item.parked', id, { from: row.state });
      return { status: 200, json: this.present(updated) };
    });
  }

  /** Integrator: parked → coded when code is attached, else todo. */
  private unpark(req: HubRequest, ref: string): HubResponse {
    const who = this.needRole(req, ['integrator']);
    const b = body(req.body);
    const reason = b.reason == null ? null : str(b.reason, 'reason', LIMITS.message, { min: 1 });
    return this.write(() => {
      const row = this.actionRow(ref, who, ['parked'], false);
      const id = Number(row.id);
      const to: Stage = Number(row.rev ?? 0) > 0 ? 'coded' : 'todo';
      if (reason) this.insertComment(id, who.name, 'unpark', reason, null);
      const updated = this.dropClaim(id, who.name, to);
      this.event(who.name, 'item.unparked', id, { to });
      return { status: 200, json: this.present(updated) };
    });
  }

  // ── Artifacts (the attached code, integrations, test reports) ───────────────────────────────────

  private listArtifacts(ref: string): HubResponse {
    const id = Number(this.find(ref).id);
    const rows = this.db.all('SELECT id, rev, kind, agent, role, data, files, at, length(content) AS bytes FROM artifacts WHERE item = ? ORDER BY id', id);
    return { status: 200, json: { artifacts: rows.map((a) => ({ ...a, data: parseJson(a.data, {}), files: parseJson(a.files, []), at: iso(a.at), bytes: a.bytes ?? 0 })) } };
  }

  private getArtifact(ref: string, artifactId: string, q: URLSearchParams): HubResponse {
    const id = Number(this.find(ref).id);
    const a = this.db.all('SELECT id, rev, kind, agent, role, content, data, files, at FROM artifacts WHERE item = ? AND id = ?', id, Number(artifactId))[0];
    if (!a) fail(404, 'no_artifact', `#${id} has no artifact ${artifactId}`);
    if (truthy(q.get('raw'))) return { status: 200, text: String(a!.content ?? ''), contentType: 'text/plain; charset=utf-8' };
    return { status: 200, json: { ...a, data: parseJson(a!.data, {}), files: parseJson(a!.files, []), at: iso(a!.at) } };
  }

  /** The latest (or ?rev=) code as raw diff text — `curl … | git apply`. */
  private getPatch(ref: string, q: URLSearchParams): HubResponse {
    const id = Number(this.find(ref).id);
    const rev = q.get('rev') ? int(q.get('rev'), 'rev', 1, 1_000_000) : null;
    const a = this.db.all(`SELECT content, data, rev FROM artifacts WHERE item = ? AND kind = 'code' ${rev ? 'AND rev = ?' : ''} ORDER BY id DESC LIMIT 1`, ...(rev ? [id, rev] : [id]))[0];
    if (!a) fail(404, 'no_code', `#${id} has no code${rev ? ` at rev ${rev}` : ''}`);
    if (a!.content == null) fail(404, 'no_patch', `#${id} rev ${a!.rev} was attached as a branch, not a patch`, { ...(parseJson(a!.data, {}) as object) });
    return { status: 200, text: String(a!.content), contentType: 'text/x-diff; charset=utf-8' };
  }

  /** Everything an agent needs about one task, as one Markdown text: what to do, why, what came before. */
  private brief(ref: string): HubResponse {
    const row = this.find(ref);
    const id = Number(row.id);
    const out: string[] = [`# #${id} ${row.title}`, '', `- stage: ${row.state} · kind: ${row.kind} · priority: ${row.priority} · rev: ${row.rev ?? 0}${row.ext ? ` · ext: ${row.ext}` : ''}`];
    const labels = parseJson(row.labels, []) as string[];
    if (labels.length) out.push(`- labels: ${labels.join(', ')}`);
    if (this.claimedNow(row)) out.push(`- held by ${row.assignee} (${row.claim_role}) until ${iso(row.lease_until) ?? 'released'}`);
    const scope = parseJson(row.scope, []) as string[];
    if (scope.length) out.push(`- scope (files of the attached code): ${scope.join(', ')}`);
    const integ = this.integrationOf(id);
    if (integ) out.push(`- newest integration: line ${integ.line} at ${integ.commit ?? '?'}${integ.branch ? ` (${integ.branch})` : ''} — another line does not have this code until it merges line ${integ.line}`);
    out.push('', '## Context', '', String(row.context || '(none given)'));
    if (row.body) out.push('', '## Description', '', String(row.body));
    if (row.parent != null) {
      const p = this.db.all('SELECT id, title, state, context FROM items WHERE id = ?', row.parent)[0];
      if (p) out.push('', `## Parent #${p.id} ${p.title} (${p.state})`, '', String(p.context ?? '').slice(0, 2000));
    }
    const deps = this.blockedBy(id);
    if (deps.length) {
      out.push('', '## Blocked by (integration waits until each is integrated, done or cancelled)', '');
      for (const d of deps) {
        const t = this.db.all('SELECT title FROM items WHERE id = ?', d.id)[0];
        out.push(`- #${d.id} ${t?.title ?? ''} — ${d.state}${d.holds ? ' (holds)' : ''}`);
      }
    }
    const arts = this.db.all('SELECT id, rev, kind, agent, role, data, files, at, length(content) AS bytes FROM artifacts WHERE item = ? ORDER BY id', id);
    if (arts.length) {
      out.push('', '## History', '');
      for (const a of arts) {
        const d = parseJson(a.data, {}) as Record<string, unknown>;
        const what = a.kind === 'code' ? `code rev ${a.rev}${d.has_patch ? ` — patch ${a.bytes} bytes: GET /v1/items/${id}/patch?rev=${a.rev}` : ''}${d.branch ? ` — branch ${d.branch} @ ${d.commit}` : ''}` : a.kind === 'integration' ? `integrated at ${d.commit}${d.branch ? ` (${d.branch})` : ''} · line ${typeof d.line === 'string' && d.line ? d.line : envFromName(a.agent as string | null)}` : `${a.kind} ${d.result ?? ''}${d.to ? ` → ${d.to}` : ''}`;
        out.push(`- ${iso(a.at)} ${a.agent} (${a.role}): ${what} [artifact ${a.id}]`);
      }
    }
    const comments = this.comments(id, 0, 1000).slice(-20) as Record<string, unknown>[];
    if (comments.length) {
      out.push('', '## Latest comments', '');
      for (const c of comments) out.push(`- ${c.at} ${c.agent} [${c.kind}]: ${String(c.body).replace(/\s+/g, ' ').slice(0, 600)}`);
    }
    return { status: 200, text: `${out.join('\n')}\n`, contentType: 'text/markdown; charset=utf-8' };
  }

  // ── Board ────────────────────────────────────────────────────────────────────────────────────────

  private board(): HubResponse {
    const now = this.now();
    const stages = Object.fromEntries(STAGES.map((st) => [st, 0]));
    for (const r of this.db.all('SELECT state, COUNT(*) AS n FROM items GROUP BY state')) stages[String(r.state)] = Number(r.n);
    const queue = (role: Role) => (this.listItems(new URLSearchParams({ for: role, limit: '1', fields: 'id' })).json as { total: number }).total;
    const working = this.db
      .all(
        `SELECT i.id, i.title, i.state, i.assignee, i.claim_role, i.claim_root, i.lease_until, i.scope, COALESCE(ag.env, ${envFromNameSql('i.assignee')}) AS env
           FROM items i LEFT JOIN agents ag ON ag.name = i.assignee
          WHERE i.assignee IS NOT NULL AND (i.lease_until IS NULL OR i.lease_until > ?) ORDER BY i.claim_role, i.assignee`,
        now,
      )
      .map((r) => ({ item: r.id, title: r.title, state: r.state, agent: r.assignee, env: r.env, role: r.claim_role, root: r.claim_root, lease_until: iso(r.lease_until), ...(r.claim_role === 'integrator' ? { scope: parseJson(r.scope, []) } : {}) }));
    const agents = this.db
      .all(`SELECT name, role, parent, root, depth, ${AGENT_ENV_SQL} AS env, status, seen_at FROM agents WHERE role IS NOT NULL AND seen_at > ? ORDER BY role, root, depth, name`, now - 3600_000)
      .map((a) => ({ ...a, seen_at: iso(a.seen_at) }));
    // Per environment: agents active in the last 15 minutes and the items their agents hold now.
    const envs = new Map<string, { env: string; active: number; holding: number }>();
    const slot = (env: string) => envs.get(env) ?? envs.set(env, { env, active: 0, holding: 0 }).get(env)!;
    for (const r of this.db.all(`SELECT ${AGENT_ENV_SQL} AS env, COUNT(*) AS n FROM agents WHERE seen_at > ? GROUP BY 1`, now - ACTIVE_MS)) slot(String(r.env)).active = Number(r.n);
    for (const w of working) slot(String(w.env)).holding++;
    const envList = [...envs.values()].sort((x, y) => x.env.localeCompare(y.env)).slice(0, ENV_LIST);
    return { status: 200, json: { stages, queues: { coding: queue('coding'), integrator: queue('integrator'), test: queue('test') }, working, agents, envs: envList } };
  }

  // ── Environments: presence, sequences, lines ─────────────────────────────────────────────────────

  /** Who is online in which environment, and what each environment holds now. */
  private presence(): HubResponse {
    const now = this.now();
    type Env = { env: string; agents: Record<Role, number>; active: number; last_seen: number | null; holding: unknown[]; locks: unknown[]; line: unknown };
    const envs = new Map<string, Env>();
    const slot = (env: string): Env => envs.get(env) ?? envs.set(env, { env, agents: { coding: 0, integrator: 0, test: 0 }, active: 0, last_seen: null, holding: [], locks: [], line: null }).get(env)!;
    // Environments with an agent seen in the last 7 days.
    for (const a of this.db.all(`SELECT role, ${AGENT_ENV_SQL} AS env, seen_at FROM agents WHERE seen_at > ? ORDER BY seen_at DESC LIMIT 2000`, now - 7 * 24 * 3600_000)) {
      const e = slot(String(a.env));
      const seen = Number(a.seen_at);
      if (e.last_seen === null || seen > e.last_seen) e.last_seen = seen;
      if (seen > now - ACTIVE_MS) {
        e.active++;
        if (a.role && (ROLES as readonly string[]).includes(String(a.role))) e.agents[a.role as Role]++;
      }
    }
    const held = this.db.all(
      `SELECT i.id, i.title, i.claim_role, i.assignee, i.lease_until, COALESCE(ag.env, ${envFromNameSql('i.assignee')}) AS env
         FROM items i LEFT JOIN agents ag ON ag.name = i.assignee
        WHERE i.assignee IS NOT NULL AND (i.lease_until IS NULL OR i.lease_until > ?) ORDER BY i.id LIMIT 2000`,
      now,
    );
    for (const h of held) {
      const e = slot(String(h.env));
      if (e.holding.length < ENV_LIST) e.holding.push({ item: h.id, title: h.title, role: h.claim_role, agent: h.assignee, lease_until: iso(h.lease_until) });
    }
    const locks = this.db.all(
      `SELECT l.name, l.holder, l.until, l.note, COALESCE(ag.env, ${envFromNameSql('l.holder')}) AS env FROM locks l LEFT JOIN agents ag ON ag.name = l.holder WHERE l.until > ? ORDER BY l.name LIMIT 2000`,
      now,
    );
    for (const l of locks) {
      const e = slot(String(l.env));
      if (e.locks.length < ENV_LIST) e.locks.push({ name: l.name, holder: l.holder, until: iso(l.until), note: l.note ?? null });
    }
    // The line of an environment: the line with its name, else the line it updated last.
    const lines = this.db.all(`SELECT name, branch, head, remote, env, updated_by, updated_at FROM lines ORDER BY updated_at DESC LIMIT ${ENV_LIST}`);
    for (const e of envs.values()) {
      const l = lines.find((x) => x.name === e.env) ?? lines.find((x) => x.env === e.env);
      if (l) e.line = { name: l.name, branch: l.branch, head: l.head, remote: !!l.remote, updated_by: l.updated_by, updated_at: iso(l.updated_at) };
    }
    const list = [...envs.values()].sort((x, y) => x.env.localeCompare(y.env)).slice(0, ENV_LIST).map((e) => ({ ...e, last_seen: iso(e.last_seen) }));
    return { status: 200, json: { now: iso(now), envs: list } };
  }

  private seqName(raw: string) {
    return str(raw, 'name', 40, { min: 1, re: SLUG_RE });
  }

  /** Every sequence: its last value, who took it, and its last 10 allocations. */
  private listSeqs(): HubResponse {
    const rows = this.db.all(`SELECT name, value, holder, env, at FROM seqs ORDER BY name LIMIT ${ENV_LIST}`);
    const seqs = rows.map((s) => ({
      name: s.name,
      value: Number(s.value),
      by: s.holder ?? null,
      env: s.env ?? null,
      at: iso(s.at),
      allocations: this.db
        .all('SELECT value, holder, env, note, at FROM seq_allocs WHERE name = ? ORDER BY value DESC LIMIT 10', s.name)
        .map((a) => ({ value: Number(a.value), by: a.holder ?? null, env: a.env ?? null, note: a.note ?? null, at: iso(a.at) })),
    }));
    return { status: 200, json: { seqs } };
  }

  /** Hands out the next number of a sequence: max(last + 1, at_least), once, in one transaction. */
  private nextSeq(req: HubRequest, raw: string): HubResponse {
    const agent = this.needAgent(req);
    const name = this.seqName(raw);
    const b = body(req.body);
    const atLeast = b.at_least == null ? 0 : int(b.at_least, 'at_least', 0, 1_000_000_000);
    const note = b.note == null ? null : str(b.note, 'note', 500);
    return this.write(() => {
      const cur = this.db.all('SELECT value FROM seqs WHERE name = ?', name)[0];
      const value = Math.max((cur ? Number(cur.value) : 0) + 1, atLeast);
      if (value > 1_000_000_000) fail(409, 'seq_exhausted', `${name} is at its end`);
      const env = this.envOf(agent) ?? envFromName(agent);
      const now = this.now();
      this.db.all(
        'INSERT INTO seqs (name, value, holder, env, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, holder = excluded.holder, env = excluded.env, at = excluded.at',
        name,
        value,
        agent,
        env,
        now,
      );
      // UNIQUE (name, value): a number is never handed out twice, even if the code above were wrong.
      this.db.all('INSERT INTO seq_allocs (name, value, holder, env, note, at) VALUES (?, ?, ?, ?, ?, ?)', name, value, agent, env, note, now);
      this.event(agent, 'seq.next', null, { name, value });
      return { status: 200, json: { name, value, by: agent, env, at: iso(now) } };
    });
  }

  /** Integrator: raises the floor of a sequence (the next number is value + 1). Never lowers it. */
  private raiseSeq(req: HubRequest, raw: string): HubResponse {
    const who = this.needRole(req, ['integrator']);
    const name = this.seqName(raw);
    const value = int(body(req.body).value, 'value', 0, 1_000_000_000);
    return this.write(() => {
      const cur = this.db.all('SELECT value FROM seqs WHERE name = ?', name)[0];
      const have = cur ? Number(cur.value) : 0;
      if (cur && value < have) fail(409, 'seq_lower', `${name} is at ${have}; a floor only goes up`, { value: have });
      if (cur && value === have) return { status: 200, json: { name, value, unchanged: true } };
      const env = this.envOf(who.name) ?? envFromName(who.name);
      this.db.all(
        'INSERT INTO seqs (name, value, holder, env, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, holder = excluded.holder, env = excluded.env, at = excluded.at',
        name,
        value,
        who.name,
        env,
        this.now(),
      );
      this.event(who.name, 'seq.raised', null, { name, from: have, value });
      return { status: 200, json: { name, value, by: who.name, env, at: iso(this.now()) } };
    });
  }

  private lineName(raw: string) {
    return str(raw, 'line', 40, { min: 1, re: SLUG_RE });
  }

  /** Every line with its branch, head and counts of the integrated / done tasks whose newest integration is on it. */
  private listLines(): HubResponse {
    const counts = new Map<string, { integrated: number; done: number }>();
    for (const r of this.db.all(`SELECT line, state, COUNT(*) AS n FROM (${INTEGRATIONS_SQL}) GROUP BY line, state`)) {
      const c = counts.get(String(r.line)) ?? counts.set(String(r.line), { integrated: 0, done: 0 }).get(String(r.line))!;
      c[r.state === 'done' ? 'done' : 'integrated'] = Number(r.n);
    }
    const rows = this.db.all(`SELECT name, branch, head, remote, note, env, updated_by, updated_at FROM lines ORDER BY name LIMIT ${ENV_LIST}`);
    const merges = (line: string) =>
      this.db
        .all('SELECT from_line, head, agent, at FROM line_merges WHERE id IN (SELECT MAX(id) FROM line_merges WHERE line = ? GROUP BY from_line) ORDER BY from_line', line)
        .map((m) => ({ from: m.from_line, head: m.head, by: m.agent, at: iso(m.at) }));
    const lines = rows.map((l) => ({
      name: l.name,
      registered: true,
      branch: l.branch,
      head: l.head,
      remote: !!l.remote,
      note: l.note ?? null,
      env: l.env ?? null,
      updated_by: l.updated_by ?? null,
      updated_at: iso(l.updated_at),
      tasks: counts.get(String(l.name)) ?? { integrated: 0, done: 0 },
      merged: merges(String(l.name)),
    }));
    // A line that only older integrations name (nobody sent PUT /v1/lines for it yet).
    for (const [name, tasks] of counts) {
      if (lines.length >= ENV_LIST) break;
      if (!rows.some((r) => r.name === name)) lines.push({ name, registered: false, branch: null, head: null, remote: false, note: null, env: null, updated_by: null, updated_at: null, tasks, merged: merges(name) });
    }
    return { status: 200, json: { lines } };
  }

  /** Upserts a line: the integration branch of one environment and its newest head. */
  private putLine(req: HubRequest, raw: string): HubResponse {
    const agent = this.needAgent(req);
    const name = this.lineName(raw);
    const b = body(req.body);
    const branch = str(b.branch, 'branch', 200, { min: 1 });
    const head = str(b.head, 'head', 64, { min: 7, re: HEX_RE });
    if (b.remote != null && typeof b.remote !== 'boolean') fail(422, 'invalid', 'remote must be true or false', { field: 'remote' });
    const note = b.note == null ? null : str(b.note, 'note', 500);
    return this.write(() => {
      const cur = this.db.all('SELECT branch, head FROM lines WHERE name = ?', name)[0];
      const env = this.envOf(agent) ?? envFromName(agent);
      const now = this.now();
      this.db.all(
        `INSERT INTO lines (name, branch, head, remote, note, env, updated_by, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET branch = excluded.branch, head = excluded.head, remote = excluded.remote, note = excluded.note, env = excluded.env,
           updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        name,
        branch,
        head,
        b.remote === true ? 1 : 0,
        note,
        env,
        agent,
        now,
        now,
      );
      if (!cur || cur.head !== head || cur.branch !== branch) this.event(agent, 'line.updated', null, { name, branch, head, from: cur?.head ?? null });
      return { status: cur ? 200 : 201, json: { name, branch, head, remote: b.remote === true, note, env, updated_by: agent, updated_at: iso(now), created: !cur } };
    });
  }

  /** Integrator: line <name> now holds everything line <from> had at this moment (its integrations so far). */
  private mergeLine(req: HubRequest, raw: string): HubResponse {
    const who = this.needRole(req, ['integrator']);
    const name = this.lineName(raw);
    const b = body(req.body);
    const from = str(b.from, 'from', 40, { min: 1, re: SLUG_RE });
    const head = str(b.head, 'head', 64, { min: 7, re: HEX_RE });
    if (from === name) fail(422, 'invalid', 'a line does not merge itself', { field: 'from' });
    return this.write(() => {
      if (!this.db.all('SELECT 1 FROM lines WHERE name = ?', name).length) fail(404, 'no_line', `no line ${name}: PUT /v1/lines/${name} {branch, head} first`);
      const upto = Number(this.db.all('SELECT COALESCE(MAX(id), 0) AS n FROM artifacts')[0]!.n);
      const env = this.envOf(who.name) ?? envFromName(who.name);
      const now = this.now();
      this.db.all('INSERT INTO line_merges (line, from_line, head, upto_art, agent, env, at) VALUES (?, ?, ?, ?, ?, ?, ?)', name, from, head, upto, who.name, env, now);
      this.db.all('UPDATE lines SET head = ?, updated_by = ?, updated_at = ? WHERE name = ?', head, who.name, now, name);
      this.event(who.name, 'line.merged', null, { name, from, head });
      return { status: 200, json: { line: name, from, head, by: who.name, env, at: iso(now), missing: this.missingCount(name) } };
    });
  }

  private missingWhere = `g.line <> ? AND g.art > COALESCE((SELECT MAX(m.upto_art) FROM line_merges m WHERE m.line = ? AND m.from_line = g.line), 0)`;

  private missingCount(line: string): number {
    return Number(this.db.all(`SELECT COUNT(*) AS n FROM (${INTEGRATIONS_SQL}) g WHERE ${this.missingWhere}`, line, line)[0]!.n);
  }

  /** The integrated / done tasks whose newest integration is on another line and came after that line's last merge into <name>. */
  private missingOn(raw: string): HubResponse {
    const name = this.lineName(raw);
    const rows = this.db.all(`SELECT g.item, g.title, g.state, g.line, g.commit_sha, g.at FROM (${INTEGRATIONS_SQL}) g WHERE ${this.missingWhere} ORDER BY g.art LIMIT ${ENV_LIST}`, name, name);
    const missing = rows.map((r) => ({ item: r.item, title: r.title, state: r.state, line: r.line, commit: r.commit_sha ?? null, at: iso(r.at) }));
    return { status: 200, json: { line: name, missing, count: this.missingCount(name) } };
  }

  // ── Comments ─────────────────────────────────────────────────────────────────────────────────────

  private comments(item: number, sinceId: number, limit: number) {
    return this.db
      .all('SELECT id, agent, kind, body, data, at FROM comments WHERE item = ? AND id > ? ORDER BY id LIMIT ?', item, sinceId, limit)
      .map((c) => ({ ...c, data: parseJson(c.data, null), at: iso(c.at) }));
  }

  private insertComment(item: number, agent: string, kind: string, text: string, data: unknown) {
    const row = this.db.all('INSERT INTO comments (item, agent, kind, body, data, at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id', item, agent, kind, text, data == null ? null : JSON.stringify(data), this.now())[0]!;
    this.db.all('UPDATE items SET updated_at = ? WHERE id = ?', this.now(), item);
    this.event(agent, 'comment.added', item, { comment: row.id, kind, preview: text.slice(0, 200) });
    return Number(row.id);
  }

  private listComments(ref: string, q: URLSearchParams): HubResponse {
    const id = Number(this.find(ref).id);
    const since = q.get('since_id') ? int(q.get('since_id'), 'since_id', 0, Number.MAX_SAFE_INTEGER) : 0;
    const limit = q.get('limit') ? int(q.get('limit'), 'limit', 1, LIMITS.list) : 200;
    return { status: 200, json: { comments: this.comments(id, since, limit) } };
  }

  private addComment(req: HubRequest, ref: string): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    const text = str(b.body, 'body', LIMITS.body, { min: 1 });
    const kind = 'kind' in b ? str(b.kind, 'kind', 40, { re: WORD }) : 'note';
    const data = 'data' in b ? dataOf(b.data) : null;
    return this.write(() => {
      const id = Number(this.find(ref).id);
      return { status: 201, json: { id: this.insertComment(id, agent, kind, text, data), item: id } };
    });
  }

  private addDeps(req: HubRequest, ref: string): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    return this.write(() => {
      const id = Number(this.find(ref).id);
      const deps = this.refsOf(b.blocked_by);
      for (const dep of deps) this.linkDep(id, dep);
      this.event(agent, 'item.updated', id, { blocked_by_add: deps });
      return { status: 200, json: { id, blocked_by: this.blockedBy(id) } };
    });
  }

  private removeDep(req: HubRequest, ref: string, depRef: string): HubResponse {
    const agent = this.needAgent(req);
    return this.write(() => {
      const id = Number(this.find(ref).id);
      const dep = Number(this.find(depRef).id);
      this.db.all('DELETE FROM deps WHERE item = ? AND blocked_by = ?', id, dep);
      this.event(agent, 'item.updated', id, { blocked_by_remove: [dep] });
      return { status: 200, json: { id, blocked_by: this.blockedBy(id) } };
    });
  }

  // ── Import (idempotent upsert by ext) ───────────────────────────────────────────────────────────

  private importItems(req: HubRequest): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    if (!Array.isArray(b.items)) fail(422, 'invalid', 'items must be an array');
    const list = b.items as unknown[];
    if (list.length > LIMITS.import) fail(413, 'too_many', `at most ${LIMITS.import} items per call`);
    const updateState = b.update_state === true;
    const parsed = list.map((raw, i) => {
      if (!isObj(raw)) fail(422, 'invalid', `items[${i}] must be an object`);
      try {
        const it = raw as Record<string, unknown>;
        const ext = str(it.ext, 'ext', 200, { min: 1 });
        const { parent: _p, ext: _e, state: rawState, ...rest } = it;
        const f = this.itemFields({ ...rest, title: it.title }, true);
        // An import may set any stage (history from another tracker); default todo.
        const stage = rawState == null ? 'todo' : str(rawState, 'state', 20);
        if (!(STAGES as readonly string[]).includes(stage)) fail(422, 'invalid', `state = ${STAGES.join(' | ')}`);
        f.state = stage;
        return {
          ext,
          f,
          stateGiven: rawState != null,
          data: 'data' in it ? dataOf(it.data) : null,
          parentExt: it.parent_ext == null ? null : str(it.parent_ext, 'parent_ext', 200, { min: 1 }),
          blockedExt: Array.isArray(it.blocked_by_ext) ? (it.blocked_by_ext as unknown[]).map((x) => str(x, 'blocked_by_ext', 200, { min: 1 })) : [],
        };
      } catch (e) {
        if (e instanceof HttpError) fail(e.status, e.code, `items[${i}]: ${e.message}`, { index: i, ...e.extra });
        throw e;
      }
    });
    return this.write(() => {
      let created = 0;
      let updated = 0;
      let unchanged = 0;
      const now = this.now();
      for (const it of parsed) {
        const row = this.db.all(`SELECT ${ITEM_COLS} FROM items WHERE ext = ?`, it.ext)[0];
        if (!row) {
          const state = it.f.state as string;
          const ins = this.db.all(
            `INSERT INTO items (kind, title, body, context, state, priority, labels, ext, data, created_by, updated_by, created_at, updated_at, closed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
            it.f.kind ?? 'task',
            it.f.title,
            it.f.body ?? '',
            it.f.context,
            state,
            it.f.priority ?? 50,
            JSON.stringify(it.f.labels ?? []),
            it.ext,
            JSON.stringify(it.data ?? {}),
            agent,
            agent,
            now,
            now,
            (CLOSED_STATES as readonly string[]).includes(state) ? now : null,
          )[0]!;
          this.event(agent, 'item.created', Number(ins.id), { ext: it.ext, via: 'import' });
          created++;
          continue;
        }
        const next = {
          title: it.f.title,
          body: it.f.body ?? row.body,
          context: it.f.context ?? row.context,
          kind: it.f.kind ?? row.kind,
          priority: it.f.priority ?? row.priority,
          labels: it.f.labels ? JSON.stringify(it.f.labels) : row.labels,
          data: it.data ? JSON.stringify(mergePatch(parseJson(row.data, {}), it.data)) : row.data,
          state: updateState && it.stateGiven ? it.f.state : row.state,
        };
        const diff = (Object.keys(next) as (keyof typeof next)[]).filter((k) => next[k] !== row[k]);
        if (!diff.length) {
          unchanged++;
          continue;
        }
        const isClosed = (CLOSED_STATES as readonly string[]).includes(String(next.state));
        this.db.all(
          `UPDATE items SET title = ?, body = ?, context = ?, kind = ?, priority = ?, labels = ?, data = ?, state = ?, closed_at = CASE WHEN ? THEN COALESCE(closed_at, ?) ELSE NULL END,
             version = version + 1, updated_by = ?, updated_at = ? WHERE id = ?`,
          next.title,
          next.body,
          next.context,
          next.kind,
          next.priority,
          next.labels,
          next.data,
          next.state,
          isClosed ? 1 : 0,
          now,
          agent,
          now,
          row.id,
        );
        this.event(agent, 'item.updated', Number(row.id), { fields: diff, via: 'import' });
        updated++;
      }
      // Second pass: links by ext (they may point at items of this call or of earlier calls).
      const unresolved: string[] = [];
      const idOf = (ext: string) => this.db.all('SELECT id FROM items WHERE ext = ?', ext)[0]?.id as number | undefined;
      for (const it of parsed) {
        const id = idOf(it.ext)!;
        if (it.parentExt) {
          const p = idOf(it.parentExt);
          if (p === undefined) unresolved.push(`${it.ext} parent ${it.parentExt}`);
          else if (p !== id) this.db.all('UPDATE items SET parent = ? WHERE id = ? AND (parent IS NULL OR parent <> ?)', p, id, p);
        }
        for (const be of it.blockedExt) {
          const dep = idOf(be);
          if (dep === undefined) unresolved.push(`${it.ext} blocked_by ${be}`);
          else {
            try {
              this.linkDep(id, dep);
            } catch (e) {
              if (e instanceof HttpError && e.code === 'dep_cycle') unresolved.push(`${it.ext} blocked_by ${be} (cycle)`);
              else throw e;
            }
          }
        }
      }
      this.event(agent, 'import', null, { created, updated, unchanged, unresolved: unresolved.length });
      return { status: 200, json: { created, updated, unchanged, unresolved } };
    });
  }

  // ── Events ───────────────────────────────────────────────────────────────────────────────────────

  private events(q: URLSearchParams): HubResponse {
    const since = q.get('since') ? int(q.get('since'), 'since', 0, Number.MAX_SAFE_INTEGER) : 0;
    const limit = q.get('limit') ? int(q.get('limit'), 'limit', 1, 1000) : 200;
    const where = ['seq > ?'];
    const p: unknown[] = [since];
    if (q.get('item')) { where.push('item = ?'); p.push(Number(this.find(q.get('item')!).id)); }
    const types = (q.get('type') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (types.length) { where.push(`(${types.map(() => `type LIKE ?`).join(' OR ')})`); p.push(...types.map((t) => t.replace(/\*$/, '%'))); }
    if (q.get('not_agent')) { where.push('(agent IS NULL OR agent <> ?)'); p.push(q.get('not_agent')); }
    // The env of an event row; an older row (no env) is read as the env its agent's name implies.
    const envCol = `COALESCE(env, CASE WHEN agent IS NULL THEN NULL ELSE ${envFromNameSql('agent')} END)`;
    const envs = (name: string) => q.getAll(name).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean).map((v) => str(v, name, 32, { re: ENV_RE }));
    const only = envs('env');
    if (only.length) { where.push(`${envCol} IN (${only.map(() => '?').join(',')})`); p.push(...only); }
    const not = envs('not_env');
    if (not.length) { where.push(`(${envCol} IS NULL OR ${envCol} NOT IN (${not.map(() => '?').join(',')}))`); p.push(...not); }
    const rows = this.db.all(`SELECT seq, at, agent, ${envCol} AS env, type, item, data FROM events WHERE ${where.join(' AND ')} ORDER BY seq LIMIT ?`, ...p, limit);
    const head = Number(this.db.all('SELECT COALESCE(MAX(seq), 0) AS s FROM events')[0]!.s);
    const events = rows.map((e) => ({ seq: e.seq, at: iso(e.at), agent: e.agent, env: e.env ?? null, type: e.type, item: e.item, data: parseJson(e.data, null) }));
    const last = events[events.length - 1];
    const next = last ? Number(last.seq) : Math.max(since, Math.min(head, since));
    return { status: 200, json: { events, next, head } };
  }

  // ── Messages ─────────────────────────────────────────────────────────────────────────────────────

  private sendMessage(req: HubRequest): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    const to = b.to === '*' ? '*' : str(b.to, 'to', LIMITS.name, { re: NAME });
    const text = str(b.body, 'body', LIMITS.message, { min: 1 });
    const data = 'data' in b ? dataOf(b.data) : null;
    // env:<env> = one copy for every registered agent of that environment (seen in the last 30 days, ≤ 200), so each
    // recipient reads, and marks read, its own copy. The sender gets none.
    const toEnv = to.startsWith('env:') ? str(to.slice(4), 'to', 32, { re: ENV_RE }) : null;
    return this.write(() => {
      const item = b.item == null ? null : Number(this.find(String(b.item)).id);
      if (toEnv) {
        const recipients = this.db
          .all(`SELECT name FROM agents WHERE role IS NOT NULL AND ${AGENT_ENV_SQL} = ? AND name <> ? AND seen_at > ? ORDER BY name LIMIT ${ENV_LIST}`, toEnv, agent, this.now() - 30 * 24 * 3600_000)
          .map((r) => String(r.name));
        if (!recipients.length) fail(422, 'no_recipients', `no registered agent of the environment ${toEnv} was seen in the last 30 days`, { field: 'to' });
        const ids = recipients.map((r) => Number(this.db.all('INSERT INTO messages (at, sender, recipient, item, body, data, via) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id', this.now(), agent, r, item, text, data == null ? null : JSON.stringify(data), to)[0]!.id));
        this.event(agent, 'message.sent', item, { ids: ids.length, to });
        return { status: 201, json: { ids, to, recipients } };
      }
      const row = this.db.all('INSERT INTO messages (at, sender, recipient, item, body, data) VALUES (?, ?, ?, ?, ?, ?) RETURNING id', this.now(), agent, to, item, text, data == null ? null : JSON.stringify(data))[0]!;
      this.event(agent, 'message.sent', item, { id: row.id, to });
      return { status: 201, json: { id: row.id, to } };
    });
  }

  private listMessages(req: HubRequest): HubResponse {
    const q = req.query;
    const to = q.get('to') ?? req.agent;
    if (!to) fail(400, 'agent_required', 'say who you are (X-Agent) or pass to=<agent>');
    const since = q.get('since_id') ? int(q.get('since_id'), 'since_id', 0, Number.MAX_SAFE_INTEGER) : 0;
    const where = ['(recipient = ? OR recipient = \'*\')', 'id > ?'];
    const p: unknown[] = [to, since];
    if (truthy(q.get('unread'))) where.push("(read_at IS NULL AND recipient <> '*')");
    if (q.get('from')) { where.push('sender = ?'); p.push(q.get('from')); }
    const limit = q.get('limit') ? int(q.get('limit'), 'limit', 1, LIMITS.list) : 100;
    const rows = this.db.all(`SELECT id, at, sender, recipient, via, item, body, data, read_at FROM messages WHERE ${where.join(' AND ')} ORDER BY id LIMIT ?`, ...p, limit);
    return { status: 200, json: { messages: rows.map((m) => ({ ...m, at: iso(m.at), read_at: iso(m.read_at), data: parseJson(m.data, null) })) } };
  }

  private readMessages(req: HubRequest): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    return this.write(() => {
      let n = 0;
      if (Array.isArray(b.ids)) {
        for (const id of b.ids) n += this.db.all("UPDATE messages SET read_at = ? WHERE id = ? AND recipient = ? AND read_at IS NULL RETURNING id", this.now(), Number(id), agent).length;
      } else if (b.up_to != null) {
        n = this.db.all('UPDATE messages SET read_at = ? WHERE id <= ? AND recipient = ? AND read_at IS NULL RETURNING id', this.now(), int(b.up_to, 'up_to', 0, Number.MAX_SAFE_INTEGER), agent).length;
      } else fail(422, 'invalid', 'send ids: [..] or up_to: <id>');
      return { status: 200, json: { marked: n } };
    });
  }

  // ── Locks (named, leased) ────────────────────────────────────────────────────────────────────────

  private lockName(name: string) {
    return str(name, 'lock name', 200, { min: 1, re: /^[A-Za-z0-9._:@/+=-]+$/ });
  }

  private listLocks(): HubResponse {
    const rows = this.db.all('SELECT name, holder, until, note, at FROM locks WHERE until > ? ORDER BY name', this.now());
    return { status: 200, json: { locks: rows.map((l) => ({ ...l, until: iso(l.until), at: iso(l.at) })) } };
  }

  private acquireLock(req: HubRequest, raw: string): HubResponse {
    const agent = this.needAgent(req);
    const name = this.lockName(raw);
    const b = body(req.body);
    const lease = 'lease_s' in b ? int(b.lease_s, 'lease_s', 1, LIMITS.lease) : 600;
    const note = 'note' in b ? str(b.note, 'note', 500) : null;
    return this.write(() => {
      const cur = this.db.all('SELECT holder, until FROM locks WHERE name = ?', name)[0];
      if (cur && Number(cur.until) > this.now() && cur.holder !== agent && !b.force) {
        fail(409, 'locked', `${name} is held by ${cur.holder}`, { holder: cur.holder, until: iso(cur.until) });
      }
      const until = this.now() + lease * 1000;
      this.db.all('INSERT OR REPLACE INTO locks (name, holder, until, note, at) VALUES (?, ?, ?, ?, ?)', name, agent, until, note, this.now());
      if (!cur || cur.holder !== agent || Number(cur.until) <= this.now()) this.event(agent, 'lock.acquired', null, { name, until: iso(until) });
      return { status: 200, json: { name, holder: agent, until: iso(until) } };
    });
  }

  private releaseLock(req: HubRequest, raw: string): HubResponse {
    const agent = this.needAgent(req);
    const name = this.lockName(raw);
    return this.write(() => {
      const cur = this.db.all('SELECT holder, until FROM locks WHERE name = ?', name)[0];
      if (!cur || Number(cur.until) <= this.now()) {
        this.db.all('DELETE FROM locks WHERE name = ?', name);
        return { status: 200, json: { name, released: false, message: 'was not held' } };
      }
      if (cur.holder !== agent && !truthy(req.query.get('force'))) fail(409, 'not_holder', `${name} is held by ${cur.holder}`, { holder: cur.holder });
      this.db.all('DELETE FROM locks WHERE name = ?', name);
      this.event(agent, 'lock.released', null, { name, holder: cur.holder });
      return { status: 200, json: { name, released: true } };
    });
  }

  // ── Key / value (compare-and-set) ───────────────────────────────────────────────────────────────

  private kvKey(raw: string) {
    return str(raw, 'key', 200, { min: 1, re: /^[A-Za-z0-9._:@/+=-]+$/ });
  }

  private listKv(q: URLSearchParams): HubResponse {
    const prefix = q.get('prefix') ?? '';
    const rows = this.db.all("SELECT key, value, version, updated_by, updated_at FROM kv WHERE key LIKE ? ESCAPE '\\' ORDER BY key LIMIT 500", `${prefix.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    const withValues = truthy(q.get('values'));
    return { status: 200, json: { keys: rows.map((r) => ({ key: r.key, version: r.version, updated_by: r.updated_by, updated_at: iso(r.updated_at), ...(withValues ? { value: parseJson(r.value, null) } : {}) })) } };
  }

  private getKv(raw: string): HubResponse {
    const key = this.kvKey(raw);
    const r = this.db.all('SELECT key, value, version, updated_by, updated_at FROM kv WHERE key = ?', key)[0];
    if (!r) fail(404, 'no_key', `no key ${key}`);
    return { status: 200, json: { key, value: parseJson(r!.value, null), version: r!.version, updated_by: r!.updated_by, updated_at: iso(r!.updated_at) } };
  }

  private putKv(req: HubRequest, raw: string): HubResponse {
    const agent = this.needAgent(req);
    const key = this.kvKey(raw);
    const b = body(req.body);
    if (!('value' in b)) fail(422, 'invalid', 'send {"value": <any JSON>}');
    const value = JSON.stringify(b.value);
    if (value.length > LIMITS.kvValue) fail(413, 'too_long', `value is larger than ${LIMITS.kvValue} bytes`);
    return this.write(() => {
      const cur = this.db.all('SELECT version FROM kv WHERE key = ?', key)[0];
      const have = cur ? Number(cur.version) : 0;
      if ('if_version' in b && Number(b.if_version) !== have) fail(409, 'version_conflict', `key is at version ${have} (0 = absent)`, { version: have });
      const version = have + 1;
      this.db.all('INSERT OR REPLACE INTO kv (key, value, version, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)', key, value, version, agent, this.now());
      this.event(agent, 'kv.set', null, { key, version });
      return { status: 200, json: { key, version } };
    });
  }

  private deleteKv(req: HubRequest, raw: string): HubResponse {
    const agent = this.needAgent(req);
    const key = this.kvKey(raw);
    return this.write(() => {
      const cur = this.db.all('SELECT version FROM kv WHERE key = ?', key)[0];
      const iv = req.query.get('if_version');
      if (iv !== null && Number(iv) !== (cur ? Number(cur.version) : 0)) fail(409, 'version_conflict', 'version differs', { version: cur ? cur.version : 0 });
      if (!cur) return { status: 200, json: { key, deleted: false } };
      this.db.all('DELETE FROM kv WHERE key = ?', key);
      this.event(agent, 'kv.deleted', null, { key });
      return { status: 200, json: { key, deleted: true } };
    });
  }

  // ── Agents (presence) ────────────────────────────────────────────────────────────────────────────

  private agentHeartbeat(req: HubRequest): HubResponse {
    const agent = this.needAgent(req);
    const b = body(req.body);
    const status = 'status' in b ? str(b.status, 'status', 40) : 'working';
    const doing = 'doing' in b ? str(b.doing, 'doing', 500) : null;
    // An env in the body (or X-Env) changes the agent's env; else it keeps the one it has.
    const given = b.env == null ? this.ctxEnv : str(b.env, 'env', 32, { re: ENV_RE });
    return this.write(() => {
      const item = b.item == null ? null : Number(this.find(String(b.item)).id);
      const now = this.now();
      const fresh = !this.db.all('SELECT 1 FROM agents WHERE name = ?', agent).length;
      this.db.all(
        `INSERT INTO agents (name, status, doing, item, seen_at, first_seen, env) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET status = excluded.status, doing = excluded.doing, item = excluded.item, seen_at = excluded.seen_at, env = COALESCE(?, agents.env)`,
        agent,
        status,
        doing,
        item,
        now,
        now,
        given ?? envFromName(agent),
        given,
      );
      const env = this.envOf(agent);
      if (fresh) this.event(agent, 'agent.joined', item, { status, doing, env });
      return { status: 200, json: { name: agent, env, seen_at: iso(now) } };
    });
  }

  private listAgents(q: URLSearchParams): HubResponse {
    const alive = q.get('alive_s') ? int(q.get('alive_s'), 'alive_s', 1, 30 * 24 * 3600) : 900;
    const where = ['seen_at > ?'];
    const p: unknown[] = [this.now() - alive * 1000];
    if (q.get('env')) { where.push(`${AGENT_ENV_SQL} = ?`); p.push(str(q.get('env'), 'env', 32, { re: ENV_RE })); }
    const rows = this.db.all(`SELECT name, role, ${AGENT_ENV_SQL} AS env, parent, root, depth, status, doing, item, seen_at, first_seen FROM agents WHERE ${where.join(' AND ')} ORDER BY seen_at DESC LIMIT ${LIMITS.list}`, ...p);
    return { status: 200, json: { agents: rows.map((r) => ({ ...r, seen_at: iso(r.seen_at), first_seen: iso(r.first_seen) })) } };
  }

  // ── Stats + batch ────────────────────────────────────────────────────────────────────────────────

  private stats(): HubResponse {
    const by = (col: string) => Object.fromEntries(this.db.all(`SELECT ${col} AS k, COUNT(*) AS n FROM items GROUP BY ${col} ORDER BY n DESC`).map((r) => [r.k, r.n]));
    const n = (sql: string, ...p: unknown[]) => Number(this.db.all(sql, ...p)[0]!.n);
    return {
      status: 200,
      json: {
        items: n('SELECT COUNT(*) AS n FROM items'),
        open: n(`SELECT COUNT(*) AS n FROM items WHERE state NOT IN (${CLOSED_SQL})`),
        claimed: n('SELECT COUNT(*) AS n FROM items WHERE assignee IS NOT NULL AND (lease_until IS NULL OR lease_until > ?)', this.now()),
        by_state: by('state'),
        by_kind: by('kind'),
        agents_alive: n('SELECT COUNT(*) AS n FROM agents WHERE seen_at > ?', this.now() - 900_000),
        locks_held: n('SELECT COUNT(*) AS n FROM locks WHERE until > ?', this.now()),
        events_head: n('SELECT COALESCE(MAX(seq), 0) AS n FROM events'),
      },
    };
  }

  private batch(req: HubRequest): HubResponse {
    this.needAgent(req);
    const b = body(req.body);
    if (!Array.isArray(b.ops) || !b.ops.length) fail(422, 'invalid', 'send {"ops": [{"method", "path", "body"?}, …]}');
    const ops = b.ops as unknown[];
    if (ops.length > LIMITS.batch) fail(413, 'too_many', `at most ${LIMITS.batch} ops`);
    const results: HubResponse[] = [];
    const rollback = new Error('batch rollback');
    let failedAt = -1;
    try {
      this.write(() => {
        ops.forEach((raw, i) => {
          if (!isObj(raw) || typeof raw.method !== 'string' || typeof raw.path !== 'string') fail(422, 'invalid', `ops[${i}] needs method and path`);
          const op = raw as { method: string; path: string; body?: unknown };
          const url = new URL(op.path, 'http://hub');
          if (/^\/v1\/batch\b/.test(url.pathname)) fail(422, 'invalid', 'no batch inside a batch');
          let r: HubResponse;
          try {
            r = this.route({ ...req, method: op.method.toUpperCase(), path: url.pathname, query: url.searchParams, body: op.body });
          } catch (e) {
            r = this.errorResponse(e);
          }
          results.push(r);
          if (r.status >= 400) {
            failedAt = i;
            throw rollback;
          }
        });
      });
    } catch (e) {
      if (e !== rollback) throw e;
      return { status: 409, json: { ok: false, failed: failedAt, error: results[failedAt]?.json, results: results.map((r) => ({ status: r.status })) } };
    }
    return { status: 200, json: { ok: true, results: results.map((r) => ({ status: r.status, body: r.json ?? r.text })) } };
  }
}

// ── Scope helpers (exported for the tests) ──────────────────────────────────────────────────────────

/** `a/b/../c` → `a/c`; strips `./` and leading `/`; a trailing `/` (a folder) is kept. */
export function normalizePath(p: string): string {
  const folder = p.endsWith('/');
  const parts: string[] = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  const out = parts.join('/');
  return folder && out ? `${out}/` : out;
}

/** The files a unified / git diff touches (both sides of a rename; never /dev/null). */
export function filesOfPatch(patch: string): string[] {
  const files = new Set<string>();
  for (const line of patch.split('\n')) {
    const git = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (git) {
      files.add(normalizePath(git[1] ?? ''));
      files.add(normalizePath(git[2] ?? ''));
      continue;
    }
    const side = /^(?:---|\+\+\+) (?:[ab]\/)?(.+?)(?:\t.*)?$/.exec(line);
    if (side && side[1] && side[1] !== '/dev/null') files.add(normalizePath(side[1]));
    const ren = /^rename (?:from|to) (.+)$/.exec(line);
    if (ren?.[1]) files.add(normalizePath(ren[1]));
  }
  files.delete('');
  return [...files].sort();
}

/** The entries of `a` that collide with `b`: same file, or one is a folder (`x/`) holding the other. An empty scope = everything. */
export function scopesOverlap(a: string[], b: string[]): string[] {
  if (!a.length || !b.length) return ['*'];
  const hit = (x: string, y: string) => x === y || (x.endsWith('/') && y.startsWith(x)) || (y.endsWith('/') && x.startsWith(y));
  return a.filter((x) => b.some((y) => hit(x, y)));
}
