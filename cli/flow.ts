// The commands that talk to the server: plans, the build, the ledger, and the decisions of the person.
import { visible } from '../app/text.js';
import { asText, hashOf, isObj } from '../src/aha/canon.ts';
import { CLASSES, checkForm, withClass, type ComponentRecord, type SourceClass } from '../src/aha/component.ts';
import { evidenceFor, fingerprint, verifyLedger, type PublicKey } from '../src/aha/ledger.ts';
import { bundleForm, bundleHash, checkPlan, planParts, planSkeleton, type Bundle, type Plan, type PlanProblem } from '../src/aha/plan.ts';
import { asPerson, hub, HOST, projectOf, type Answer } from './hub.ts';
import { EXIT, need, text, type Command, type Ctx, type Result } from './types.ts';
import { UserError } from './repo.ts';
import type { Diff } from '../src/aha/diff.ts';

const PLAN_ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
export const id = (v: string | undefined, what = 'The ID'): string => {
  const s = need(v, what);
  if (!PLAN_ID.test(s)) throw new UserError('ID = a-z 0-9 -, 60 characters at most.');
  return s;
};
const readText = (c: Ctx, path: string): string => {
  const b = c.repo.bytes(path);
  if (!b) throw new UserError(`${path} does not exist, or it is not a normal file in the repository.`);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch {
    throw new UserError(`${path} is not UTF-8 text.`);
  }
};

const lines = (ps: PlanProblem[]) => ps.map((p) => `FAIL ${p.system ?? 'plan'}: ${p.message} [${p.code}]`).join('\n');
/** The answer when the server refused a step. */
export const refused = (r: Answer): Result => ({ code: EXIT.failed, json: { ok: false, ...r.json }, text: `${String(r.json.message ?? 'The server refused this.')}${Array.isArray(r.json.problems) ? `\n${(r.json.problems as { system?: string; component?: string; message: string; code: string }[]).map((p) => `FAIL ${p.system ?? p.component ?? 'plan'}: ${p.message} [${p.code}]`).join('\n')}` : ''}` });

function bundleOf(c: Ctx, plan: string): Bundle {
  const p = c.repo.json(`aha/plans/${plan}.json`);
  if (p === undefined) throw new UserError(`aha/plans/${plan}.json does not exist. Run "aha plan new".`);
  if (!isObj(p) || typeof p.spec !== 'string') throw new UserError(`aha/plans/${plan}.json has no spec.`);
  if (p.id !== plan) throw new UserError(`The plan in aha/plans/${plan}.json has another ID.`);
  const notes = [...new Set((Array.isArray(p.systems) ? p.systems : []).map((s) => (isObj(s) ? asText(s.research) : '')))].filter((n) => n && c.repo.bytes(n));
  return { plan: p as unknown as Plan, spec: { path: p.spec, text: readText(c, p.spec) }, notes: notes.map((path) => ({ path, text: readText(c, path) })) };
}

const CODE: Record<string, number> = { approved: EXIT.ok, changes: EXIT.changes, refused: EXIT.refused, waiting: EXIT.waiting, replaced: EXIT.waiting };

/** The state of a plan or a review → the exit code. With --wait it asks again, 240 seconds at most. */
export async function follow(c: Ctx, what: 'plans' | 'reviews', name: string, version?: number): Promise<Result> {
  const limit = Number(text(c, 'timeout') ?? 240);
  if (!Number.isInteger(limit) || limit < 1 || limit > 240) throw new UserError('--timeout = 1 to 240 seconds.');
  const end = c.io.now() + limit * 1000;
  for (;;) {
    const left = c.opt.wait ? Math.max(0, Math.ceil((end - c.io.now()) / 1000)) : 0;
    const r = await hub(c, 'GET', `/${what}/${name}?wait=${Math.min(25, left)}${version === undefined ? '' : `&version=${version}`}`);
    if (r.status !== 200) return refused(r);
    const state = String(r.json.state);
    if (state === 'waiting' && left > 0) continue;
    const word = { approved: 'approved', changes: 'the person asks for changes', refused: 'refused', waiting: 'still waiting for the person', replaced: 'replaced by a newer version' }[state] ?? state;
    return { code: CODE[state] ?? EXIT.failed, json: r.json, text: asText(r.json.message) || `${name}, version ${String(r.json.version)}: ${word}.` };
  }
}

const plan: Command = async (c) => {
  const [sub, first] = c.args;
  const { repo } = c;
  if (sub === 'new') {
    const name = id(first);
    const spec = repo.toRoot(c.io.cwd, need(text(c, 'spec'), '--spec'));
    if (repo.bytes(`aha/plans/${name}.json`)) throw new UserError(`The plan "${name}" exists already.`);
    const p = planSkeleton(name, text(c, 'title') ?? name, spec, readText(c, spec));
    repo.write(`aha/plans/${name}.json`, p);
    return { code: EXIT.ok, json: p, text: `Made aha/plans/${name}.json with ${p.systems.length} systems. Fill in each TODO. Then run "aha plan check ${name}".` };
  }
  if (sub === 'status') return follow(c, 'plans', id(first), text(c, 'version') ? Number(text(c, 'version')) : undefined);
  if (sub !== 'check' && sub !== 'submit') throw new UserError('Use: aha plan new|check|submit|status.');
  const name = id(first);
  const bundle = bundleOf(c, name);
  const form = bundleForm(bundle);
  const all = await repo.check(repo.config().project);
  let problems = form;
  let hash = '';
  if (!form.length) {
    // The class and the score come from the registry. A record with a problem cannot be in a plan.
    const broken = new Set(all.problems.flatMap((p) => (p.component ? [p.component] : [])));
    const formOk = (all.records as ComponentRecord[]).filter((r) => isObj(r) && CLASSES.includes(r.class) && isObj(r.grade));
    problems = checkPlan(bundle, formOk, broken).problems;
    hash = await bundleHash(bundle, planParts(bundle, formOk));
  }
  if (problems.length) return { code: EXIT.failed, json: { ok: false, problems }, text: `${lines(problems)}\nFAIL: ${problems.length} problems.` };
  if (sub === 'check') return { code: EXIT.ok, json: { ok: true, hash, problems: [] }, text: `OK: the plan "${name}" passes the check.` };
  const r = await hub(c, 'POST', '/plans', { bundle, components: await repo.snapshot(), ...(text(c, 'note') ? { note: text(c, 'note') } : {}) });
  if (r.status >= 300) return refused(r);
  if (!c.opt.wait) return { code: r.json.state === 'waiting' ? EXIT.waiting : EXIT.ok, json: r.json, text: `Submitted version ${String(r.json.version)} of "${name}". A person must approve it: aha plan status ${name} --wait` };
  return follow(c, 'plans', name, Number(r.json.version));
};

const build: Command = async (c) => {
  if (c.args[0] !== 'start') throw new UserError('Use: aha build start <plan>.');
  const name = id(c.args[1]);
  const bundle = bundleOf(c, name);
  const form = bundleForm(bundle);
  if (form.length) return { code: EXIT.failed, json: { ok: false, problems: form }, text: lines(form) };
  const records = c.repo.components().records.filter((r) => !checkForm(r).length) as ComponentRecord[];
  const r = await hub(c, 'POST', `/plans/${name}/build`, { hash: await bundleHash(bundle, planParts(bundle, records)), components: await c.repo.snapshot() });
  if (r.status !== 200) return refused(r);
  const dropped = r.json.dropped as { id: number; system: string }[];
  const tasks = r.json.tasks as { id: number; system: string; existed: boolean }[];
  return { code: EXIT.ok, json: r.json, text: `The build can start. The hub has one task for each system:\n${tasks.map((t) => `#${t.id}\t${t.system}${t.existed ? '\t(existed)' : ''}`).join('\n')}${dropped.length ? `\nNot in the plan any more (do not build): ${dropped.map((t) => `#${t.id} ${t.system}`).join(', ')}` : ''}` };
};

const ledger: Command = async (c) => {
  if (c.args[0] !== 'pull') throw new UserError('Use: aha ledger pull.');
  const { repo } = c;
  const project = projectOf(c);
  const r = await hub(c, 'GET', '/ledger');
  if (r.status !== 200) return refused(r);
  const key = r.json.key as PublicKey;
  const records = r.json.records as { seq: number }[];
  const print = await fingerprint(key);
  // A key file that nobody can read counts as another key.
  let old: unknown;
  try { old = repo.key(); } catch { old = null; }
  const mine = old === undefined ? null : isObj(old) && typeof old.x === 'string' ? await fingerprint({ kty: 'OKP', crv: 'Ed25519', x: old.x }) : 'not readable';
  if (mine !== null && mine !== print && text(c, 'accept-key') !== print) {
    return { code: EXIT.failed, json: { ok: false, error: 'key_changed', repository: mine, server: print }, text: `The key of the server (${print}) is not the key in the repository (${mine}).\nCompare it with the fingerprint in the app. If it is right: aha ledger pull --accept-key ${print}` };
  }
  const checked = await verifyLedger(records, key, project, r.json.head ?? undefined);
  if (checked.problems.length) return { code: EXIT.failed, json: { ok: false, problems: checked.problems }, text: checked.problems.map((p) => `FAIL ledger: ${p.message}`).join('\n') };
  // The ledger only grows. A server that forgot records is not the server that a person used.
  const here = (await repo.ledger(project)).good;
  const theirs = await Promise.all(checked.good.map(hashOf));
  const lost = mine === print && !c.opt.replace ? (await Promise.all(here.map(hashOf))).filter((x, i) => theirs[i] !== x).length : 0;
  if (lost) return { code: EXIT.failed, json: { ok: false, error: 'records_lost', lost }, text: `The server does not have ${lost} signed records that are in git. Nothing changed. Ask the person. To take the ledger of the server: aha ledger pull --replace` };
  repo.replaceLedger(key, records, r.json.head ?? null);
  // The class follows from the evidence: a component with a record of its present content goes up.
  const lifted: { id: string; class: SourceClass; score: number }[] = [];
  for (const v of (await repo.check(project)).records) {
    const rec = v as ComponentRecord;
    const now = isObj(v) && isObj(rec.grade) && Array.isArray(rec.files) && Array.isArray(rec.domains) ? await repo.hash(rec, rec.files) : null;
    if (!now) continue;
    const by = (t: 'review' | 'authorship') => evidenceFor(checked.good, rec.id, now, t);
    const [a, b] = [by('authorship'), by('review')];
    const [cls, e] = a.state === 'valid' ? (['human_written', a] as const) : (['human_reviewed', b] as const);
    if (e.state !== 'valid' || CLASSES.indexOf(cls) > CLASSES.indexOf(rec.class) || (rec.class === cls && rec.hash === now && rec.owner === e.record.person)) continue;
    const next = { ...withClass(rec, cls, e.record.person), hash: now };
    repo.write(`components/${rec.id}/component.json`, next);
    lifted.push({ id: rec.id, class: cls, score: next.score });
  }
  return { code: EXIT.ok, json: { ok: true, records: records.length, key: print, lifted }, text: `${records.length} ledger records. Key: ${print}.${lifted.map((l) => `\n${l.id} is now ${l.class}, score ${l.score}.`).join('')}` };
};

// ── The person ──────────────────────────────────────────────────────────────────────────────────────

interface Waiting { kind: string; project: string; id: string; version: number; title: string; agent: string; at: string }

const inbox: Command = async (c) => {
  const r = await hub(c, 'GET', '/inbox');
  if (r.status !== 200) return refused(r);
  const rows = r.json.waiting as Waiting[];
  const messages = r.json.messages as { project: string; sender: string; body: string }[];
  const out = [...rows.map((w) => `${w.kind}\t${w.project}\t${w.id}\tversion ${w.version}\tfrom ${w.agent}\t${w.title}`), ...messages.map((m) => `message\t${m.project}\tfrom ${m.sender}\t${m.body.split('\n')[0]!}`)];
  const more = [...(r.json.more as { project: string; kind: string; count: number }[]).map((m) => `… and ${m.count} more (${m.kind}) in ${m.project}: aha open`), ...(r.json.failed as string[]).map((p) => `The messages of ${p} did not load.`)];
  return { code: EXIT.ok, json: r.json, text: [...(out.length ? out : ['Nothing waits for you.']), ...more].join('\n') };
};

type What = 'plan' | 'review';
/** The plan or the review with this ID. When both exist, the one that waits; when both wait, --kind selects. */
async function find(get: (path: string) => Promise<Answer>, c: Ctx, name: string): Promise<{ kind: What; r: Answer }> {
  const asked = text(c, 'kind');
  if (asked !== undefined && asked !== 'plan' && asked !== 'review') throw new UserError('--kind = plan or review.');
  const kinds: What[] = asked ? [asked] : ['plan', 'review'];
  const all = await Promise.all(kinds.map(async (kind) => ({ kind, r: await get(`/${kind}s/${name}`) })));
  const found = all.filter((x) => x.r.status === 200);
  if (found.length < 2) return found[0] ?? all[0]!;
  const waiting = found.filter((x) => x.r.json.state === 'waiting');
  if (waiting.length !== 1) throw new UserError(`A plan and a review have the ID "${name}". Add --kind plan or --kind review.`);
  return waiting[0]!;
}

function reviewLines(j: Record<string, unknown>): string {
  const files = j.files as { component: string; path: string; status: string; viewed: boolean; added: number; removed: number; hunks: { gap: number; lines: { t: string; a: number | null; b: number | null; s: string }[] }[] }[];
  const tests = j.tests as { command: string; result: string } | null;
  const comments = j.comments as { anchor: { path?: string; line?: number }; body: string; resolved: boolean }[];
  return [
    `Review ${String(j.id)}, version ${String(j.version)}: ${String(j.title)}${j.authorship ? ' (confirm the authorship)' : ''}`, `State: ${String(j.state)}. ${String(j.lines)} changed lines. ${String(j.viewed)} of ${files.length} files viewed.`,
    ...(tests ? ['The agent says that it ran:', quoted(`${tests.command}\n${tests.result}`)] : []),
    ...files.flatMap((f) => ['', `=== ${f.component}: ${f.path} (${f.status}, +${f.added} -${f.removed})${f.viewed ? ' [viewed]' : ''}`, ...f.hunks.flatMap((h) => [...(h.gap ? [`    … ${h.gap} lines without a change`] : []), ...h.lines.map((l) => `${String(l.b ?? l.a).padStart(5)} ${l.t} ${l.s}`)])]),
    ...(comments.length ? ['', 'Comments:', ...comments.map((x) => `- [${x.resolved ? 'resolved' : 'open'}] ${x.anchor.path ? `${x.anchor.path}${x.anchor.line ? `:${x.anchor.line}` : ''}: ` : ''}${x.body}`)] : []),
  ].join('\n');
}

/** Each line of an agent gets a mark, so its text cannot look like a line of this program. */
const quoted = (t: string): string => t.split('\n').map((l) => `│ ${l}`).join('\n');
export const diffText = (d: Diff): string => [...d.hunks.flatMap((h) => [...(h.gap ? [`… ${h.gap} lines without a change`] : []), ...h.lines.map((l) => `${String(l.b ?? l.a).padStart(5)} ${l.t} ${l.s.replaceAll('\n', ' ')}`)]), ...(d.tail ? [`… ${d.tail} lines without a change`] : [])].join('\n');

/** Everything that an approval signs, and nothing left out: the text is the same that the server hashes. */
function planLines(j: Record<string, unknown>): string {
  const check = j.check as { ok: boolean; problems: PlanProblem[] };
  const comments = j.comments as { anchor: { system?: string }; body: string; resolved: boolean }[];
  const diff = j.diff as (Diff & { from: number }) | null;
  return [
    `Plan ${String(j.id)}, version ${String(j.version)}, from ${String(j.agent)}`, `State: ${String(j.state)}. Check: ${check.ok ? 'passed' : 'FAILED'}. Hash: ${String(j.hash)}`,
    ...(check.ok ? [] : [lines(check.problems)]), ...(j.note ? ['', 'The agent says:', quoted(String(j.note))] : []),
    '', 'The plan, the components, the spec and the notes:', quoted(String(j.text).trimEnd()),
    ...(diff ? ['', `Changes since version ${diff.from}, the last one that you decided about: +${diff.added} -${diff.removed}`, quoted(diffText(diff))] : []),
    ...(comments.length ? ['', 'Comments:', ...comments.map((x) => `- [${x.resolved ? 'resolved' : 'open'}] ${x.anchor.system ? `${x.anchor.system}: ` : ''}${x.body}`)] : []),
  ].join('\n');
}

const show: Command = async (c) => {
  const { kind, r } = await find((path) => hub(c, 'GET', `${path}?full=1`), c, id(c.args[0]));
  return r.status === 200 ? { code: EXIT.ok, json: r.json, text: kind === 'plan' ? planLines(r.json) : reviewLines(r.json) } : refused(r);
};

const open: Command = async (c) => {
  const url = `${text(c, 'url') ?? HOST}/app/${c.args[0] ? `${text(c, 'kind') === 'review' ? 'review' : 'plan'}/${projectOf(c)}/${id(c.args[0])}` : ''}`;
  return { code: EXIT.ok, json: { url }, text: url };
};

const decide = (decision: 'approve' | 'changes' | 'refuse'): Command => async (c) => {
  const name = id(c.args[0]);
  const comment = c.args[1];
  if (decision !== 'approve' && !comment) throw new UserError(`Say why: aha ${decision} ${name} "<comment>".`);
  const project = projectOf(c);
  return asPerson(c, `${{ approve: 'APPROVE', changes: 'Ask for changes to', refuse: 'REFUSE' }[decision]} "${name}" of the project ${project}.`, async (call) => {
    const { kind, r: seen } = await find((path) => call('GET', `/p/${project}${path}`), c, name);
    if (seen.status !== 200) return refused(seen);
    // R26: a person records a review only after each file is marked, and the marks are in the app.
    if (kind === 'review' && decision === 'approve') return { code: EXIT.failed, json: { ok: false, error: 'use_app' }, text: `Read and record a review in the app: ${text(c, 'url') ?? HOST}/app/review/${project}/${name}` };
    // The person sees what the decision is about after the password and before the last question.
    c.io.err(`${visible(kind === 'plan' ? planLines(seen.json) : reviewLines(seen.json))}\n`);
    if (decision === 'approve' && !(await c.io.confirm(`Approve version ${String(seen.json.version)}? Type yes: `))) return { code: EXIT.failed, json: { ok: false, error: 'not_confirmed' }, text: 'Nothing changed.' };
    if (c.opt.resolve) for (const x of (seen.json.comments as { id: number; resolved: boolean }[]).filter((y) => !y.resolved)) await call('POST', `/p/${project}/comments/${x.id}/resolve`, { resolved: true });
    const r = await call('POST', `/p/${project}/${kind}s/${name}/decide`, { decision, version: seen.json.version, hash: seen.json.hash, ...(comment ? { comment } : {}) });
    return r.status === 200 ? { code: EXIT.ok, json: r.json, text: `Done: ${String(r.json.state)}. Ledger record ${String(r.json.record)}.` } : refused(r);
  });
};

const review: Command = async (c) => {
  const [sub, ...rest] = c.args;
  if (sub === 'status') return follow(c, 'reviews', id(rest[0]), text(c, 'version') ? Number(text(c, 'version')) : undefined);
  if (sub !== 'submit') throw new UserError('Use: aha review submit|status.');
  const names = rest.map((n) => id(n));
  if (!names.length) throw new UserError('Name one component or more.');
  const name = id(text(c, 'id') ?? names[0]);
  const files = names.map((component) => ({ component, contents: Object.fromEntries(c.repo.component(component).files.map((path) => [path, readText(c, path)])) }));
  const tests = text(c, 'tests');
  const cut = tests?.indexOf(': ') ?? -1;
  if (tests !== undefined && cut < 1) throw new UserError('--tests "<command>: <result>".');
  if (!c.opt.authorship && tests === undefined) throw new UserError('Say which tests you ran: --tests "<command>: <result>".');
  const r = await hub(c, 'POST', '/reviews', {
    id: name, files, components: await c.repo.snapshot(), authorship: c.opt.authorship === true,
    ...(tests ? { tests: { command: tests.slice(0, cut), result: tests.slice(cut + 2) } } : {}), ...(text(c, 'note') ? { note: text(c, 'note') } : {}),
  });
  if (r.status >= 300) return refused(r);
  if (!c.opt.wait) return { code: r.json.state === 'waiting' ? EXIT.waiting : EXIT.ok, json: r.json, text: `Submitted version ${String(r.json.version)} of the review "${name}". A person must read it: aha review status ${name} --wait` };
  return follow(c, 'reviews', name, Number(r.json.version));
};

export const FLOW: Record<string, Command> = { plan, build, review, ledger, inbox, show, open, approve: decide('approve'), changes: decide('changes'), refuse: decide('refuse') };
