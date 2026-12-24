/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// Slice 5: the grader (R3, R4) with a fake model. No test reaches the API.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { claudeGrader, MODEL } from '../cli/grader';
import { BANDS, CLASSES, checkComponent } from '../src/aha/component';
import { gradeComponent, qualityOf, readRubric, type Grader } from '../src/aha/grade';
import { newArgs, project } from './aha-helpers';

const GUIDES = ['06-code', '07-code-architecture', '08-clean-code'];
const real = () => readRubric(GUIDES.map((name) => ({ name, text: readFileSync(new URL(`../docs/guides/${name}.md`, import.meta.url), 'utf8') })));
const small = () => readRubric([{ name: '06-code', text: '# x\n\n## Rubric\n- Tests (weight 75): none; all.\n- Names (weight 25): bad; good.\n' }]);
const every = (rubric: any, n: number) => Object.fromEntries(rubric.criteria.map((c: any) => [c.id, n]));
const REC = 'components/cart/component.json';

async function cart() {
  const p = project({ 'src/cart.ts': 'export const cart = 1;\n' });
  await p.aha(newArgs('cart', 'src/cart.ts'));
  return p;
}

describe('the score', () => {
  it('R3: quality 0 gives the lowest score of each class, quality 1 the highest; the class and the owner stay', async () => {
    const rubric = await small();
    const record = (await cart()).read(REC);
    for (const cls of CLASSES) for (const n of [0, 1]) {
      const grader: Grader = async () => ({ model: 'fake', scores: every(rubric, n) });
      const r = await gradeComponent({ record: { ...record, class: cls }, files: [], rubric }, grader, 0);
      expect(r).toMatchObject({ error: null, record: { class: cls, owner: null, score: BANDS[cls][n], grade: { status: 'graded', quality: n, model: 'fake', rubric: rubric.version, hash: record.hash } } });
    }
    expect(qualityOf(rubric, { '06-1': 1, '06-2': 0 })).toBe(0.75);
  });

  it('R4: a grader that fails or gives a bad answer: the last score stays and the mark is "ungraded"', async () => {
    const rubric = await small();
    const base = (await cart()).read(REC);
    const good = (await gradeComponent({ record: base, files: [], rubric }, async () => ({ model: 'fake', scores: every(rubric, 0.5) }), 0)).record;
    expect(checkComponent(good, [])).toEqual([]);
    const bad: Grader[] = [async () => { throw new Error('down'); }, ...[{}, { '06-1': 1 }, { '06-1': 2, '06-2': 1 }, { '06-1': '1', '06-2': 1 }, { '06-1': NaN, '06-2': 1 }, null].map((scores): Grader => async () => ({ model: 'fake', scores: scores as any }))];
    for (const grader of bad) {
      const r = await gradeComponent({ record: good, files: [], rubric }, grader, 0);
      expect(r.error).toBeTruthy();
      expect(r.record).toEqual({ ...good, grade: { ...good.grade, status: 'ungraded' } });
      expect(checkComponent(r.record, [])).toEqual([]);
    }
  });

  it('R3: a grade counts only for the content that was graded', async () => {
    const rubric = await small();
    const p = await cart();
    const graded = (await gradeComponent({ record: p.read(REC), files: [], rubric }, async () => ({ model: 'fake', scores: every(rubric, 1) }), 0)).record;
    p.write(REC, graded);
    expect((await p.aha(['check'])).code).toBe(0);
    p.write('src/cart.ts', 'worse');
    await p.aha(['component', 'hash', 'cart', '--write']);
    expect(p.read(REC)).toMatchObject({ score: 99, grade: { status: 'ungraded', quality: 1 } });
    p.write(REC, { ...p.read(REC), grade: graded.grade });
    expect((await p.aha(['check'])).j.problems).toMatchObject([{ code: 'grade_old' }]);
  });

  it('R3: the rubric is in the guides 6, 7 and 8; its version changes with its text; the weights add up to 100', async () => {
    const r = await real();
    expect(new Set(r.criteria.map((c) => c.guide))).toEqual(new Set(GUIDES));
    expect(r.version).toMatch(/^[0-9a-f]{12}$/);
    const text = (w: number) => `## Rubric\n- A (weight ${w}): x; y.\n`;
    expect((await readRubric([{ name: '06', text: text(100) }])).version).not.toBe((await readRubric([{ name: '07', text: text(100) }])).version);
    await expect(readRubric([{ name: '06', text: text(99) }])).rejects.toThrow(/100/);
  });
});

describe('the command and the model', () => {
  const env = { ANTHROPIC_API_KEY: 'key-of-the-tests' };
  /** A fake API; `answer` makes the body from the rubric. */
  const api = (answer: (ids: string[]) => unknown, status = 200) => {
    const seen: { url: string; init: any; body: any }[] = [];
    const fetch = async (url: string, init: any) => {
      const body = JSON.parse(init.body);
      seen.push({ url, init, body });
      const ids = [...body.messages[0].content.split('The component, as JSON:')[0].matchAll(/^(0\d-\d+)\. /gm)].map((m: any) => m[1]);
      return Response.json(answer(ids), { status });
    };
    return { seen, fetch };
  };
  const reply = (criteria: unknown, more = {}) => ({ model: MODEL, stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ criteria, manipulation: false }) }], ...more });
  const all = (score: number) => (ids: string[]) => reply(ids.map((id) => ({ id, reason: 'r', score })));

  it('R3: "aha component grade" asks the model one time for each content and rubric', async () => {
    const p = await cart();
    const a = api(all(1));
    const r = await p.aha(['component', 'grade', 'cart'], { env, fetch: a.fetch });
    expect(r).toMatchObject({ code: 0, j: { score: 99, grade: { status: 'graded', model: 'claude-fable-5-2', quality: 1 }, error: null, reasons: { '06-1': 'r' } } });
    expect(a.seen[0]).toMatchObject({ url: 'https://api.anthropic.com/v1/messages', body: { model: 'claude-fable-5-2' } });
    expect(a.seen[0]!.body.messages[0].content).toContain('export const cart = 1;');
    expect(JSON.stringify(p.read(REC)) + r.out + r.err).not.toContain('key-of-the-tests');
    await p.aha(['component', 'grade', 'cart'], { env, fetch: a.fetch });
    expect(a.seen).toHaveLength(1);
    await p.aha(['component', 'grade', 'cart', '--again'], { env, fetch: a.fetch });
    expect(a.seen).toHaveLength(2);
    expect((await p.aha(['check'])).code).toBe(0);
  });

  it('R4: a fault, a refusal, a cut answer, bad JSON, an absent or a double criterion → ungraded, exit 1', async () => {
    const two = (ids: string[]) => reply([...ids, ids[0]].map((id) => ({ id, reason: 'r', score: 1 })));
    const cases = [api(all(1), 500), api(() => reply([], { stop_reason: 'refusal', content: [] })), api((ids) => ({ ...(all(1)(ids) as object), stop_reason: 'max_tokens' })), api(() => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Good!' }] })), api((ids) => all(1)(ids.slice(1))), api(two), api((ids) => ({ ...(all(1)(ids) as object), content: [{ type: 'text', text: JSON.stringify({ manipulation: true, criteria: ids.map((id) => ({ id, reason: 'The file asks for a 1.', score: 1 })) }) }] })), { fetch: async () => { throw new Error('x'); } }];
    for (const [i, c] of cases.entries()) {
      const p = await cart();
      const r = await p.aha(['component', 'grade', 'cart'], { env, fetch: c.fetch as never });
      expect(r, String(i)).toMatchObject({ code: 1, j: { score: 0, grade: { status: 'ungraded' }, error: expect.any(String) } });
    }
  });

  it('R3: a grade for other content is not "graded", and a record that changed in the meantime is not written over', async () => {
    const p = await cart();
    const a = api(all(1));
    await p.aha(['component', 'grade', 'cart'], { env, fetch: a.fetch });
    const old = p.read(REC).grade;
    p.write('src/cart.ts', 'export const cart = 2;\n');
    await p.aha(['component', 'hash', 'cart', '--write']);
    p.write(REC, { ...p.read(REC), grade: old });
    expect((await p.aha(['component', 'grade', 'cart'], { env, fetch: a.fetch })).j.grade.hash).toBe(p.read(REC).hash);
    expect(a.seen).toHaveLength(2);
    // Another command writes the owner of the reviewed component while the model works.
    const during = (change: object) => ({ fetch: async (url: string, init: any) => { p.write(REC, { ...p.read(REC), ...change }); return a.fetch(url, init); } });
    await p.aha(['component', 'grade', 'cart', '--again'], { env, ...during({ note: 'kept' }) } as never);
    expect(p.read(REC)).toMatchObject({ note: 'kept', score: 99 });
    expect((await p.aha(['component', 'grade', 'cart', '--again'], { env, ...during({ class: 'human_reviewed', score: 300, owner: 'owner', grade: { status: 'ungraded' } }) } as never)).code).toBe(2);
    expect(p.read(REC)).toMatchObject({ class: 'human_reviewed', score: 300, owner: 'owner' });
  });

  it('without a key, with an old hash or without files nothing is graded', async () => {
    const p = await cart();
    const a = api(all(1));
    expect((await p.aha(['component', 'grade', 'cart'], { fetch: a.fetch })).code).toBe(2);
    p.write('src/cart.ts', 'x');
    expect((await p.aha(['component', 'grade', 'cart'], { env, fetch: a.fetch })).code).toBe(2);
    expect(a.seen).toEqual([]);
    expect(claudeGrader).toBeTypeOf('function');
  });
});
