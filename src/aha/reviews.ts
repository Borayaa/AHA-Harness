// Code reviews (R5, R6, R26, R31). The agent sends the full files of its components, never a patch. The server makes
// the difference itself: from the last content that a person read, or from nothing. So an agent cannot hide a line, and
// the hash in the ledger is the hash of exactly what the person saw.
import { canonical, contentHash, hashOf, utf8, type Card } from './canon.ts';
import { checkForm, type ComponentRecord } from './component.ts';
import { lineDiff } from './diff.ts';
import { evidenceFor, type LedgerRecord } from './ledger.ts';
import { ID, iso, LIMIT, obj, parse, refuse, str, type Aha, type AhaRequest, type Kind } from './store.ts';

/** R26, Q160: more changed lines than this is no careful reading. */
export const MAX_LINES = 400;

export const REVIEW_SCHEMA = `
CREATE TABLE IF NOT EXISTS aha_reviews (project TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL, hash TEXT NOT NULL, title TEXT NOT NULL, authorship INTEGER NOT NULL, data TEXT NOT NULL, lines INTEGER NOT NULL, note TEXT, state TEXT NOT NULL, agent TEXT NOT NULL, at INTEGER NOT NULL, person TEXT, decided_at INTEGER, message TEXT, PRIMARY KEY (project, id, version));
CREATE INDEX IF NOT EXISTS aha_reviews_state ON aha_reviews(state, at);
CREATE TABLE IF NOT EXISTS aha_viewed (project TEXT NOT NULL, review TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (project, review, hash));
CREATE TABLE IF NOT EXISTS aha_read (project TEXT NOT NULL, component TEXT NOT NULL, hash TEXT NOT NULL, files TEXT NOT NULL, PRIMARY KEY (project, component, hash));
`;

interface ReviewFile { component: string; path: string; old: string | null; hash: string }
interface ReviewData {
  /** `contents`: every file of the component as submitted, with its card. */
  components: { id: string; hash: string; record: ComponentRecord; contents: [string, string][]; /** The content hash that the difference starts from. */ base: string | null }[];
  /** The files that are different from the last read content. */
  files: ReviewFile[];
  tests: { command: string; result: string } | null;
}
const newText = (d: ReviewData, f: ReviewFile): string | null => d.components.find((c) => c.id === f.component)?.contents.find(([p]) => p === f.path)?.[1] ?? null;

/**
 * What the component says about itself, as a text that the person reads and marks like a file. A further line of a value
 * starts with "  | ", so two different components never give the same text.
 */
export const cardText = (c: Card & { files: string[] }): string => ([['Name', c.name], ['Purpose', c.purpose], ['Interface', c.interface], ['Domains', [...c.domains].sort().join(', ')], ...[...c.files].sort().map((f) => ['File', f])] as [string, string][])
  .map(([k, v]) => `${k}: ${v.split('\n').join('\n  | ')}\n`).join('');
/** The name of that text in the list of files. It starts with "/", so no real path can be the same (safePath). */
export const CARD = '/About this component';

/** Lines as a person reads them: every sign that ends a line counts, and a long line counts for each 200 characters. */
export const readLines = (s: string): number => s.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/).reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 200)), 0);

/**
 * The newest content that a person accepted, or null. For an authorship only an earlier authorship counts: a person who
 * reviewed the code of an agent did not write it.
 */
function lastRead(host: Aha, project: string, ledger: LedgerRecord[], component: string, authorship: boolean): { hash: string; files: Map<string, string> } | null {
  for (const r of [...ledger].reverse()) {
    const c = r.subject.components?.find((x) => x.id === component);
    if (!c || !(r.type === 'authorship' || (r.type === 'review' && !authorship)) || evidenceFor(ledger, component, c.hash, r.type).state !== 'valid') continue;
    const row = host.db.all('SELECT files FROM aha_read WHERE project = ? AND component = ? AND hash = ?', project, component, c.hash)[0];
    if (row) return { hash: c.hash, files: new Map(parse<[string, string][]>(row.files)) };
  }
  return null;
}

export async function submitReview(host: Aha, req: AhaRequest) {
  const b = obj(req.body);
  const id = str(b.id, 'id', 60);
  if (!ID.test(id)) refuse(422, 'invalid', 'id = a-z 0-9 -, 60 characters at most.');
  const authorship = b.authorship === true;
  const note = b.note === undefined ? null : str(b.note, 'note', 2000);
  const t = b.tests === undefined ? null : obj(b.tests);
  const tests = t && { command: str(t.command, 'tests.command', 500), result: str(t.result, 'tests.result', 10_000) };
  if (!authorship && !tests) refuse(422, 'tests_needed', 'Say which tests you ran and their result. The person confirms them.');
  if (b.components !== undefined) await host.putRegistry(req.project, b.components);
  const sent = b.files;
  if (!Array.isArray(sent) || !sent.length || sent.length > 40) refuse(422, 'invalid', 'files = [{component, contents: {path: text}}], 40 components at most.');
  const { records } = host.registry(req.project);
  const ledger = host.records(req.project);
  const data: ReviewData = { components: [], files: [], tests };
  let lines = 0;
  for (const s of sent as unknown[]) {
    const o = obj(s);
    const record = records.find((r) => r.id === o.component);
    if (!record) return refuse(422, 'unknown_component', `The component "${String(o.component).slice(0, 60)}" is not in the registry.`);
    if (checkForm(record).some((p) => p.code === 'bad_field')) refuse(422, 'bad_registry', `The record of "${record.id}" has a bad form.`);
    if (data.components.some((c) => c.id === record.id)) refuse(422, 'invalid', `"${record.id}" is two times in the review.`);
    if (!record.files.length) refuse(422, 'no_files', `"${record.id}" has no files in this repository. A person cannot read it here.`);
    const contents = obj(o.contents);
    const names = Object.keys(contents).sort();
    if (canonical(names) !== canonical([...record.files].sort())) refuse(422, 'wrong_files', `The review must have each file of "${record.id}", and no other file.`);
    const files = names.map((path) => ({ path, content: contents[path] }));
    if (!files.every((f): f is { path: string; content: string } => typeof f.content === 'string')) return refuse(422, 'invalid', 'Each content must be a text.');
    const hash = await contentHash(record, files);
    if (hash !== record.hash) refuse(422, 'hash_stale', `The files of "${record.id}" do not agree with the hash in its record. Run "aha component hash ${record.id} --write".`);
    const last = lastRead(host, req.project, ledger, record.id, authorship);
    const old = last?.files;
    const before = data.files.length;
    const now = new Map([[CARD, cardText(record)], ...files.map((f) => [f.path, f.content] as [string, string])]);
    for (const path of new Set([...now.keys(), ...(old?.keys() ?? [])])) {
      const [from, to] = [old?.get(path) ?? null, now.get(path) ?? null];
      if (from === to) continue;
      const d = lineDiff(from ?? '', to ?? '', 0);
      for (const h of d.hunks) for (const l of h.lines) lines += readLines(l.s);
      data.files.push({ component: record.id, path, old: from, hash: await hashOf([record.id, path, from, to]) });
    }
    // Each component needs a part that the person reads here. Otherwise a decision would cover code that is not shown.
    if (data.files.length === before) refuse(409, 'unchanged', `A person accepted this content of "${record.id}" already. Leave it out, or run "aha ledger pull".`, { component: record.id });
    data.components.push({ id: record.id, hash, record, contents: [...now], base: last?.hash ?? null });
  }
  if (!authorship && lines > MAX_LINES) refuse(422, 'too_many_lines', `The review has ${lines} changed lines. ${MAX_LINES} is the limit. Divide it into smaller components (R26).`, { lines });
  const stored = JSON.stringify(data);
  if (utf8(stored).length > LIMIT.bundle) refuse(413, 'too_large', 'The files of this review are too large.');
  const hash = await hashOf({ authorship, components: data.components.map((c) => ({ id: c.id, hash: c.hash })), files: data.files.map((f) => f.hash), tests });
  const title = data.components.map((c) => c.record.name).join(', ').slice(0, 200);
  return host.newVersion('review', req, id, hash, (version) => host.db.all(
    "INSERT INTO aha_reviews (project, id, version, hash, title, authorship, data, lines, note, state, agent, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)",
    req.project, id, version, hash, title, authorship ? 1 : 0, stored, lines, note, req.agent, host.now()), true);
}

const viewed = (host: Aha, project: string, id: string): Set<string> => new Set(host.db.all('SELECT hash FROM aha_viewed WHERE project = ? AND review = ?', project, id).map((r) => String(r.hash)));

export function reviewView(host: Aha, project: string, id: string, q: URLSearchParams) {
  const r = host.row('review', project, id, host.version(q));
  const data = parse<ReviewData>(r.data);
  const seen = viewed(host, project, id);
  const versions = host.versions('review', project, id);
  const files = data.files.map((f) => {
    const now = newText(data, f);
    return { component: f.component, path: f.path, status: f.old === null ? 'added' : now === null ? 'deleted' : 'changed', viewed: seen.has(f.hash), ...lineDiff(f.old ?? '', now ?? '', q.get('context') === 'all' ? 1e6 : 3) };
  });
  return {
    ...host.statusOf('review', r), title: r.title, note: r.note, agent: r.agent, at: iso(r.at), authorship: r.authorship === 1, tests: data.tests, lines: Number(r.lines), max_lines: MAX_LINES,
    latest: Number(r.version) === Number(versions.at(-1)!.version), versions, components: data.components.map((c) => c.record), evidence: host.evidence(project, data.components.map((c) => c.id), new Map(data.components.map((c) => [c.id, c.hash]))), files, viewed: files.filter((f) => f.viewed).length, comments: host.comments(project, 'review', id),
  };
}

/** The person marks a file. The mark belongs to its content: a changed file in the next version needs a new one. */
export function markViewed(host: Aha, req: AhaRequest, id: string) {
  const b = obj(req.body);
  const r = host.row('review', req.project, id);
  if (r.version !== b.version) refuse(409, 'version_changed', `Version ${r.version} is the newest. Read it first.`);
  const f = parse<ReviewData>(r.data).files.find((x) => x.component === b.component && x.path === b.path);
  if (!f) return refuse(404, 'no_file', 'The review has no such file.');
  if (b.viewed === false) host.write(() => host.db.all('DELETE FROM aha_viewed WHERE project = ? AND review = ? AND hash = ?', req.project, id, f.hash));
  else host.write(() => host.db.all('INSERT OR IGNORE INTO aha_viewed (project, review, hash) VALUES (?, ?, ?)', req.project, id, f.hash));
  return { path: f.path, viewed: b.viewed !== false };
}

export const reviewKind: Kind = {
  table: 'aha_reviews',
  name: 'Review',
  canApprove(host, project, r, b) {
    const { files, components } = parse<ReviewData>(r.data);
    // The person read the difference to a base. When another decision changed the base, the difference is not true now.
    const ledger = host.records(project);
    const moved = components.filter((c) => (lastRead(host, project, ledger, c.id, r.authorship === 1)?.hash ?? null) !== c.base).map((c) => c.id);
    if (moved.length) refuse(409, 'base_changed', `After the agent submitted this review, there was another decision about: ${moved.join(', ')}. The agent must submit it again.`, { components: moved });
    const seen = viewed(host, project, String(r.id));
    const left = files.filter((f) => !seen.has(f.hash));
    if (left.length) refuse(409, 'not_viewed', `${left.length} of ${files.length} files are not marked as viewed (R26).`, { files: left.map((f) => f.path) });
    if (r.authorship === 1 ? b.authorship_confirmed !== true : b.tests_confirmed !== true) refuse(409, 'not_confirmed', r.authorship === 1 ? 'Confirm that you wrote this code (R31).' : 'Confirm that you ran the tests, or that you saw them pass (R26).');
  },
  approved(host, project, r) {
    // The next review of this component shows only what is different from here.
    for (const c of parse<ReviewData>(r.data).components) host.db.all('INSERT OR REPLACE INTO aha_read (project, component, hash, files) VALUES (?, ?, ?, ?)', project, c.id, c.hash, JSON.stringify(c.contents));
  },
  record: (decision, r) => (decision === 'approve' ? (r.authorship === 1 ? 'authorship' : 'review') : decision === 'changes' ? 'review_changes' : 'review_refused'),
  subject: (r, decision) => ({
    components: parse<ReviewData>(r.data).components.map((c) => ({ id: c.id, hash: c.hash })), changed_lines: Number(r.lines),
    ...(decision === 'approve' && r.authorship !== 1 ? { tests_confirmed: true } : {}),
  }),
  next: (id) => ({ approve: 'Write the record to git: aha ledger pull. Then run: aha check.', changes: `Change the code. Then submit it again: aha review submit … --id ${id} --wait`, refuse: 'Do not use this code.' }),
  anchor(r, a) {
    if (a.path === undefined) return {};
    const f = parse<ReviewData>(r.data).files.find((x) => x.component === a.component && x.path === a.path);
    if (!f) return refuse(422, 'invalid', 'The review has no such file.');
    if (a.line === undefined) return { component: f.component, path: f.path };
    if (!Number.isInteger(a.line) || (a.line as number) < 1 || (a.side !== 'old' && a.side !== 'new')) refuse(422, 'invalid', 'anchor = {component, path, line, side: old|new}.');
    return { component: f.component, path: f.path, line: a.line, side: a.side };
  },
};
