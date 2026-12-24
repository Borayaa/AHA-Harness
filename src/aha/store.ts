// The AHA data: the registry snapshots, the plans, the comments, the decisions and the ledger. It lives in ONE space of
// its own (`_aha`, an instance of the existing Durable Object class) with a project column, so there is one inbox for
// all projects and the tables of the hub do not change.
//
// Two doors, chosen by the front door (web.ts), never by the caller:
//   /agent/…   requests with the hub password. They submit and read. They cannot decide, comment or sign in.
//   /person/…  requests with a valid session of the person. A decision also needs the decision key (15 minutes).
import type { Db, HubResponse, Row } from '../hub.js';
import { canonical, cardHash, hashOf, HASH_RE, isObj, sha256, utf8 } from './canon.ts';
import { checkForm, checkRegistry, findComponents, type ComponentRecord, type Snapshot } from './component.ts';
import { lineDiff } from './diff.ts';
import { evidenceFor, fingerprint, makeKeys, signHead, signRecord, type LedgerRecord, type PublicKey, type RecordBody, type RecordType } from './ledger.ts';
import { bundleForm, bundleHash, checkPlan, planParts, planText, type Bundle, type Part, type PlanCheck } from './plan.ts';

export const AHA_SPACE = '_aha';
export const SESSION_MS = 12 * 3600_000;
export const KEY_MS = 15 * 60_000;
export const LIMIT = { bundle: 1_500_000, comment: 4000, message: 20_000, wait: 25, components: 1000 };

export const AHA_SCHEMA = `
CREATE TABLE IF NOT EXISTS aha_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS aha_components (project TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, actual TEXT, at INTEGER NOT NULL, PRIMARY KEY (project, id));
CREATE TABLE IF NOT EXISTS aha_notices (project TEXT NOT NULL, component TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (project, component, hash));
CREATE TABLE IF NOT EXISTS aha_plans (project TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL, hash TEXT NOT NULL, title TEXT NOT NULL, bundle TEXT NOT NULL, parts TEXT NOT NULL, note TEXT, state TEXT NOT NULL, agent TEXT NOT NULL, at INTEGER NOT NULL, person TEXT, decided_at INTEGER, message TEXT, PRIMARY KEY (project, id, version));
CREATE INDEX IF NOT EXISTS aha_plans_state ON aha_plans(state, at);
CREATE TABLE IF NOT EXISTS aha_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, version INTEGER NOT NULL, anchor TEXT NOT NULL, body TEXT NOT NULL, person TEXT NOT NULL, at INTEGER NOT NULL, resolved_at INTEGER);
CREATE INDEX IF NOT EXISTS aha_comments_ref ON aha_comments(project, kind, ref, id);
CREATE TABLE IF NOT EXISTS aha_ledger (project TEXT NOT NULL, seq INTEGER NOT NULL, record TEXT NOT NULL, PRIMARY KEY (project, seq));
CREATE TABLE IF NOT EXISTS aha_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, project TEXT NOT NULL, recipient TEXT NOT NULL, body TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS aha_sessions (hash TEXT PRIMARY KEY, person TEXT NOT NULL, until INTEGER NOT NULL, key_hash TEXT, key_until INTEGER);
`;

export interface AhaRequest {
  method: string;
  /** /agent/…, /person/… or /door/… (only the front door itself). */
  path: string;
  query: URLSearchParams;
  body: unknown;
  agent: string | null;
  project: string;
  /** The hash of the session token and of the decision key, made by the front door from the cookie and the header. */
  session?: string | null;
  key?: string | null;
}

class Refusal extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
export const refuse = (status: number, code: string, message: string, extra?: Record<string, unknown>): never => {
  throw new Refusal(status, code, message, extra);
};

export type Decision = 'approve' | 'changes' | 'refuse';
const STATE: Record<Decision, string> = { approve: 'approved', changes: 'changes', refuse: 'refused' };
const ok = (json: unknown, status = 200): HubResponse => ({ status, json });
const iso = (ms: unknown) => (typeof ms === 'number' ? new Date(ms).toISOString() : null);
const parse = <T>(s: unknown): T => JSON.parse(String(s)) as T;
const obj = (v: unknown): Record<string, unknown> => (isObj(v) ? v : refuse(400, 'bad_body', 'The body must be a JSON object.'));
const str = (v: unknown, field: string, max: number, min = 1): string => {
  if (typeof v !== 'string' || v.trim().length < min || v.length > max) refuse(422, 'invalid', `${field} must be a text of ${min} to ${max} characters.`, { field });
  return (v as string).trim();
};

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return refuse(400, 'bad_path', 'The address is not valid.');
  }
};

export class Aha {
  private waiters = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private db: Db;
  private now: () => number;

  constructor(db: Db, now: () => number = () => Date.now()) {
    this.db = db;
    this.now = now;
    for (const stmt of AHA_SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) db.all(stmt);
  }

  async handle(req: AhaRequest): Promise<HubResponse> {
    try {
      const wait = Math.min(LIMIT.wait, Math.max(0, Number(req.query.get('wait')) || 0));
      const deadline = Date.now() + wait * 1000;
      let res = await this.route(req);
      // Long poll: a plan or a review without a decision waits for one.
      while (req.method === 'GET' && wait && res.status === 200 && (res.json as { state?: string }).state === 'waiting' && Date.now() < deadline) {
        await new Promise<void>((done) => {
          const wake = () => { clearTimeout(timer); this.waiters.delete(wake); done(); };
          const timer = setTimeout(wake, deadline - Date.now());
          this.waiters.add(wake);
        });
        res = await this.route(req);
      }
      return res;
    } catch (e) {
      if (e instanceof Refusal) return { status: e.status, json: { error: e.code, message: e.message, ...e.extra } };
      console.error(JSON.stringify({ event: 'aha_error', name: e instanceof Error ? e.name : 'error' }));
      return { status: 500, json: { error: 'internal', message: 'internal error' } };
    }
  }

  /** One transaction, then the waiting requests look again. */
  private write<T>(fn: () => T): T {
    const out = this.db.tx(fn);
    for (const f of [...this.waiters]) f();
    return out;
  }
  /** Runs the decisions one after the other: each ledger record holds the hash of the one before it. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async route(req: AhaRequest): Promise<HubResponse> {
    const [door, a, b, c] = req.path.split('/').filter(Boolean).map(decode);
    const key = `${req.method} ${a ?? ''}`;
    if (door === 'door') return this.door(key, req);
    if (door === 'agent') {
      if (req.method !== 'GET' && !req.agent) refuse(400, 'agent_required', 'Writes need the header X-Agent: <your agent name>.');
      if (key === 'GET inbox' && !b) return ok(this.inbox(req.query.get('project')));
      if (key === 'GET ledger' && !b) return ok(await this.ledgerOf(req.project));
      if (key === 'PUT registry' && !b) return ok(await this.putRegistry(req.project, obj(req.body).components));
      if (key === 'GET components' && !b) return ok({ components: this.search(req.project, req.query) });
      if (key === 'POST plans' && !b) return this.submitPlan(req);
      if (key === 'GET plans' && !b) return ok({ plans: this.db.all('SELECT id, MAX(version) AS version, title, state, at FROM aha_plans WHERE project = ? GROUP BY id ORDER BY at DESC LIMIT 200', req.project).map((r) => ({ ...r, at: iso(r.at) })) });
      if (key === 'GET plans' && b && !c) return ok(req.query.get('full') ? this.planView(req.project, b, req.query) : this.status(req.project, b, req.query));
      if (key === 'POST plans' && b && c === 'build') return this.build(req, b);
    }
    if (door === 'person') {
      const s = this.session(req);
      const person = String(s.person);
      if (key === 'GET session') return ok({ person, until: iso(s.until), ledger_key: await fingerprint((await this.keys()).publicKey) });
      if (key === 'GET inbox') return ok(this.inbox(req.query.get('project')));
      if (key === 'GET ledger') return ok(await this.ledgerOf(req.project));
      if (key === 'GET components') return ok({ components: this.search(req.project, req.query) });
      if (key === 'GET plans' && b) return ok(this.planView(req.project, b, req.query));
      if (key === 'POST comments' && !b) return this.addComment(req, person);
      if (key === 'POST comments' && b && c === 'resolve') return this.resolve(req, Number(b));
      if (key === 'POST plans' && b && c === 'decide') {
        this.needKey(s, req);
        return this.serial(() => this.decidePlan(req, b, person));
      }
    }
    return refuse(404, 'not_found', `There is no endpoint ${req.method} ${req.path.replace(/^\/agent/, '/v1/aha')}.`);
  }

  // ── The person ───────────────────────────────────────────────────────────────────────────────────

  /** What the front door does after it checked the password itself. No request of a caller can come here. */
  private door(key: string, req: AhaRequest): HubResponse {
    const b = obj(req.body ?? {});
    if (key === 'POST session') {
      this.db.all('DELETE FROM aha_sessions WHERE until <= ?', this.now());
      this.db.all('INSERT INTO aha_sessions (hash, person, until) VALUES (?, ?, ?)', str(req.session, 'session', 100), str(b.person, 'person', 40), this.now() + SESSION_MS);
      return ok({ ok: true }, 201);
    }
    if (key === 'DELETE session') {
      this.db.all('DELETE FROM aha_sessions WHERE hash = ?', req.session ?? '');
      return ok({ ok: true });
    }
    if (key === 'POST key') {
      const s = this.session(req);
      const until = this.now() + KEY_MS;
      this.db.all('UPDATE aha_sessions SET key_hash = ?, key_until = ? WHERE hash = ?', str(req.key, 'key', 100), until, s.hash);
      return ok({ until: iso(until) });
    }
    if (key === 'GET outbox') return ok({ messages: this.db.all('SELECT * FROM aha_outbox ORDER BY id LIMIT 50').map((m) => ({ ...m, data: parse(m.data) })) });
    if (key === 'DELETE outbox') {
      this.db.all('DELETE FROM aha_outbox WHERE id = ?', Number(b.id));
      return ok({ ok: true });
    }
    if (key === 'POST tasks') {
      this.db.all('INSERT OR REPLACE INTO aha_meta (k, v) VALUES (?, ?)', `build:${req.project}:${str(b.plan, 'plan', 60)}`, JSON.stringify({ hash: b.hash, tasks: b.tasks, at: iso(this.now()) }));
      return ok({ ok: true });
    }
    return refuse(404, 'not_found', 'not found');
  }

  private session(req: AhaRequest): Row {
    const s = req.session ? this.db.all('SELECT * FROM aha_sessions WHERE hash = ? AND until > ?', req.session, this.now())[0] : undefined;
    return s ?? refuse(401, 'sign_in', 'Sign in first.');
  }
  /** R28: a decision needs the key that the server gave after the password, 15 minutes at most. */
  private needKey(s: Row, req: AhaRequest): void {
    if (!req.key || s.key_hash !== req.key || !(Number(s.key_until) > this.now())) refuse(403, 'password_needed', 'Type your password again to decide.');
  }

  // ── The ledger ───────────────────────────────────────────────────────────────────────────────────

  private async keys(): Promise<{ publicKey: PublicKey; privateKey: JsonWebKey }> {
    const read = () => this.db.all("SELECT v FROM aha_meta WHERE k = 'ledger-key'")[0];
    if (!read()) this.db.all("INSERT OR IGNORE INTO aha_meta (k, v) VALUES ('ledger-key', ?)", JSON.stringify(await makeKeys()));
    return parse(read()!.v);
  }
  private records(project: string): LedgerRecord[] {
    return this.db.all('SELECT record FROM aha_ledger WHERE project = ? ORDER BY seq', project).map((r) => parse<LedgerRecord>(r.record));
  }
  private async ledgerOf(project: string) {
    const { publicKey, privateKey } = await this.keys();
    const records = this.records(project);
    const last = records.at(-1);
    return { project, key: publicKey, fingerprint: await fingerprint(publicKey), records, head: last ? await signHead(last, privateKey) : null };
  }
  /** The next signed record. The caller stores it in the transaction of the decision. Only decisions call this. */
  private async nextRecord(project: string, type: RecordType, person: string, subject: RecordBody['subject']): Promise<LedgerRecord> {
    const last = this.records(project).at(-1);
    const { privateKey, publicKey } = await this.keys();
    return signRecord({ v: 1, seq: (last?.seq ?? 0) + 1, project, type, person, at: iso(this.now())!, subject, prev: last ? await hashOf(last) : null }, privateKey, publicKey);
  }

  // ── The registry ─────────────────────────────────────────────────────────────────────────────────

  private registry(project: string): { records: ComponentRecord[]; broken: Set<string> } {
    const rows = this.db.all('SELECT id, record, actual FROM aha_components WHERE project = ? ORDER BY id', project);
    const records = rows.map((r) => parse<ComponentRecord>(r.record));
    // Checked at each use, because a decision after the last snapshot can end a review or give one.
    const problems = checkRegistry(records, this.records(project), new Map(rows.map((r) => [String(r.id), r.actual === null ? null : String(r.actual)])));
    return { records, broken: new Set(problems.map((p) => p.component)) };
  }

  /**
   * The registry records from git, sent by `aha`. The server keeps them with its own check: an accountable class
   * without a ledger record of the same content is a problem here also. The hashes of the files prove the content
   * hash: nobody can put other text or other file names under a hash that a person reviewed. Each new content of a component that a person
   * answers for makes one message to that person (R22).
   */
  private async putRegistry(project: string, value: unknown) {
    if (!Array.isArray(value) || value.length > LIMIT.components) refuse(422, 'invalid', `Send {components: [{record, files: [[path, sha256], …]}, …]}, ${LIMIT.components} at most.`);
    if (!(value as unknown[]).every(isObj)) refuse(422, 'invalid', 'Each component must be {record, files}.');
    const all = (value as Snapshot[]).map((s) => s.record);
    const form = all.flatMap(checkForm);
    if (form.length) refuse(422, 'bad_registry', 'A registry record has a bad form. Run "aha check".', { problems: form.slice(0, 50) });
    const records = all as ComponentRecord[];
    const ledger = this.records(project);
    const actual = new Map<string, string | null>();
    for (const [i, r] of records.entries()) {
      const files = (value as Snapshot[])[i]!.files;
      const same = Array.isArray(files) && files.every((f) => Array.isArray(f) && f.length === 2 && typeof f[0] === 'string' && typeof f[1] === 'string' && HASH_RE.test(f[1])) && files.map((f) => f[0]).sort().join('\n') === [...r.files].sort().join('\n');
      actual.set(r.id, same ? await cardHash(r, files) : null);
    }
    const problems = checkRegistry(records, ledger, actual);
    if (problems.some((p) => p.code === 'id_twice')) refuse(422, 'bad_registry', 'Two records have the same ID.', { problems });
    this.write(() => {
      this.db.all('DELETE FROM aha_components WHERE project = ?', project);
      for (const r of records) {
        this.db.all('INSERT INTO aha_components (project, id, record, actual, at) VALUES (?, ?, ?, ?, ?)', project, r.id, JSON.stringify(r), actual.get(r.id) ?? null, this.now());
        const hash = actual.get(r.id) ?? r.hash; // what the files are, not what the record says
        const e = (['review', 'authorship'] as const).map((t) => evidenceFor(ledger, r.id, hash, t));
        const old = e.find((x) => x.state === 'void');
        if (!old || old.state !== 'void' || e.some((x) => x.state === 'valid')) continue;
        const fresh = this.db.all('INSERT OR IGNORE INTO aha_notices (project, component, hash) VALUES (?, ?, ?) RETURNING hash', project, r.id, hash).length > 0;
        if (fresh) this.send(project, `person:${old.record.person}`, `The component "${r.id}" changed. You answer for it. Your ${old.record.type} (record ${old.record.seq}) is void for the new content.`, { aha: 'component_changed', component: r.id, hash });
      }
    });
    return { components: records.length, problems };
  }

  /** R22: who owns what, by ID, file, domain or text. */
  private search(project: string, q: URLSearchParams) {
    const { records, broken } = this.registry(project);
    const by = (n: string) => q.get(n) ?? undefined;
    return findComponents(records, { id: by('id'), file: by('file'), domain: by('domain'), text: by('q') }).map((r) => ({ ...r, valid: !broken.has(r.id), message_to: r.owner && !broken.has(r.id) ? `person:${r.owner}` : null }));
  }

  /** A hub message; the front door gives it to the space of the project (web.ts deliver). */
  private send(project: string, to: string, body: string, data: unknown): void {
    this.db.all('INSERT INTO aha_outbox (key, project, recipient, body, data, at) VALUES (?, ?, ?, ?, ?, ?)', crypto.randomUUID(), project, to, body.slice(0, LIMIT.message), JSON.stringify(data), this.now());
  }

  // ── Plans ────────────────────────────────────────────────────────────────────────────────────────

  private plan(project: string, id: string, version?: number): Row {
    const row = version === undefined
      ? this.db.all('SELECT * FROM aha_plans WHERE project = ? AND id = ? ORDER BY version DESC LIMIT 1', project, id)[0]
      : this.db.all('SELECT * FROM aha_plans WHERE project = ? AND id = ? AND version = ?', project, id, version)[0];
    return row ?? refuse(404, 'no_plan', `There is no plan "${id}"${version === undefined ? '' : ` with version ${version}`} in the project ${project}.`);
  }
  private check(project: string, bundle: Bundle): PlanCheck {
    const { records, broken } = this.registry(project);
    return checkPlan(bundle, records, broken);
  }

  private async submitPlan(req: AhaRequest): Promise<HubResponse> {
    const b = obj(req.body);
    const form = bundleForm(b.bundle);
    if (form.length) refuse(422, 'bad_plan', 'The plan has a bad form.', { problems: form.slice(0, 50) });
    const bundle = b.bundle as Bundle;
    const stored = JSON.stringify(bundle);
    if (utf8(stored).length > LIMIT.bundle) refuse(413, 'too_large', 'The plan with its notes is too large.');
    const note = b.note === undefined ? null : str(b.note, 'note', 2000);
    if (b.components !== undefined) await this.putRegistry(req.project, b.components);
    const check = this.check(req.project, bundle);
    if (!check.ok) refuse(422, 'check_failed', 'The plan check failed. The person did not get this plan.', { problems: check.problems });
    const parts = planParts(bundle, this.registry(req.project).records);
    const hash = await bundleHash(bundle, parts);
    return this.write(() => {
      const last = this.db.all('SELECT version, hash, state FROM aha_plans WHERE project = ? AND id = ? ORDER BY version DESC LIMIT 1', req.project, bundle.plan.id)[0];
      if (last && last.hash === hash) {
        if (last.state === 'changes' || last.state === 'refused') refuse(409, 'unchanged', 'The person decided about this content already. Change the plan first.', { state: last.state });
        return ok({ id: bundle.plan.id, version: Number(last.version), hash, state: last.state, existed: true });
      }
      const version = Number(last?.version ?? 0) + 1;
      this.db.all("UPDATE aha_plans SET state = 'replaced' WHERE project = ? AND id = ? AND state = 'waiting'", req.project, bundle.plan.id);
      this.db.all("INSERT INTO aha_plans (project, id, version, hash, title, bundle, parts, note, state, agent, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)", req.project, bundle.plan.id, version, hash, bundle.plan.title, stored, JSON.stringify(parts), note, req.agent, this.now());
      return ok({ id: bundle.plan.id, version, hash, state: 'waiting' }, 201);
    });
  }

  private version(q: URLSearchParams, name = 'version'): number | undefined {
    const v = q.get(name);
    if (v === null) return undefined;
    return /^\d{1,6}$/.test(v) ? Number(v) : refuse(422, 'invalid', `${name} must be a number.`);
  }

  /** What the agent waits for: the state, and the message of the person when there is a decision. */
  private status(project: string, id: string, q: URLSearchParams) {
    const p = this.plan(project, id, this.version(q));
    return { kind: 'plan', project, id, version: Number(p.version), hash: p.hash, state: p.state, message: p.message ?? null, person: p.person ?? null, decided_at: iso(p.decided_at) };
  }

  private planView(project: string, id: string, q: URLSearchParams) {
    const p = this.plan(project, id, this.version(q));
    const version = Number(p.version);
    const bundle = parse<Bundle>(p.bundle);
    const versions: Row[] = this.db.all('SELECT version, hash, state, agent, note, at, person, decided_at FROM aha_plans WHERE project = ? AND id = ? ORDER BY version', project, id).map((v) => ({ ...v, at: iso(v.at), decided_at: iso(v.decided_at) }));
    // The difference starts at the last version that the person decided about: a version that was only replaced could
    // hide a change from the person.
    const from = this.version(q, 'from') ?? versions.filter((v) => Number(v.version) < version && v.decided_at).map((v) => Number(v.version)).at(-1);
    const textOf = (r: Row) => planText(parse<Bundle>(r.bundle), parse<Part[]>(r.parts));
    const build = this.db.all('SELECT v FROM aha_meta WHERE k = ?', `build:${project}:${id}`)[0];
    return {
      ...this.status(project, id, new URLSearchParams({ version: String(version) })),
      title: p.title, summary: bundle.plan.summary, agent: p.agent, note: p.note, at: iso(p.at), latest: version === Number(versions.at(-1)!.version), versions,
      spec: bundle.spec, notes: bundle.notes, check: this.check(project, bundle), comments: this.comments(project, 'plan', id),
      diff: from === undefined || from === version ? null : { from, ...lineDiff(textOf(this.plan(project, id, from)), textOf(p)) },
      text: textOf(p), parts_changed: this.partsChanged(project, p),
      build: build ? parse(build.v) : null,
    };
  }

  /** The components of a version that are not the same in the registry now (R25). */
  partsChanged(project: string, p: Row): string[] {
    const now = new Map(planParts(parse<Bundle>(p.bundle), this.registry(project).records).map((x) => [x.id, canonical(x)]));
    return parse<Part[]>(p.parts).filter((x) => now.get(x.id) !== canonical(x)).map((x) => x.id);
  }

  /** R13, R25: a build starts only from the newest version, when a person approved exactly this content. */
  private async build(req: AhaRequest, id: string): Promise<HubResponse> {
    const b = obj(req.body);
    const hash = str(b.hash, 'hash', 100);
    if (b.components !== undefined) await this.putRegistry(req.project, b.components);
    const p = this.plan(req.project, id);
    // Two proofs: the state, and the signed record of the person in the ledger.
    const record = this.records(req.project).some((r) => r.type === 'plan_approved' && r.subject.kind === 'plan' && r.subject.id === id && r.subject.hash === p.hash);
    if (p.state !== 'approved' || !record) refuse(409, 'not_approved', `No person approved version ${p.version} of the plan. Its state is "${p.state}" (R13).`, { state: p.state, version: p.version });
    if (p.hash !== hash) refuse(409, 'plan_changed', 'The plan changed after the approval. Submit it again. It needs a new approval (R25).', { approved: p.hash });
    const bundle = parse<Bundle>(p.bundle);
    const changed = this.partsChanged(req.project, p);
    if (changed.length) refuse(409, 'component_changed', `After the approval, these components changed: ${changed.join(', ')}. Submit the plan again. It needs a new approval (R25).`, { components: changed });
    const check = this.check(req.project, bundle);
    if (!check.ok) refuse(409, 'check_failed', 'The plan was approved, but its check fails now. A component changed.', { problems: check.problems });
    // The front door makes these tasks in the space of the project (one for each system) and adds their IDs.
    const tasks = check.systems.map((s) => ({
      ext: `aha:${id}:${s.id}`, title: `${bundle.plan.title}: ${s.title}`.slice(0, 500), kind: 'aha-system', labels: ['aha', id], data: { aha: { plan: id, version: p.version, system: s.id, hash } },
      context: [
        `One system of the approved plan "${id}", version ${p.version}.`, s.description, `Covers: ${s.covers.join(', ')} of ${bundle.spec.path}.`, `Step ${s.step}: ${s.step_name}.`,
        ...s.components.map((c) => `Component ${c.id}: ${c.class}, score ${c.score}. ${c.owner ? `Ask person:${c.owner} before you change it.` : 'Nobody answers for it yet.'}`),
        ...s.new_components.map((c) => `New component ${c.id}: ${c.purpose} A person must review it: aha review submit ${c.id}.`), `Research: ${s.research}`,
      ].join('\n\n').slice(0, 200_000),
    }));
    const before = this.db.all('SELECT v FROM aha_meta WHERE k = ?', `build:${req.project}:${id}`)[0];
    return ok({ plan: id, version: Number(p.version), hash, tasks, before: before ? parse<{ tasks: unknown[] }>(before.v).tasks : [] });
  }

  private async decidePlan(req: AhaRequest, id: string, person: string): Promise<HubResponse> {
    const b = obj(req.body);
    const decision = b.decision as Decision;
    if (!Object.hasOwn(STATE, String(decision))) refuse(422, 'invalid', 'decision = approve, changes or refuse.');
    const comment = b.comment === undefined || b.comment === '' ? null : str(b.comment, 'comment', LIMIT.comment);
    /** Run before the signature and again in the transaction: the agent can submit a new version at any time. */
    const ready = () => {
      const p = this.plan(req.project, id);
      if (p.version !== b.version || p.hash !== b.hash) refuse(409, 'version_changed', `Version ${p.version} is the newest. Read it first. You decided about version ${String(b.version)}.`);
      if (p.state !== 'waiting') refuse(409, 'decided', `This version has a decision already: ${p.state}.`);
      const open = this.comments(req.project, 'plan', id).filter((c) => !c.resolved);
      if (decision === 'approve' && open.length) refuse(409, 'open_comments', `${open.length} comments are open. Resolve them, or ask for changes.`);
      if (decision !== 'approve' && !comment && !open.length) refuse(422, 'comment_needed', 'Write a comment, so that the agent knows what to change (R24).');
      if (decision === 'approve') {
        const changed = this.partsChanged(req.project, p);
        if (changed.length) refuse(409, 'component_changed', `These components changed after the agent submitted the plan: ${changed.join(', ')}. Ask the agent to submit it again.`, { components: changed });
        const check = this.check(req.project, parse<Bundle>(p.bundle));
        if (!check.ok) refuse(409, 'check_failed', 'The check of this plan fails now. A component changed.', { problems: check.problems });
      }
      return { p, open };
    };
    const { p } = ready();
    const type = ({ approve: 'plan_approved', changes: 'plan_changes', refuse: 'plan_refused' } as const)[decision];
    const record = await this.nextRecord(req.project, type, person, { kind: 'plan', id, version: Number(p.version), hash: String(p.hash) });
    return this.write(() => {
      const { open } = ready();
      const next = { approve: `Start the build: aha build start ${id}`, changes: `Change the plan. Then submit it again: aha plan submit ${id} --wait`, refuse: 'Do not build this plan.' }[decision];
      const message = this.message(`Plan "${id}", version ${p.version}: ${{ approve: 'approved', changes: 'the person asks for changes', refuse: 'refused' }[decision]}.`, comment, open, next, `aha plan status ${id} --json`);
      this.store(record);
      this.db.all('UPDATE aha_plans SET state = ?, person = ?, decided_at = ?, message = ? WHERE project = ? AND id = ? AND version = ?', STATE[decision], person, this.now(), message, req.project, id, p.version);
      this.send(req.project, String(p.agent), message, { aha: type, plan: id, version: p.version, hash: p.hash });
      return ok({ id, version: Number(p.version), state: STATE[decision], record: record.seq });
    });
  }
  private store(record: LedgerRecord): void {
    this.db.all('INSERT INTO aha_ledger (project, seq, record) VALUES (?, ?, ?)', record.project, record.seq, JSON.stringify(record));
  }

  // ── Comments ─────────────────────────────────────────────────────────────────────────────────────

  private comments(project: string, kind: string, ref: string) {
    return this.db.all('SELECT * FROM aha_comments WHERE project = ? AND kind = ? AND ref = ? ORDER BY id', project, kind, ref)
      .map((c) => ({ id: Number(c.id), version: Number(c.version), anchor: parse<Record<string, unknown>>(c.anchor), body: String(c.body), person: String(c.person), at: iso(c.at), resolved: c.resolved_at !== null }));
  }

  private addComment(req: AhaRequest, person: string): HubResponse {
    const b = obj(req.body);
    const kind = b.kind === 'plan' ? 'plan' : refuse(422, 'invalid', 'kind = plan.');
    const ref = str(b.id, 'id', 60);
    const p = this.plan(req.project, ref, Number(b.version));
    const a = obj(b.anchor ?? {});
    const anchor: Record<string, unknown> = {};
    if (a.system !== undefined) {
      anchor.system = str(a.system, 'anchor.system', 60);
      if (!parse<Bundle>(p.bundle).plan.systems.some((s) => s.id === anchor.system)) refuse(422, 'invalid', 'The plan has no such system.');
    }
    if (a.quote !== undefined) anchor.quote = str(a.quote, 'anchor.quote', 1000);
    const body = str(b.body, 'body', LIMIT.comment);
    return this.write(() => {
      const row = this.db.all('INSERT INTO aha_comments (project, kind, ref, version, anchor, body, person, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id', req.project, kind, ref, p.version, JSON.stringify(anchor), body, person, this.now())[0]!;
      return ok({ id: Number(row.id) }, 201);
    });
  }

  private resolve(req: AhaRequest, id: number): HubResponse {
    const done = obj(req.body ?? {}).resolved !== false;
    const row = this.write(() => this.db.all('UPDATE aha_comments SET resolved_at = ? WHERE id = ? AND project = ? RETURNING id', done ? this.now() : null, id, req.project)[0]);
    return row ? ok({ id, resolved: done }) : refuse(404, 'no_comment', 'There is no such comment.');
  }

  /** R27: the decision and every open comment as one message. */
  private message(head: string, comment: string | null, open: { anchor: Record<string, unknown>; body: string; version: number }[], next: string, more: string): string {
    const parts = open.map((c, i) => {
      const a = c.anchor;
      const where = [a.system && `system ${a.system}`, a.file && `${a.file}${a.line ? `, line ${a.line}` : ''}`].filter(Boolean).join(', ');
      return `${i + 1}. ${where ? `[${where}] ` : ''}${a.quote ? `"${a.quote}": ` : ''}${c.body}`;
    });
    const out = [head, ...(comment ? [comment] : []), ...parts, next].join('\n\n');
    if (out.length <= LIMIT.message) return out;
    const tail = `\n\n(The message is cut. Read all of it: ${more})\n\n${next}`;
    return out.slice(0, LIMIT.message - tail.length) + tail;
  }

  // ── The inbox ────────────────────────────────────────────────────────────────────────────────────

  /**
   * R23: what waits for the person, in all projects, the oldest first. Each project has its own limit and says how
   * many rows are not shown, so one busy project cannot hide the plan of another. The front door adds the messages.
   */
  private inbox(only: string | null) {
    const max = only ? 500 : 50;
    const rows = this.db.all(
      `SELECT * FROM (SELECT project, id, version, title, agent, at, ROW_NUMBER() OVER (PARTITION BY project ORDER BY at, id) AS n, COUNT(*) OVER (PARTITION BY project) AS total
       FROM aha_plans WHERE state = 'waiting' AND (? IS NULL OR project = ?)) WHERE n <= ? ORDER BY at, project, id`, only, only, max);
    const more = new Map(rows.filter((r) => Number(r.total) > max).map((r) => [String(r.project), Number(r.total) - max]));
    return {
      waiting: rows.map((r) => ({ kind: 'plan', project: r.project, id: r.id, version: r.version, title: r.title, agent: r.agent, at: iso(r.at) })),
      more: [...more].map(([project, count]) => ({ kind: 'plan', project, count })),
    };
  }
}

/** The stored form of a secret token: never the token itself. */
export const tokenHash = (token: string): Promise<string> => sha256(`aha-token\n${token}`);
