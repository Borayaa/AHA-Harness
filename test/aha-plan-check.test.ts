/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// Slice 6: the plan check (R5, R9 to R12) offline, the text for a terminal, and the difference of two texts.
import { describe, expect, it } from 'vitest';
import { visible } from '../app/text.js';
import { withClass } from '../src/aha/component';
import { lineDiff } from '../src/aha/diff';
import { bundleForm, readNote, readSpec } from '../src/aha/plan';
import { newArgs, NOTE, project, shop, signer, system } from './aha-helpers';

const PLAN = 'aha/plans/shop.json';

describe('the plan check (offline)', () => {
  const codes = async (files: Record<string, unknown>, change: (plan: any) => void = () => undefined, prepare?: (p: ReturnType<typeof project>) => Promise<void>) => {
    const p = project(files);
    await prepare?.(p);
    const plan = p.read(PLAN);
    change(plan);
    p.write(PLAN, plan);
    const r = await p.aha(['plan', 'check', 'shop']);
    expect(r.code).toBe(r.j.ok ? 0 : 1);
    return r.j.problems.map((x: any) => x.code);
  };

  it('R9: a good plan passes; an uncovered ID, an unknown ID and one system for a big spec fail', async () => {
    expect(await codes(shop())).toEqual([]);
    expect(await codes(shop(), (p) => { p.systems[1].covers = ['R1']; })).toEqual(['not_covered']);
    expect(await codes(shop(), (p) => { p.systems[1].covers = ['R2', 'R9']; })).toEqual(['unknown_requirement']);
    expect(await codes(shop(), (p) => { p.systems = [{ ...p.systems[0], covers: ['R1', 'R2'] }]; })).toContain('one_system');
  });

  it('R10: each earlier step needs one reason, and no other step has one', async () => {
    expect(await codes(shop(), (p) => { p.systems[0].passed_over.pop(); })).toEqual(['no_reason']);
    expect(await codes(shop(), (p) => { p.systems[0].passed_over[0].reason = 'no'; })).toEqual(['no_reason']);
    expect(await codes(shop(), (p) => { p.systems[0].passed_over[3].step = 5; })).toEqual(['no_reason', 'wrong_reason']);
    expect(await codes(shop(), (p) => { p.systems[0].new_components = []; })).toEqual(['wrong_step']);
  });

  it('R11: the note exists, has three different sources and exactly one verdict', async () => {
    expect(await codes(shop(), (p) => { p.systems[0].research = 'aha/research/none.md'; })).toEqual(['no_note']);
    expect(await codes({ ...shop(), 'aha/research/cart.md': NOTE().replace('/c\n', '/b\n') })).toEqual(['few_sources']);
    expect(await codes({ ...shop(), 'aha/research/cart.md': NOTE('maybe') })).toEqual(['no_verdict']);
    expect(await codes({ ...shop(), 'aha/research/cart.md': `${NOTE()}Verdict: usable as it is\n` })).toEqual(['no_verdict']);
    expect(readNote(NOTE('usable with changes'))).toMatchObject({ verdict: 'usable with changes', sources: { length: 3 } });
  });

  /** Two reviewed components, a (score 300) and b (400), and one ai component c. */
  const parts = async (p: ReturnType<typeof project>) => {
    const s = await signer();
    for (const id of ['a', 'b', 'c']) {
      p.write(`src/${id}.ts`, id);
      await p.aha(newArgs(id, `src/${id}.ts`));
      const file = `components/${id}/component.json`;
      if (id === 'c') continue;
      await s.add('review', [{ id, hash: p.read(file).hash }]);
      const quality = id === 'a' ? 0 : 0.5;
      p.write(file, withClass({ ...p.read(file), grade: { status: 'graded', quality, model: 'm', rubric: '1', hash: p.read(file).hash } }, 'human_reviewed', 'owner'));
    }
    for (const [f, v] of Object.entries(await s.files())) p.write(f, v);
  };
  const step1 = (components: string[], alternatives: unknown[] = []) => (p: any) => { p.systems[0] = system('cart', ['R1'], { step: 1, passed_over: [], new_components: [], components, alternatives }); };

  it('R5: a plan that names an ai_generated component fails; the same plan passes after the review', async () => {
    expect(await codes(shop(), step1(['a']), parts)).toEqual([]);
    expect(await codes(shop(), step1(['c']), parts)).toEqual(['ai_component']);
    expect(await codes(shop(), step1(['nope']), parts)).toEqual(['unknown_component']);
    const lift = async (p: ReturnType<typeof project>) => {
      p.write('src/c.ts', 'c');
      await p.aha(newArgs('c', 'src/c.ts'));
      const s = await signer();
      const r = p.read('components/c/component.json');
      await s.add('review', [{ id: 'c', hash: r.hash }]);
      for (const [f, v] of Object.entries(await s.files())) p.write(f, v);
      p.write('components/c/component.json', withClass(r, 'human_reviewed', 'owner'));
    };
    expect(await codes(shop(), step1(['c']), lift)).toEqual([]);
    expect(await codes(shop(), step1(['c']), async (p) => { await lift(p); p.write('src/c.ts', 'changed'); })).toEqual(['broken_component']);
  });

  it('R12: of two that fit, the plan selects the higher score', async () => {
    expect(await codes(shop(), step1(['a'], [{ id: 'b', instead_of: 'a' }]), parts)).toEqual(['lower_score']);
    expect(await codes(shop(), step1(['b'], [{ id: 'a', instead_of: 'b' }]), parts)).toEqual([]);
  });

  it('a bad form is a problem, not a crash; an unknown field is refused, because the person would not see it', () => {
    for (const v of [null, {}, { plan: {}, spec: {}, notes: [] }, { plan: { systems: [null] }, spec: { path: 'a', text: 'b' }, notes: [null] }]) expect(bundleForm(v).length).toBeGreaterThan(0);
    const files = shop();
    const b: any = { plan: files[PLAN], spec: { path: 'docs/shop.md', text: files['docs/shop.md'] }, notes: [] };
    expect(bundleForm(b)).toEqual([]);
    expect(bundleForm({ ...b, plan: { ...b.plan, hidden: 'x' } })[0]!.message).toMatch(/"hidden" is unknown/);
    expect(readSpec(String(files['docs/shop.md']))).toEqual({ ids: ['R1', 'R2'], slices: 2 });
  });

  it('"aha plan new" makes one system for each slice', async () => {
    const p = project({ 'docs/shop.md': shop()['docs/shop.md'] });
    expect((await p.aha(['plan', 'new', 'shop', '--spec', 'docs/shop.md'])).j.systems).toHaveLength(2);
    expect((await p.aha(['plan', 'new', 'shop', '--spec', 'docs/shop.md'])).code).toBe(2);
  });
});

describe('text and differences', () => {
  it('R28: hidden characters, direction marks and terminal codes become visible', () => {
    expect(visible('a\u202eb\u200bc\u001b[2Jd\r\n\te')).toBe('a⟨U+202E⟩b⟨U+200B⟩c⟨U+001B⟩[2Jd⟨U+000D⟩\n\te');
    expect(visible('naïve 日本語 👍')).toBe('naïve 日本語 👍');
  });

  it('the difference has every changed line, also for random texts', () => {
    const d = lineDiff('a\nb\nc\n', 'a\nx\nc\n');
    expect(d).toMatchObject({ added: 1, removed: 1 });
    expect(lineDiff('a', 'a\n')).toMatchObject({ added: 1, removed: 1 });
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let i = 0; i < 300; i++) {
      const [a, b] = [0, 1].map(() => Array.from({ length: rnd(14) }, () => 'abcd'[rnd(4)]));
      const text = (x: unknown[]) => x.map((l) => `${l}\n`).join('');
      const full = lineDiff(text(a!), text(b!), 100, i % 3 ? 900 : 2).hunks.flatMap((h) => h.lines);
      expect(full.filter((l) => l.t !== '+').map((l) => l.s)).toEqual(full.length ? a : []);
      expect(full.filter((l) => l.t !== '-').map((l) => l.s)).toEqual(full.length ? b : []);
      if (!full.length) expect(a).toEqual(b);
    }
  });
});
