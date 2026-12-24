// The plan of a build and its check (R5, R9 to R12, R25). A pure module: `aha plan check` and the Worker run the same
// code. The class and the score of a component come from the registry, never from the plan.
import { canonical, hashOf, isObj, safePath } from './canon.ts';
import { ID_RE, isAccountable, type ComponentRecord, type Grade, type SourceClass } from './component.ts';

/** R10: the order of the steps. A lower step wins when it fits. */
export const STEPS: Record<number, string> = {
  1: 'Components that a person wrote or reviewed',
  2: 'An open-source system as it is',
  3: 'An open-source system with changes',
  4: 'An open-source component for an absent part',
  5: 'A new component from the agent',
};
export const VERDICTS = ['usable as it is', 'usable with changes', 'not usable'] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface System {
  id: string;
  title: string;
  description: string;
  covers: string[];
  step: number;
  passed_over: { step: number; reason: string }[];
  components: string[];
  /** Other components that fit at the same step (R12). */
  alternatives: { id: string; instead_of: string }[];
  /** Step 5 only: what the agent will write. Each waits for a review (R5). */
  new_components: { id: string; purpose: string }[];
  /** The path of the research note (R11). */
  research: string;
}
export interface Plan { id: string; title: string; summary: string; spec: string; systems: System[] }
/** What the agent submits: the plan and every text that it links. The hash of a version covers all of it (R25). */
export interface Bundle { plan: Plan; spec: { path: string; text: string }; notes: { path: string; text: string }[] }

export interface PlanProblem { system: string | null; code: string; message: string }

/** More text than this nobody reads, and its difference needs too much memory. */
export const MAX_TEXT_LINES = 20_000;
/** One line: a new line in a title could look like another row in a list. */
// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const oneLine = (v: unknown, max: number): v is string => text(v, max) && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const listOf = (v: unknown, max: number, ok: (x: unknown) => boolean): boolean => Array.isArray(v) && v.length <= max && v.every(ok);

/** The form of a bundle; no problem = it is a Bundle. Unknown fields are refused: the person would not see them. */
export function bundleForm(v: unknown): PlanProblem[] {
  const out: PlanProblem[] = [];
  const bad = (system: string | null, message: string) => void out.push({ system, code: 'bad_form', message });
  const fields = (o: Record<string, unknown>, names: string[], system: string | null, what: string) => {
    for (const n of names) if (!(n in o)) bad(system, `${what}: the field "${n}" is absent.`);
    for (const n of Object.keys(o)) if (!names.includes(n)) bad(system, `${what}: the field "${n.slice(0, 40)}" is unknown.`);
  };
  if (!isObj(v) || !isObj(v.plan) || !isObj(v.spec) || !Array.isArray(v.notes)) return [{ system: null, code: 'bad_form', message: 'Send {plan, spec: {path, text}, notes: [{path, text}]}.' }];
  fields(v, ['plan', 'spec', 'notes'], null, 'bundle');
  for (const [d, what] of [[v.spec, 'spec'], ...v.notes.map((n) => [n, 'note'])] as [unknown, string][]) {
    if (!isObj(d) || !safePath(d.path) || !text(d.text, 200_000)) bad(null, `A ${what} needs a path in the repository and a text (200,000 characters at most).`);
    else fields(d, ['path', 'text'], null, what);
  }
  if (v.notes.length > 50) bad(null, '50 research notes at most.');
  const lines = [v.spec, ...v.notes].reduce<number>((n, d) => n + (isObj(d) && typeof d.text === 'string' ? d.text.split('\n').length : 0), 0);
  if (lines > MAX_TEXT_LINES) bad(null, `The spec and the notes have ${lines} lines. ${MAX_TEXT_LINES} is the limit.`);
  const p = v.plan;
  fields(p, ['id', 'title', 'summary', 'spec', 'systems'], null, 'plan');
  if (typeof p.id !== 'string' || !ID_RE.test(p.id)) bad(null, 'plan.id = a-z 0-9 -, 60 characters at most.');
  if (!oneLine(p.title, 200) || !text(p.summary, 5000)) bad(null, 'The plan needs a title (one line, 200 characters) and a summary (5,000 characters).');
  if (isObj(v.spec) && p.spec !== v.spec.path) bad(null, 'plan.spec is not the path of the spec.');
  if (!Array.isArray(p.systems) || !p.systems.length || p.systems.length > 40) bad(null, 'The plan needs 1 to 40 systems.');
  else for (const s of p.systems as unknown[]) {
    if (!isObj(s) || typeof s.id !== 'string' || !ID_RE.test(s.id)) { bad(null, 'A system needs an ID (a-z 0-9 -).'); continue; }
    fields(s, ['id', 'title', 'description', 'covers', 'step', 'passed_over', 'components', 'alternatives', 'new_components', 'research'], s.id, 'system');
    if (!oneLine(s.title, 200) || !text(s.description, 10_000)) bad(s.id, 'The system needs a title (one line) and a description.');
    if (!listOf(s.covers, 200, (x) => typeof x === 'string' && /^R\d{1,4}$/.test(x))) bad(s.id, '"covers" must be a list of requirement IDs.');
    if (!Number.isInteger(s.step) || !((s.step as number) in STEPS)) bad(s.id, '"step" must be 1 to 5.');
    if (!listOf(s.passed_over, 4, (x) => isObj(x) && Object.keys(x).length === 2 && Number.isInteger(x.step) && typeof x.reason === 'string' && x.reason.length <= 2000)) bad(s.id, '"passed_over" must be a list of {step, reason}.');
    if (!listOf(s.components, 50, (x) => typeof x === 'string' && ID_RE.test(x))) bad(s.id, '"components" must be a list of component IDs.');
    if (!listOf(s.alternatives, 50, (x) => isObj(x) && Object.keys(x).length === 2 && ID_RE.test(String(x.id)) && ID_RE.test(String(x.instead_of)))) bad(s.id, '"alternatives" must be a list of {id, instead_of}.');
    if (!listOf(s.new_components, 50, (x) => isObj(x) && Object.keys(x).length === 2 && ID_RE.test(String(x.id)) && text(x.purpose, 1000))) bad(s.id, '"new_components" must be a list of {id, purpose}.');
    if (!safePath(s.research)) bad(s.id, '"research" must be the path of a note.');
  }
  return out;
}

/** The requirement IDs of a spec (the first column of its tables) and its number of slices. */
export function readSpec(spec: string): { ids: string[]; slices: number } {
  const ids = new Set<string>();
  let slices = 0;
  let inSlices = false;
  for (const line of spec.split('\n')) {
    const row = /^\s*\|\s*\**(R\d{1,4})\**\s*\|/.exec(line);
    if (row) ids.add(row[1]!);
    if (/^#{1,6}\s/.test(line)) inSlices = /^#{1,6}\s+Slices\b/i.test(line);
    else if (inSlices && /^\d+\.\s/.test(line)) slices++;
  }
  return { ids: [...ids], slices };
}

/** The verdict (one line `Verdict: …`) and the different https sources of a research note. */
export function readNote(note: string): { verdict: Verdict | null; sources: string[] } {
  // Line by line, with short lines only: a pattern over the full text can take seconds on a hostile note.
  const found = note.split('\n').map((l) => l.trim()).filter((l) => l.length < 200).flatMap((l) => {
    const m = /^(?:[-*] )?\**Verdict\**:(.+)$/i.exec(l);
    return m ? [m[1]!.replaceAll('*', '').replaceAll('.', '').trim().toLowerCase()] : [];
  });
  const verdict = found.length === 1 ? (VERDICTS.find((v) => v === found[0]) ?? null) : null;
  const clean = (u: string) => {
    let end = u.length;
    while (end > 0 && '.,;:*'.includes(u[end - 1]!)) end--;
    return u.slice(0, end);
  };
  const sources = [...new Set([...note.matchAll(/https:\/\/[^\s<>()\]"'`]+/g)].map((m) => clean(m[0])).filter((u) => u.length > 10 && u.length <= 2000))].slice(0, 200);
  return { verdict, sources };
}

export interface SystemView extends Omit<System, 'components' | 'alternatives'> {
  step_name: string;
  verdict: Verdict | null;
  sources: string[];
  components: { id: string; name: string; class: SourceClass | null; score: number | null; owner: string | null; grade: Grade | null; source: Record<string, unknown> | null }[];
  alternatives: { id: string; instead_of: string; class: SourceClass | null; score: number | null; owner: string | null; grade: Grade | null; source: Record<string, unknown> | null }[];
}
export interface PlanCheck { ok: boolean; problems: PlanProblem[]; requirements: { id: string; systems: string[] }[]; systems: SystemView[] }

/**
 * Checks a bundle with a good form. `registry` = the records; `broken` = the IDs of records with a problem (for
 * example a void review): a plan cannot use them.
 */
export function checkPlan(b: Bundle, registry: ComponentRecord[], broken: Set<string>): PlanCheck {
  const problems: PlanProblem[] = [];
  const bad = (system: string | null, code: string, message: string) => void problems.push({ system, code, message });
  const reg = new Map(registry.map((r) => [r.id, r]));
  const notes = new Map(b.notes.map((n) => [n.path, n.text]));
  const spec = readSpec(b.spec.text);
  const { systems } = b.plan;
  const seen = new Set<string>();
  if (!spec.ids.length) bad(null, 'no_requirements', 'The spec has no requirement IDs. Use the spec template.');
  if (spec.slices > 1 && systems.length < 2) bad(null, 'one_system', `The spec has ${spec.slices} slices, so it is a big project. Divide the plan into two systems or more (R9).`);
  for (const id of spec.ids) if (!systems.some((s) => s.covers.includes(id))) bad(null, 'not_covered', `No system covers ${id} (R9).`);
  if (notes.size !== b.notes.length) bad(null, 'note_twice', 'Two notes have the same path.');
  for (const path of notes.keys()) if (!systems.some((s) => s.research === path)) bad(null, 'note_unused', `No system links the note ${path}.`);

  const views = systems.map((s): SystemView => {
    const no = (code: string, message: string) => bad(s.id, code, message);
    if (seen.has(s.id)) no('system_twice', 'Two systems have this ID.');
    seen.add(s.id);
    if (!s.covers.length) no('covers_nothing', 'The system covers no requirement (R9).');
    for (const id of s.covers) if (!spec.ids.includes(id)) no('unknown_requirement', `${id} is not in the spec.`);
    for (let n = 1; n < s.step; n++) {
      const r = s.passed_over.filter((x) => x.step === n);
      if (r.length !== 1 || r[0]!.reason.trim().length < 10) no('no_reason', `Give one reason why step ${n} (${STEPS[n]!.toLowerCase()}) does not fit (R10).`);
    }
    for (const x of s.passed_over) if (x.step < 1 || x.step >= s.step) no('wrong_reason', `Step ${x.step} is not before the selected step ${s.step}.`);

    /** A component that the plan may use, or null with the reason as a problem. */
    const usable = (id: string): ComponentRecord | null => {
      const r = reg.get(id);
      if (!r) no('unknown_component', `The component "${id}" is not in the registry.`);
      else if (broken.has(id)) no('broken_component', `The registry record of "${id}" has a problem. Run "aha check".`);
      else if (r.class === 'ai_generated') no('ai_component', `"${id}" is ai_generated. A person must review it before a plan can use it (R5).`);
      else return r;
      return null;
    };
    const used = s.components.map(usable);
    if (new Set(s.components).size !== s.components.length) no('component_twice', 'The system names a component two times.');
    if (s.step === 1 && (!s.components.length || used.some((r) => r && !isAccountable(r.class)))) no('wrong_step', 'Step 1 uses only components that a person wrote or reviewed, and one at least.');
    if (s.step >= 2 && s.step <= 4 && !used.some((r) => r?.class === 'open_source')) no('wrong_step', `Step ${s.step} needs an open-source component.`);
    if ((s.step === 5) !== (s.new_components.length > 0)) no('wrong_step', 'Step 5 names the new components. The other steps have none.');
    for (const a of s.alternatives) {
      const chosen = reg.get(a.instead_of);
      if (!s.components.includes(a.instead_of)) no('bad_alternative', `"${a.instead_of}" is not a component of this system.`);
      const other = usable(a.id);
      if (other && chosen && other.score > chosen.score) no('lower_score', `"${a.id}" fits also and has the score ${other.score}. "${a.instead_of}" has ${chosen.score}. Select the higher score (R12).`);
    }

    const note = notes.get(s.research);
    const n = note === undefined ? { verdict: null, sources: [] } : readNote(note);
    if (note === undefined) no('no_note', `The research note ${s.research} is absent (R11).`);
    else {
      if (n.sources.length < 3) no('few_sources', `The note has ${n.sources.length} sources. It needs three different https links or more (R11).`);
      if (!n.verdict) no('no_verdict', `The note needs one line "Verdict: ${VERDICTS.join(' | ')}" (R11).`);
      if (n.verdict && s.step === 2 && n.verdict !== 'usable as it is') no('verdict_differs', 'Step 2 needs the verdict "usable as it is".');
      if (n.verdict && s.step === 3 && n.verdict !== 'usable with changes') no('verdict_differs', 'Step 3 needs the verdict "usable with changes".');
    }
    const face = (id: string) => {
      const r = reg.get(id);
      return { class: r?.class ?? null, score: r?.score ?? null, owner: r?.owner ?? null, grade: r?.grade ?? null, source: r?.source ?? null };
    };
    return {
      ...s, step_name: STEPS[s.step]!, ...n,
      components: s.components.map((id) => ({ id, name: reg.get(id)?.name ?? id, ...face(id) })),
      alternatives: s.alternatives.map((a) => ({ ...a, ...face(a.id) })),
    };
  });
  return { ok: !problems.length, problems, requirements: spec.ids.map((id) => ({ id, systems: systems.filter((s) => s.covers.includes(id)).map((s) => s.id) })), systems: views };
}

/** What the registry said about each component of a plan when the person read it. */
export type Part = Pick<ComponentRecord, 'id' | 'name' | 'hash' | 'class' | 'score' | 'owner' | 'grade'> & { source: Record<string, unknown> | null };
export function planParts(b: Bundle, registry: ComponentRecord[]): Part[] {
  const ids = new Set(b.plan.systems.flatMap((s) => [...s.components, ...s.alternatives.map((a) => a.id)]));
  return registry.filter((r) => ids.has(r.id)).sort((x, y) => (x.id < y.id ? -1 : 1))
    .map((r) => ({ id: r.id, name: r.name, hash: r.hash, class: r.class, score: r.score, owner: r.owner, grade: r.grade, source: r.source ?? null }));
}

const byPath = (b: Bundle) => [...b.notes].sort((x, y) => (x.path < y.path ? -1 : 1));
/** R25: the one hash that an approval is bound to: the plan, the spec, the notes, and the components as they are now. */
export const bundleHash = (b: Bundle, parts: Part[]): Promise<string> => hashOf({ plan: b.plan, spec: b.spec, notes: byPath(b), parts });

/**
 * Everything that the hash covers, as lines, for the difference between two versions. Each name starts at the left
 * side, and each further line of a value starts with "  | ". So two different plans never give the same text.
 */
export function planText(b: Bundle, parts: Part[]): string {
  const p = b.plan;
  const out: string[] = [];
  const put = (name: string, value: string) => void value.split('\n').forEach((l, i) => out.push(i ? `  | ${l}` : `${name}: ${l}`));
  put('Plan', p.id);
  put('Title', p.title);
  put('Summary', p.summary);
  put('Spec', p.spec);
  for (const s of p.systems) {
    put('System', s.id);
    put('Name', s.title);
    put('Description', s.description);
    put('Covers', s.covers.join(', '));
    put('Step', `${s.step} (${STEPS[s.step] ?? '?'})`);
    for (const r of s.passed_over) put(`Not step ${r.step}`, r.reason);
    for (const c of s.components) put('Component', c);
    for (const a of s.alternatives) put('Fits also', `${a.id}, in place of ${a.instead_of}`);
    for (const c of s.new_components) put(`New component ${c.id}`, c.purpose);
    put('Research', s.research);
  }
  for (const c of parts) put('Registry', canonical(c));
  for (const d of [b.spec, ...byPath(b)]) put(`File ${d.path}`, d.text);
  return out.join('\n') + '\n';
}

/** A first plan for a spec: one system for each slice (one at least). The agent fills in the rest. */
export function planSkeleton(id: string, title: string, specPath: string, spec: string): Plan {
  const { ids, slices } = readSpec(spec);
  const n = Math.max(1, Math.min(slices, 40));
  return {
    id, title, summary: 'TODO: say in three sentences what this plan makes.', spec: specPath,
    systems: Array.from({ length: n }, (_, i) => ({
      id: `system-${i + 1}`, title: 'TODO', description: 'TODO', covers: i === 0 ? ids : [], step: 1, passed_over: [], components: [], alternatives: [], new_components: [], research: `aha/research/${id}-system-${i + 1}.md`,
    })),
  };
}
