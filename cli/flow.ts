// The commands of the flow. The commands that talk to the server come in the next step.
import { asText, isObj } from '../src/aha/canon.ts';
import { CLASSES, type ComponentRecord } from '../src/aha/component.ts';
import { bundleForm, bundleHash, checkPlan, planParts, planSkeleton, type Bundle, type Plan, type PlanProblem } from '../src/aha/plan.ts';
import { EXIT, need, text, type Command, type Ctx } from './types.ts';
import { UserError } from './repo.ts';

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
function bundleOf(c: Ctx, plan: string): Bundle {
  const p = c.repo.json(`aha/plans/${plan}.json`);
  if (p === undefined) throw new UserError(`aha/plans/${plan}.json does not exist. Run "aha plan new".`);
  if (!isObj(p) || typeof p.spec !== 'string') throw new UserError(`aha/plans/${plan}.json has no spec.`);
  if (p.id !== plan) throw new UserError(`The plan in aha/plans/${plan}.json has another ID.`);
  const notes = [...new Set((Array.isArray(p.systems) ? p.systems : []).map((s) => (isObj(s) ? asText(s.research) : '')))].filter((n) => n && c.repo.bytes(n));
  return { plan: p as unknown as Plan, spec: { path: p.spec, text: readText(c, p.spec) }, notes: notes.map((path) => ({ path, text: readText(c, path) })) };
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
  if (sub !== 'check') throw new UserError('Use: aha plan new|check.');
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
  return { code: EXIT.ok, json: { ok: true, hash, problems: [] }, text: `OK: the plan "${name}" passes the check.` };
};

export const FLOW: Record<string, Command> = { plan };
