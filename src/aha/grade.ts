// The grader (R3, R4). The class of a component comes from evidence. A model only puts the score inside the band of the
// class. This module has no network: the caller gives the grader, so the tests use a fake one.
import { hashOf, isObj } from './canon.ts';
import { scoreOf, type ComponentRecord } from './component.ts';

export interface Criterion { id: string; guide: string; name: string; weight: number; text: string }
export interface Rubric { version: string; criteria: Criterion[] }
export interface GradeInput { record: ComponentRecord; files: { path: string; content: string }[]; rubric: Rubric }
/** One score of 0 to 1 for each criterion ID. It throws when it has no answer. */
export type Grader = (input: GradeInput) => Promise<{ model: string; scores: Record<string, number>; reasons?: Record<string, string> }>;

/** Reads the last section, "## Rubric", of the guides 6, 7 and 8. Each line: `- <name> (weight <n>): <text>`. */
export async function readRubric(guides: { name: string; text: string }[]): Promise<Rubric> {
  const criteria: Criterion[] = [];
  for (const g of guides) {
    const part = g.text.split(/^## Rubric\s*$/m)[1];
    const rows = (part ?? '').split('\n').flatMap((l) => {
      const m = /^- (.{1,80}?) \(weight (\d{1,3})\): (.+)$/.exec(l);
      return m ? [{ name: m[1]!, weight: Number(m[2]), text: m[3]! }] : [];
    });
    if (rows.reduce((n, r) => n + r.weight, 0) !== 100) throw new Error(`The weights in the rubric of ${g.name} must add up to 100.`);
    rows.forEach((r, i) => criteria.push({ id: `${g.name.slice(0, 2)}-${i + 1}`, guide: g.name, ...r }));
  }
  if (!criteria.length) throw new Error('There is no rubric.');
  return { version: (await hashOf(criteria)).slice(7, 19), criteria };
}

/** The quality from 0 to 1: the mean by weight, with two digits. Throws when a score is absent or outside 0 to 1. */
export function qualityOf(rubric: Rubric, scores: unknown): number {
  let sum = 0;
  let all = 0;
  for (const c of rubric.criteria) {
    const s = isObj(scores) && Object.hasOwn(scores, c.id) ? scores[c.id] : undefined;
    if (typeof s !== 'number' || !(s >= 0 && s <= 1)) throw new Error(`The grader gave no score of 0 to 1 for ${c.id}.`);
    sum += s * c.weight;
    all += c.weight;
  }
  return Math.round((sum / all) * 100) / 100;
}

/**
 * R3: the record with its new score. R4: when the grader does not answer, the last score stays and the mark is
 * `ungraded`. The class and the owner never change here.
 */
export async function gradeComponent(input: GradeInput, grader: Grader, now: number): Promise<{ record: ComponentRecord; error: string | null; reasons: Record<string, string> }> {
  const { record, rubric } = input;
  try {
    const { model, scores, reasons = {} } = await grader(input);
    const quality = qualityOf(rubric, scores);
    return { record: { ...record, score: scoreOf(record.class, quality), grade: { status: 'graded', quality, model, rubric: rubric.version, hash: record.hash, at: new Date(now).toISOString() } }, error: null, reasons };
  } catch (e) {
    return { record: { ...record, grade: { ...record.grade, status: 'ungraded' } }, error: e instanceof Error ? e.message : 'The grader failed.', reasons: {} };
  }
}
