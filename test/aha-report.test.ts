/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// Slice 7: the project report (R14 to R16, R19, R21) through the real gate.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { doneWhen } from '../cli/report';
import { newArgs, project, SPEC, shop } from './aha-helpers';
import { world } from './aha-world';

const DONE = `${SPEC}\n## Done when\n\n- [ ] The tests pass.\n- A visitor pays | gets a receipt.\n\n## Notes\n\n- Not a check.\n`;

async function setup() {
  const w = world();
  await w.agent('PUT', '/v1/projects/demo', { title: 'Demo' });
  const p = project({ ...shop(), 'docs/shop.md': DONE, 'src/cart.ts': 'a\nb\nc\n', 'src/glue.ts': 'x\ny', 'test/cart.test.ts': 't\n', 'logo.png': 'a\u0000b\n', '.gitignore': 'ignored.ts\n', 'ignored.ts': '1\n2\n' });
  spawnSync('git', ['init', '-q'], { cwd: p.dir });
  const aha = (args: string[]) => p.aha(args, w.io());
  await aha(newArgs('cart', 'src/cart.ts'));
  return { ...w, ...p, aha };
}
type World = Awaited<ReturnType<typeof setup>>;

async function build(s: World) {
  await s.aha(['plan', 'submit', 'shop']);
  const me = await s.person();
  await me.unlock();
  const v = (await me.api('GET', '/p/demo/plans/shop')).j;
  await me.api('POST', '/p/demo/plans/shop/decide', { decision: 'approve', version: 1, hash: v.hash });
  await s.aha(['build', 'start', 'shop']);
}
/** A task through the three roles of the hub, to done. */
async function finish(s: World, id: number) {
  for (const [role, action, body] of [['coding', 'code', { branch: 'b', commit: 'abcdef1', files: [`f${id}.ts`] }], ['integrator', 'integrate', { commit: 'abcdef1' }], ['test', 'pass', { report: 'npm test: 9 passed' }]] as const) {
    await s.agent('POST', '/p/demo/v1/agents/register', { role }, `a-${role}`);
    expect((await s.agent('POST', `/p/demo/v1/items/${id}/claim`, {}, `a-${role}`)).status).toBe(200);
    expect((await s.agent('POST', `/p/demo/v1/items/${id}/${action}`, body, `a-${role}`)).status, action).toBe(200);
  }
}

describe('the report', () => {
  it('R16: each part has its class and score, each line is in one part, and the lines add up to the total', async () => {
    const s = await setup();
    const r = await s.aha(['report']);
    expect(r).toMatchObject({ code: 0, j: { total: 6, by_class: { ai_generated: 6 } } });
    expect(r.j.parts).toEqual([
      { name: 'cart', kind: 'component', class: 'ai_generated', score: 0, owner: null, valid: true, files: 1, lines: 3 },
      { name: 'tests', kind: 'tests', class: 'ai_generated', score: null, owner: null, valid: true, files: 1, lines: 1 },
      { name: 'glue code', kind: 'glue', class: 'ai_generated', score: null, owner: null, valid: true, files: 1, lines: 2 },
    ]);
    expect(r.j.parts.reduce((n: number, p: any) => n + p.lines, 0)).toBe(r.j.total);
    s.write('src/cart.ts', 'changed\n');
    expect(await s.aha(['report'])).toMatchObject({ code: 1, j: { by_class: { 'not valid': 1 }, problems: ['cart: The hash in the record is old. Run "aha component hash".'] } });
    // What "aha check" refuses, the report refuses too.
    await s.aha(['component', 'hash', 'cart', '--write']);
    for (const [file, text] of [['components/broken/component.json', '{'], ['aha/ledger/000001.json', '{}']] as const) {
      s.write(file, text);
      expect((await s.aha(['check'])).code, file).toBe(1);
      expect((await s.aha(['report'])).code, file).toBe(1);
    }
  });

  it('R16: code in a folder "components", an ignored file and a document of a component count; other files are named', async () => {
    const s = await setup();
    s.write('components/Button.tsx', '1\n2\n');
    s.write('aha/tool.ts', '1\n');
    s.write('src/prompt.md', '1\n2\n3\n');
    s.write('src/größe 1.ts', '1\n');
    await s.aha([...newArgs('prompt', 'src/prompt.md'), '--file', 'ignored.ts']);
    const r = (await s.aha(['report'])).j;
    expect(r.parts.find((p: any) => p.name === 'prompt')).toMatchObject({ files: 2, lines: 5 });
    expect(r.total).toBe(6 + 2 + 1 + 5 + 1);
    expect(r.parts.reduce((n: number, p: any) => n + p.lines, 0)).toBe(r.total);
    expect(r.skipped).toEqual(['logo.png']);
  });

  it('R14 R19: each system has one task in the hub, and a closed task has its test report', async () => {
    const s = await setup();
    await build(s);
    const r = await s.aha(['report', 'shop']);
    expect(r.code).toBe(1);
    expect(r.j.plan.tasks).toEqual([{ id: 1, system: 'cart', state: 'todo', claimed_by: null, report: false }, { id: 2, system: 'pay', state: 'todo', claimed_by: null, report: false }]);
    expect(r.j.problems).toContain('Task #1 (cart) is todo.');
    await finish(s, 1);
    expect((await s.aha(['report', 'shop'])).j.plan.tasks[0]).toMatchObject({ state: 'done', report: true });
  });

  it('R15: each "Done when" check of the spec is in the report with its result; an absent or a failed one is open', async () => {
    const s = await setup();
    await build(s);
    await finish(s, 1);
    await finish(s, 2);
    const problems = async () => (await s.aha(['report', 'shop'])).j.problems;
    expect(await problems()).toEqual(['Check: The tests pass.: not run', 'Check: A visitor pays | gets a receipt.: not run']);
    const one = { check: 'The tests pass.', ok: true, note: 'npm test: 9 passed' };
    s.write('aha/results/shop.json', [one, { check: 'A visitor pays | gets a receipt.', ok: false, note: 'No receipt.' }, { check: 'Old check.', ok: true, note: 'x' }]);
    expect(await problems()).toEqual(['Check: A visitor pays | gets a receipt.: No receipt.', 'Check: Old check.: This check is not in the spec.']);
    s.write('aha/results/shop.json', [one, { check: 'A visitor pays | gets a receipt.', ok: true, note: 'By hand.' }]);
    expect(await s.aha(['report', 'shop'])).toMatchObject({ code: 0, j: { ok: true, problems: [] } });
    s.write('aha/results/shop.json', { a: 1 });
    expect((await s.aha(['report', 'shop'])).code).toBe(2);
    expect((await s.aha(['report', 'none'])).code).toBe(2);
    s.write('aha/results/shop.json', [one, { ...one, ok: false }]);
    expect((await s.aha(['report', 'shop'])).code).toBe(2);
    s.write('aha/results/shop.json', [{ ...one, note: ' ' }]);
    expect((await s.aha(['report', 'shop'])).code).toBe(2);
  });

  it('R15: no form of the "Done when" list loses a check', () => {
    expect(doneWhen('# x\n\nNo part.\n- no')).toEqual([]);
    expect(doneWhen('## Done when\n- a\n```\n# install\n- not this\n```\n1) b\n+ c\n- [X] d is\n  long\n\nText.\n### By hand\n* e\n## Notes\n- no\n## Done when (slice 2)\n- f\n')).toEqual(['a', 'b', 'c', 'd is long', 'e', 'f']);
  });

  it('R14: an approved new version that nobody built is not complete', async () => {
    const s = await setup();
    await build(s);
    await finish(s, 1);
    await finish(s, 2);
    s.write('aha/results/shop.json', [{ check: 'The tests pass.', ok: true, note: 'x' }, { check: 'A visitor pays | gets a receipt.', ok: true, note: 'x' }]);
    expect((await s.aha(['report', 'shop'])).code).toBe(0);
    s.write('aha/plans/shop.json', { ...s.read('aha/plans/shop.json'), title: 'Two' });
    await s.aha(['plan', 'submit', 'shop']);
    const me = await s.person();
    await me.unlock();
    const v = (await me.api('GET', '/p/demo/plans/shop')).j;
    await me.api('POST', '/p/demo/plans/shop/decide', { decision: 'approve', version: 2, hash: v.hash });
    expect(await s.aha(['report', 'shop'])).toMatchObject({ code: 1, j: { problems: ['The build of version 2 did not start.'] } });
  });

  it('R21: the deploy configuration has no server that is always on, no new class and no migration', () => {
    const cfg = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
    for (const c of [cfg, cfg.env.dev]) {
      expect(Object.keys(c)).not.toEqual(expect.arrayContaining(['containers']));
      expect(c.durable_objects.bindings).toEqual([{ name: 'HUB', class_name: 'AgentHub' }]);
      expect(c.assets.run_worker_first).toBe(true);
    }
    expect(cfg.migrations).toHaveLength(1);
  });
});
