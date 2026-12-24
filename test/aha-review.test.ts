/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// The review gate (R5, R6, R26, R27, R31) and the complete flow, through the real gate.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newArgs, project, shop } from './aha-helpers';
import { ORIGIN, PERSON_PASSWORD, world } from './aha-world';

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

const TESTS = ['--tests', 'npm test: 3 passed'];

async function setup(files: Record<string, unknown> = {}) {
  const w = world();
  await w.agent('PUT', '/v1/projects/demo', { title: 'Demo' });
  const p = project({ ...shop(), 'src/cart.ts': 'export const cart = 1;\n', ...files });
  const aha = (args: string[], env = {}, more = {}) => p.aha(args, { ...w.io(env), ...more });
  const me = await w.person();
  await me.unlock();
  const view = async (id = 'cart') => (await me.api('GET', `/p/demo/reviews/${id}`)).j;
  const mark = async (id = 'cart') => { const v = await view(id); for (const f of v.files) expect((await me.api('POST', `/p/demo/reviews/${id}/viewed`, { version: v.version, component: f.component, path: f.path })).status).toBe(200); };
  const decide = async (decision: string, body: Record<string, unknown> = {}, id = 'cart') => {
    const v = await view(id);
    return me.api('POST', `/p/demo/reviews/${id}/decide`, { decision, version: v.version, hash: v.hash, ...body });
  };
  await aha(newArgs('cart', 'src/cart.ts'));
  return { ...w, ...p, aha, me, view, mark, decide };
}

describe('the review gate', () => {
  it('R26: a review is recorded only when each file is viewed, no comment is open and the tests are confirmed', async () => {
    const s = await setup();
    expect((await s.aha(['review', 'submit', 'cart', ...TESTS])).code).toBe(5);
    const v = await s.view();
    expect(v).toMatchObject({ state: 'waiting', tests: { command: 'npm test', result: '3 passed' }, lines: 6, viewed: 0, files: [{ path: 'About this component', status: 'added' }, { path: 'src/cart.ts', status: 'added', added: 1, removed: 0 }] });
    expect(await s.decide('approve', { tests_confirmed: true })).toMatchObject({ status: 409, j: { error: 'not_viewed', files: ['About this component', 'src/cart.ts'] } });
    await s.me.api('POST', '/p/demo/reviews/cart/viewed', { version: 1, component: 'cart', path: 'src/cart.ts' });
    expect((await s.decide('approve', { tests_confirmed: true })).j.files).toEqual(['About this component']);
    await s.mark();
    expect((await s.decide('approve')).j.error).toBe('not_confirmed');
    expect((await s.decide('approve', { tests_confirmed: 'yes' })).j.error).toBe('not_confirmed');
    const c = await s.me.api('POST', '/p/demo/comments', { kind: 'review', id: 'cart', version: 1, anchor: { component: 'cart', path: 'src/cart.ts', line: 1, side: 'new' }, body: 'Why 1?' });
    expect((await s.decide('approve', { tests_confirmed: true })).j.error).toBe('open_comments');
    await s.me.api('POST', `/p/demo/comments/${c.j.id}/resolve`, {});
    await s.me.api('POST', '/p/demo/reviews/cart/viewed', { version: 1, component: 'cart', path: 'src/cart.ts', viewed: false });
    expect((await s.decide('approve', { tests_confirmed: true })).j.error).toBe('not_viewed');
    await s.mark();
    expect(await s.decide('approve', { tests_confirmed: true })).toMatchObject({ status: 200, j: { state: 'approved', record: 1 } });
    expect((await s.agent('GET', '/p/demo/v1/aha/ledger')).j.records[0]).toMatchObject({ type: 'review', person: 'owner', subject: { changed_lines: 6, tests_confirmed: true, components: [{ id: 'cart' }] } });
  });

  it('R26: 400 changed lines pass, 401 are refused', async () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}\n`).join('');
    const s = await setup({ 'src/cart.ts': lines(395) });
    expect((await s.aha(['review', 'submit', 'cart', ...TESTS])).code).toBe(5); // 395 + 5 lines about the component
    expect((await s.view()).lines).toBe(400);
    s.write('src/cart.ts', lines(396));
    await s.aha(['component', 'hash', 'cart', '--write']);
    expect(await s.aha(['review', 'submit', 'cart', ...TESTS])).toMatchObject({ code: 1, j: { error: 'too_many_lines', lines: 401 } });
  });

  it('R6: no request of an agent records a review, and a review record that an agent sends is not stored', async () => {
    const s = await setup();
    const { version, hash } = (await s.aha(['review', 'submit', 'cart', ...TESTS])).j;
    const b = { decision: 'approve', version, hash, tests_confirmed: true, person: 'owner' };
    for (const [m, path] of [['POST', 'reviews/cart/decide'], ['POST', 'reviews/cart/viewed'], ['POST', 'ledger'], ['PUT', 'ledger'], ['POST', 'comments']] as const) expect((await s.agent(m, `/p/demo/v1/aha/${path}`, b)).status, path).toBe(404);
    expect((await s.agent('GET', '/p/demo/v1/aha/ledger')).j.records).toEqual([]);
    expect((await s.aha(['review', 'status', 'cart'])).code).toBe(5);
  });

  it('R6: the server makes the hash and the difference itself: files that do not agree with the record are refused', async () => {
    const s = await setup();
    const rec = s.read('components/cart/component.json');
    const send = (contents: unknown, record = rec) => s.agent('POST', '/p/demo/v1/aha/reviews', { id: 'cart', components: [{ record, files: null }], files: [{ component: 'cart', contents }], tests: { command: 'a', result: 'b' } });
    expect((await send({ 'src/cart.ts': 'harmless\n' })).j.error).toBe('hash_stale');
    expect((await send({})).j.error).toBe('wrong_files');
    expect((await send({ 'src/cart.ts': 'export const cart = 1;\n', 'src/more.ts': 'x' })).j.error).toBe('wrong_files');
    expect((await send({ 'src/cart.ts': 1 })).j.error).toBe('invalid');
    expect((await send({ 'src/cart.ts': 'export const cart = 1;\n' }, { ...rec, purpose: 'Something else.' })).j.error).toBe('hash_stale');
    expect((await send({ 'src/cart.ts': 'export const cart = 1;\n' })).status).toBe(201);
  });

  it('R26: the next review shows only what changed since the last read content; the marks of unchanged files stay', async () => {
    const s = await setup({ 'src/b.ts': 'b\n' });
    await s.aha(newArgs('pair', 'src/b.ts'));
    s.write('src/c.ts', 'c\n');
    await s.aha(['review', 'submit', 'cart', 'pair', '--id', 'both', ...TESTS]);
    await s.mark('both');
    s.write('src/b.ts', 'b2\n');
    await s.aha(['component', 'hash', 'pair', '--write']);
    await s.aha(['review', 'submit', 'cart', 'pair', '--id', 'both', ...TESTS]);
    const v2 = await s.view('both');
    expect(v2.version).toBe(2);
    expect(v2.files.filter((f: any) => !f.viewed).map((f: any) => f.path)).toEqual(['src/b.ts']);
    await s.mark('both');
    expect((await s.decide('approve', { tests_confirmed: true }, 'both')).status).toBe(200);
    s.write('src/b.ts', 'b2\nb3\n');
    await s.aha(['component', 'hash', 'pair', '--write']);
    expect((await s.aha(['review', 'submit', 'cart', ...TESTS])).j.error).toBe('unchanged');
    await s.aha(['review', 'submit', 'pair', ...TESTS]);
    expect(await s.view('pair')).toMatchObject({ lines: 1, files: [{ path: 'src/b.ts', status: 'changed', added: 1, removed: 0 }] });
  });

  it('R27: the comments on lines go to the agent as one message, and the exit code is 3', async () => {
    const s = await setup();
    await s.aha(['review', 'submit', 'cart', ...TESTS]);
    const say = (anchor: unknown, body: string) => s.me.api('POST', '/p/demo/comments', { kind: 'review', id: 'cart', version: 1, anchor, body });
    await say({ component: 'cart', path: 'src/cart.ts', line: 1, side: 'new' }, 'Name this.');
    await say({ component: 'cart', path: 'src/cart.ts' }, 'Add a test.');
    await say({}, 'Good start.');
    expect((await say({ component: 'cart', path: 'nope' }, 'x')).status).toBe(422);
    expect((await say({ component: 'cart', path: 'src/cart.ts', line: 1, side: 'left' }, 'x')).status).toBe(422);
    await s.decide('changes');
    const m = (await s.agent('GET', '/p/demo/v1/messages?unread=1')).j.messages;
    expect(m).toHaveLength(1);
    for (const t of ['1. [src/cart.ts, line 1] Name this.', '2. [src/cart.ts] Add a test.', '3. Good start.', 'aha review submit … --id cart --wait']) expect(m[0].body).toContain(t);
    expect((await s.aha(['review', 'status', 'cart'])).code).toBe(3);
  });

  it('R31: only a confirmed authorship makes human_written; a review gives human_reviewed', async () => {
    const s = await setup();
    await s.aha(['review', 'submit', 'cart', '--authorship']);
    expect((await s.view()).authorship).toBe(true);
    await s.mark();
    expect((await s.decide('approve', { tests_confirmed: true })).j.error).toBe('not_confirmed');
    expect((await s.decide('approve', { authorship_confirmed: true })).status).toBe(200);
    expect((await s.aha(['ledger', 'pull'])).j.lifted).toEqual([{ id: 'cart', class: 'human_written', score: 500 }]);
    expect((await s.aha(['check'])).code).toBe(0);
    const t = await setup();
    await t.aha(['review', 'submit', 'cart', ...TESTS]);
    await t.mark();
    await t.decide('approve', { tests_confirmed: true, authorship_confirmed: true });
    expect((await t.aha(['ledger', 'pull'])).j.lifted).toEqual([{ id: 'cart', class: 'human_reviewed', score: 300 }]);
  });

  it('R23 R29: the inbox and "aha show" have the review; the command sends the person to the app to record it', async () => {
    const s = await setup();
    await s.aha(['review', 'submit', 'cart', ...TESTS]);
    expect((await s.aha(['inbox'])).j.waiting).toMatchObject([{ kind: 'review', id: 'cart', title: 'The cart' }]);
    expect((await s.aha(['show', 'cart'])).j).toMatchObject({ kind: 'review', files: { length: 2 } });
    const tty = { askPassword: async () => PERSON_PASSWORD, confirm: async () => true };
    expect(await s.aha(['approve', 'cart', '--url', ORIGIN], {}, tty)).toMatchObject({ code: 1, j: { error: 'use_app' } });
    expect((await s.aha(['refuse', 'cart', 'No.', '--url', ORIGIN], {}, tty)).code).toBe(0);
    expect((await s.aha(['review', 'status', 'cart'])).code).toBe(4);
  });
});

describe('the complete flow', () => {
  it('R5 R6 R7 R13 R20 R25 R27: plan, comments, version 2, approval, build, review, void review', async () => {
    const s = await setup();
    // 1. The agent submits and waits. The person comments and asks for changes.
    const first = s.aha(['plan', 'submit', 'shop', '--wait', '--timeout', '20']);
    await vi.waitFor(async () => expect((await s.me.api('GET', '/inbox')).j.waiting).toMatchObject([{ kind: 'plan', id: 'shop' }]));
    expect((await s.aha(['build', 'start', 'shop'])).code).toBe(1);
    const plan = async () => (await s.me.api('GET', '/p/demo/plans/shop')).j;
    const v1 = await plan();
    const c = await s.me.api('POST', '/p/demo/comments', { kind: 'plan', id: 'shop', version: 1, anchor: { system: 'cart' }, body: 'Use one table.' });
    await s.me.api('POST', '/p/demo/plans/shop/decide', { decision: 'changes', version: 1, hash: v1.hash });
    // 2. The waiting agent gets the comments as one message and submits version 2. The person sees the difference.
    const got = await first;
    expect(got).toMatchObject({ code: 3, j: { message: expect.stringContaining('[system cart] Use one table.') } });
    const file = s.read('aha/plans/shop.json');
    file.systems[0].description = 'Makes the cart with one table.';
    s.write('aha/plans/shop.json', file);
    const second = s.aha(['plan', 'submit', 'shop', '--wait', '--timeout', '20']);
    await vi.waitFor(async () => expect((await plan()).version).toBe(2));
    const v2 = await plan();
    expect(v2.diff).toMatchObject({ from: 1, added: 1, removed: 1 });
    await s.me.api('POST', `/p/demo/comments/${c.j.id}/resolve`, {});
    await s.me.api('POST', '/p/demo/plans/shop/decide', { decision: 'approve', version: 2, hash: v2.hash });
    expect((await second).code).toBe(0);
    // 3. The build starts: one task for each system.
    expect((await s.aha(['build', 'start', 'shop'])).j.tasks.map((t: any) => t.system)).toEqual(['cart', 'pay']);
    expect((await s.agent('GET', '/p/demo/v1/items?label=aha')).j.total).toBe(2);
    // 4. The review.
    await s.aha(['review', 'submit', 'cart', ...TESTS]);
    await s.mark();
    expect((await s.decide('approve', { tests_confirmed: true })).status).toBe(200);
    // 5. The class goes up. One changed byte makes the review void.
    await s.aha(['ledger', 'pull']);
    expect(s.read('components/cart/component.json')).toMatchObject({ class: 'human_reviewed', score: 300, owner: 'owner' });
    expect(await s.aha(['check'])).toMatchObject({ code: 0, j: { ledger_records: 3 } });
    s.write('src/cart.ts', 'export const cart = 2;\n');
    expect(await s.aha(['check'])).toMatchObject({ code: 1, j: { problems: [{ code: 'review_void' }] } });
  });
});
