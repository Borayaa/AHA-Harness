// The project report (R14 to R16): who answers for each part of the code, the tasks of a plan, and the "Done when"
// checks of its spec. The hub alone holds the tasks now (OQ2: Plane comes later).
import { spawnSync } from 'node:child_process';
import { asText, isObj } from '../src/aha/canon.ts';
import { checkForm, type ComponentRecord } from '../src/aha/component.ts';
import { hub } from './hub.ts';
import { EXIT, type Command, type Ctx } from './types.ts';
import { UserError } from './repo.ts';

export interface Part { name: string; kind: 'component' | 'glue' | 'tests'; class: string; score: number | null; owner: string | null; valid: boolean; files: number; lines: number }

const isTest = (p: string) => /(^|\/)(tests?|__tests__)\//.test(p) || /\.(test|spec)\.[a-z]+$/.test(p);
/** Not code: exactly the records that this system writes, documents and lock files. */
const isOther = (p: string) => /^(components\/[a-z0-9-]+\/component\.json|aha\/(ledger|plans|results)\/[a-z0-9-]+\.json|aha\/ledger-(key|head)\.json|aha\.json)$/.test(p) || /\.(md|txt)$/.test(p) || /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|\.gitignore|\.gitattributes)$/.test(p);
const linesOf = (b: Uint8Array): number => {
  let n = 0;
  for (const x of b) if (x === 10) n++;
  return n + (b.length && b[b.length - 1] !== 10 ? 1 : 0);
};

/** R16: each component, the glue code and the tests. Each code file is in exactly one part, so the lines add up. */
export async function partsOf(c: Ctx): Promise<{ parts: Part[]; total: number; skipped: string[]; problems: string[] }> {
  const { repo } = c;
  const git = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repo.root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (git.status !== 0) throw new UserError('The report needs git, and this folder is not a git repository.');
  const checked = await repo.check(repo.config().project);
  const bad = new Set(checked.problems.map((p) => p.component));
  const records = checked.records.filter((x) => !checkForm(x).some((p) => p.code === 'missing_field' || p.code === 'bad_field')) as ComponentRecord[];
  const lines = new Map<string, number>();
  const skipped: string[] = [];
  // Every file of a component counts, also one that git ignores or a document.
  for (const p of new Set([...records.flatMap((r) => r.files), ...git.stdout.split('\0').filter((f) => f && !isOther(f))])) {
    const b = repo.bytes(p);
    if (b && !b.subarray(0, 8000).includes(0)) lines.set(p, linesOf(b));
    else skipped.push(p); // binary, deleted, a link, a folder of another repository, or a name that is not safe
  }
  const total = [...lines.values()].reduce((a, b) => a + b, 0);
  const left = new Set(lines.keys());
  const take = (files: string[]) => files.filter((f) => left.delete(f));
  const sum = (files: string[]) => files.reduce((n, f) => n + lines.get(f)!, 0);
  const parts: Part[] = [];
  for (const r of records) {
    const files = take(r.files);
    parts.push({ name: r.id, kind: 'component', class: r.class, score: r.score, owner: r.owner, valid: !bad.has(r.id), files: files.length, lines: sum(files) });
  }
  // A6: nobody reviews glue code, so it counts as agent code.
  for (const [kind, files] of [['tests', take([...left].filter(isTest))], ['glue', take([...left])]] as const) parts.push({ name: kind === 'glue' ? 'glue code' : 'tests', kind, class: 'ai_generated', score: null, owner: null, valid: true, files: files.length, lines: sum(files) });
  return { parts, total, skipped: skipped.sort(), problems: checked.problems.map((p) => `${p.component ?? 'ledger'}: ${p.message}`) };
}

/**
 * The checks of every "Done when" part of a spec: each item of its lists, also under smaller headings. A line that
 * continues an item belongs to it. A block of code is no heading and no item.
 */
export function doneWhen(spec: string): string[] {
  const out: string[] = [];
  let level = 0; // the level of the heading "Done when"; 0 = outside
  let fence = '';
  let open = false; // the next line can continue the item
  for (const line of spec.split(/\r?\n/)) {
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (fence) { if (mark?.startsWith(fence)) fence = ''; continue; }
    if (mark) { fence = mark; open = false; continue; }
    const head = /^(#{1,6})\s+(.*)$/.exec(line);
    if (head) {
      if (/^done when\b/i.test(head[2]!)) level = head[1]!.length;
      else if (level && head[1]!.length <= level) level = 0;
      open = false;
      continue;
    }
    if (!level) continue;
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s*)?(.+?)\s*$/.exec(line);
    if (item) { out.push(item[1]!); open = true; }
    else if (!line.trim()) open = false;
    else if (open) out[out.length - 1] += ` ${line.trim()}`;
  }
  return out;
}

interface Check { check: string; ok: boolean | null; note: string }
interface Task { id: number; system: string; state: string; claimed_by: string | null; report: boolean }

async function planPart(c: Ctx, id: string): Promise<{ state: string; version: number; built: boolean; tasks: Task[]; checks: Check[] }> {
  const r = await hub(c, 'GET', `/plans/${id}?full=1`);
  if (r.status !== 200) throw new UserError(String(r.json.message));
  const build = r.json.build as { hash: string; tasks: { id: number; system: string }[] } | null;
  const systems = (r.json.check as { systems: { id: string }[] }).systems.map((s) => s.id);
  // The build must be the build of this version, with one task for each of its systems.
  const built = !!build && build.hash === r.json.hash && systems.every((s) => build.tasks.some((t) => t.system === s));
  const tasks = await Promise.all((build?.tasks ?? []).map(async (t): Promise<Task> => {
    const [item, files] = await Promise.all([hub(c, 'GET', `/items/${t.id}?include=`, undefined, '/v1'), hub(c, 'GET', `/items/${t.id}/artifacts`, undefined, '/v1')]);
    const all = Array.isArray(files.json.artifacts) ? files.json.artifacts.filter(isObj) : [];
    return { id: t.id, system: t.system, state: asText(item.json.state) || 'unknown', claimed_by: item.json.claimed ? asText(item.json.assignee) : null, report: all.some((a) => a.kind === 'test') };
  }));
  const file = `aha/results/${id}.json`;
  const given = c.repo.json(file) ?? [];
  if (!Array.isArray(given) || !given.every((g) => isObj(g) && typeof g.check === 'string' && typeof g.ok === 'boolean' && typeof g.note === 'string' && g.note.trim() !== '') || new Set(given.map((g) => g.check)).size !== given.length) throw new UserError(`${file} must be a list, one time for each check, of {"check": "<the text in the spec>", "ok": true, "note": "<what ran, and the result>"}.`);
  const results = given as { check: string; ok: boolean; note: string }[];
  const wanted = doneWhen(String((r.json.spec as { text: string }).text));
  // A result without its check in the spec is a fault too: the spec or the result is old.
  const checks = [...wanted.map((check): Check => { const g = results.find((x) => x.check === check); return { check, ok: g ? g.ok : null, note: g?.note ?? 'not run' }; }),
    ...results.filter((g) => !wanted.includes(g.check)).map((g): Check => ({ check: g.check, ok: false, note: 'This check is not in the spec.' }))];
  return { state: String(r.json.state), version: Number(r.json.version), built, tasks, checks };
}

export const report: Command = async (c) => {
  const id = c.args[0];
  if (id !== undefined && !/^[a-z0-9][a-z0-9-]{0,59}$/.test(id)) throw new UserError('ID = a-z 0-9 -, 60 characters at most.');
  const { parts, total, skipped, problems: registry } = await partsOf(c);
  const by = Object.entries(parts.reduce<Record<string, number>>((n, p) => {
    // A class that no record proves is not a class of the report.
    const name = p.valid ? p.class : 'not valid';
    return { ...n, [name]: (n[name] ?? 0) + p.lines };
  }, {}));
  const plan = id === undefined ? null : await planPart(c, id);
  const problems = [
    ...registry,
    ...(plan ? [...(plan.state === 'approved' ? [] : [`The plan is not approved (${plan.state}).`]), ...(plan.built ? [] : [`The build of version ${plan.version} did not start.`]),
      ...plan.tasks.flatMap((t) => (t.state !== 'done' ? [`Task #${t.id} (${t.system}) is ${t.state}.`] : t.report ? [] : [`Task #${t.id} (${t.system}) is done, but has no test report.`])),
      ...(plan.checks.length ? [] : ['The spec has no "Done when" checks.']), ...plan.checks.filter((k) => k.ok !== true).map((k) => `Check: ${k.check}: ${k.note}`)] : []),
  ];
  const row = (cells: (string | number)[]) => `| ${cells.map((x) => String(x).replaceAll('|', '\\|').replaceAll('\n', ' ')).join(' | ')} |`;
  const share = (n: number) => `${total ? Math.round((n / total) * 100) : 0}%`;
  const text = [
    `# Report${id ? `: ${id}, version ${plan!.version}` : ''}`, '', '## Who answers for the code', '',
    row(['Part', 'Class', 'Score', 'Answers for it', 'Files', 'Lines']), row(['---', '---', '---', '---', '---', '---']),
    ...parts.map((p) => row([p.name + (p.valid ? '' : ' (NOT VALID)'), p.class, p.score ?? '-', p.owner ?? 'nobody', p.files, p.lines])), row(['Total', '', '', '', parts.reduce((n, p) => n + p.files, 0), total]),
    ...(skipped.length ? ['', `Not counted (binary, deleted, a link or another repository): ${skipped.join(', ')}`] : []),
    '', ...by.map(([k, n]) => `- ${k}: ${n} lines (${share(n)})`),
    ...(plan ? ['', '## Tasks', '', row(['Task', 'System', 'State', 'Test report']), row(['---', '---', '---', '---']), ...plan.tasks.map((t) => row([`#${t.id}`, t.system, t.state, t.report ? 'yes' : 'no'])),
      '', '## Done when', '', row(['Check', 'Result', 'Note']), row(['---', '---', '---']), ...plan.checks.map((k) => row([k.check, k.ok === null ? 'not run' : k.ok ? 'pass' : 'FAIL', k.note]))] : []),
    '', problems.length ? `NOT COMPLETE:\n${problems.map((p) => `- ${p}`).join('\n')}` : 'COMPLETE: nothing is open.',
  ].join('\n');
  return { code: problems.length ? EXIT.failed : EXIT.ok, json: { ok: !problems.length, total, parts, skipped, by_class: Object.fromEntries(by), plan, problems }, text };
};
