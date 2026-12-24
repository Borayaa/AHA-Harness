/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// Slice 6: the plan check, the approval gate, the sign-in of the person and the commands around them. Every request
// goes through the real gate.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { visible } from '../app/text.js';
import { withClass } from '../src/aha/component';
import { lineDiff } from '../src/aha/diff';
import { bundleForm, readNote, readSpec } from '../src/aha/plan';
import { AHA_ENDPOINTS, API_INDEX, GUIDE } from '../src/spec';
import { newArgs, NOTE, project, shop, signer, system } from './aha-helpers';
import { HUB_PASSWORD, ORIGIN, PERSON_PASSWORD, world } from './aha-world';

const PLAN = 'aha/plans/shop.json';
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/** A server with the project "demo", and a repository with the plan "shop". */
async function setup() {
  const w = world();
  expect((await w.agent('PUT', '/v1/projects/demo', { title: 'Demo' })).status).toBe(201);
  const p = project(shop());
  const aha = (args: string[], env: Record<string, string | undefined> = {}, more = {}) => p.aha(args, { ...w.io(env), ...more });
  /** The person decides about the newest version in the app. */
  const decide = async (decision: string, body: Record<string, unknown> = {}, id = 'shop') => {
    const me = await w.person();
    await me.unlock();
    const v = (await me.api('GET', `/p/demo/plans/${id}`)).j;
    return me.api('POST', `/p/demo/plans/${id}/decide`, { decision, version: v.version, hash: v.hash, ...body });
  };
  const edit = (f: (plan: any) => void) => { const v = p.read(PLAN); f(v); p.write(PLAN, v); };
  return { ...w, ...p, aha, decide, edit };
}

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
      p.write(file, withClass({ ...p.read(file), grade: { status: 'graded', quality, model: 'm', rubric: '1' } }, 'human_reviewed', 'owner'));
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

describe('the approval gate', () => {
  it('R13 R20 R29: no build before the approval; then one hub task for each system, and a second start makes no more', async () => {
    const s = await setup();
    expect((await s.aha(['build', 'start', 'shop'])).code).toBe(1); // never submitted
    expect((await s.aha(['plan', 'submit', 'shop'])).code).toBe(5);
    expect(await s.aha(['build', 'start', 'shop'])).toMatchObject({ code: 1, j: { error: 'not_approved' } });
    expect((await s.agent('GET', '/p/demo/v1/items')).j.total).toBe(0);
    expect(await s.decide('approve')).toMatchObject({ status: 200, j: { state: 'approved', record: 1 } });
    expect((await s.aha(['plan', 'status', 'shop'])).code).toBe(0);
    const started = await s.aha(['build', 'start', 'shop']);
    expect(started).toMatchObject({ code: 0, j: { tasks: [{ system: 'cart', existed: false }, { system: 'pay', existed: false }] } });
    expect((await s.aha(['build', 'start', 'shop'])).j.tasks.map((t: any) => t.existed)).toEqual([true, true]);
    const items = (await s.agent('GET', '/p/demo/v1/items')).j;
    expect(items.total).toBe(2);
    expect(items.items.map((i: any) => [i.ext, i.state])).toEqual([['aha:shop:cart', 'todo'], ['aha:shop:pay', 'todo']]);
    expect((await s.agent('GET', '/v1/items')).j.total).toBe(0); // the other project has none
  });

  it('R25: one changed word needs a new approval, in the plan, the spec or a note', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await s.decide('approve');
    for (const [file, from, to] of [[PLAN, 'Makes the cart.', 'Makes the carts.'], ['docs/shop.md', 'A cart.', 'A cart!'], ['aha/research/pay.md', '# Research', '# Research 2']] as const) {
      const old = readFileSync(`${s.dir}/${file}`, 'utf8');
      s.write(file, old.replace(from, to));
      expect(await s.aha(['build', 'start', 'shop']), file).toMatchObject({ code: 1, j: { error: 'plan_changed' } });
      s.write(file, old);
    }
    expect((await s.aha(['build', 'start', 'shop'])).code).toBe(0);
    // A submitted new version waits: the old approval does not count any more.
    s.edit((p) => { p.summary = 'Makes a bigger shop.'; });
    expect((await s.aha(['plan', 'submit', 'shop'])).j).toMatchObject({ version: 2, state: 'waiting' });
    expect(await s.aha(['build', 'start', 'shop'])).toMatchObject({ code: 1, j: { error: 'not_approved' } });
  });

  it('R25: a decision about another version or another hash is refused', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    const me = await s.person();
    await me.unlock();
    const v1 = (await me.api('GET', '/p/demo/plans/shop')).j;
    s.edit((p) => { p.summary = 'Other text.'; });
    await s.aha(['plan', 'submit', 'shop']);
    for (const b of [{ version: 1, hash: v1.hash }, { version: 2, hash: v1.hash }, { version: 1 }, {}]) {
      expect(await me.api('POST', '/p/demo/plans/shop/decide', { decision: 'approve', ...b })).toMatchObject({ status: 409, j: { error: 'version_changed' } });
    }
    expect((await s.aha(['plan', 'status', 'shop'])).code).toBe(5);
  });

  it('R24 R25 R27: comments go to the agent as one message; the next version shows the difference', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    expect(await s.decide('changes')).toMatchObject({ status: 422, j: { error: 'comment_needed' } });
    expect(await s.decide('refuse')).toMatchObject({ status: 422 });
    const me = await s.person();
    const say = (body: string, anchor = {}) => me.api('POST', '/p/demo/comments', { kind: 'plan', id: 'shop', version: 1, anchor, body });
    expect((await say('Use one table.', { system: 'cart' })).status).toBe(201);
    expect((await say('Which bank?', { system: 'pay', quote: 'Makes the pay.' })).status).toBe(201);
    expect((await say('x', { system: 'nope' })).status).toBe(422);
    expect(await s.decide('approve')).toMatchObject({ status: 409, j: { error: 'open_comments' } });
    expect((await s.decide('changes', { comment: 'Almost right.' })).status).toBe(200);
    const inbox = (await s.agent('GET', '/p/demo/v1/messages?unread=1')).j.messages;
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ sender: 'aha', recipient: 'cloud-1', data: { aha: 'plan_changes', plan: 'shop', version: 1 } });
    for (const t of ['Almost right.', '1. [system cart] Use one table.', '2. [system pay] "Makes the pay.": Which bank?', 'aha plan submit shop --wait']) expect(inbox[0].body).toContain(t);
    const st = await s.aha(['plan', 'status', 'shop']);
    expect(st).toMatchObject({ code: 3, j: { state: 'changes', message: inbox[0].body } });
    expect(await s.aha(['plan', 'submit', 'shop'])).toMatchObject({ code: 1, j: { error: 'unchanged' } });
    s.edit((p) => { p.systems[0].description = 'Makes the cart with one table.'; });
    expect((await s.aha(['plan', 'submit', 'shop', '--note', 'One table now.'])).j.version).toBe(2);
    const v2 = (await me.api('GET', '/p/demo/plans/shop')).j;
    expect(v2).toMatchObject({ version: 2, note: 'One table now.', diff: { from: 1, added: 1, removed: 1 }, check: { ok: true } });
    expect(v2.diff.hunks[0].lines.filter((l: any) => l.t !== ' ').map((l: any) => l.t + l.s)).toEqual(['-Makes the cart.', '+Makes the cart with one table.']);
    for (const c of v2.comments) await me.api('POST', `/p/demo/comments/${c.id}/resolve`, {});
    expect((await s.decide('approve')).status).toBe(200);
    expect((await s.aha(['plan', 'status', 'shop'])).code).toBe(0);
    expect((await s.agent('GET', '/p/demo/v1/aha/ledger')).j.records.map((r: any) => [r.seq, r.type, r.person])).toEqual([[1, 'plan_changes', 'owner'], [2, 'plan_approved', 'owner']]);
  });

  it('R29: --wait ends as soon as the person decides; a refusal exits 4; the time ends with 5', async () => {
    const s = await setup();
    const waiting = s.aha(['plan', 'submit', 'shop', '--wait', '--timeout', '20']);
    await vi.waitFor(async () => expect((await s.agent('GET', '/p/demo/v1/aha/plans')).j.plans).toHaveLength(1));
    const t = Date.now();
    await s.decide('refuse', { comment: 'Not now.' });
    expect(await waiting).toMatchObject({ code: 4, j: { state: 'refused' } });
    expect(Date.now() - t).toBeLessThan(5000);
    s.edit((p) => { p.summary = 'Second try.'; });
    expect((await s.aha(['plan', 'submit', 'shop', '--wait', '--timeout', '1'])).code).toBe(5);
    expect((await s.aha(['plan', 'status', 'shop', '--wait', '--timeout', '241'])).code).toBe(2);
  });

  it('the server runs the check itself: a plan that fails never reaches the person, and a false class does not help', async () => {
    const s = await setup();
    s.write('src/x.ts', 'x');
    await s.aha(newArgs('x', 'src/x.ts'));
    const bad: any = { plan: s.read(PLAN), spec: { path: 'docs/shop.md', text: shop()['docs/shop.md'] }, notes: ['cart', 'pay'].map((n) => ({ path: `aha/research/${n}.md`, text: NOTE() })) };
    bad.plan.systems[0] = system('cart', ['R1'], { step: 1, passed_over: [], new_components: [], components: ['x'] });
    const forged = withClass(s.read('components/x/component.json'), 'human_reviewed', 'owner');
    const r = await s.agent('POST', '/p/demo/v1/aha/plans', { bundle: bad, components: [forged] });
    expect(r).toMatchObject({ status: 422, j: { error: 'check_failed', problems: [{ code: 'broken_component' }] } });
    expect((await s.agent('GET', '/v1/aha/inbox')).j.waiting).toEqual([]);
    expect((await s.agent('GET', '/p/demo/v1/aha/components?id=x')).j.components).toMatchObject([{ valid: false, message_to: null }]);
  });

  it('R23: the inbox has the waiting plans of all projects and the messages to the person', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await s.agent('POST', '/p/demo/v1/messages', { to: 'person:owner', body: 'May I change the cart?' });
    await s.agent('POST', '/v1/messages', { to: 'person:owner', body: 'A question of the first project.' });
    const me = await s.person();
    const box = (await me.api('GET', '/inbox')).j;
    expect(box.waiting).toMatchObject([{ kind: 'plan', project: 'demo', id: 'shop', version: 1, agent: 'cloud-1' }]);
    expect(box.messages.map((m: any) => [m.project, m.body]).sort()).toEqual([['demo', 'May I change the cart?'], ['englishbright', 'A question of the first project.']]);
    const cli = await s.aha(['inbox']);
    expect([cli.j.waiting, cli.j.messages]).toEqual([box.waiting, box.messages]);
    const m = box.messages.find((x: any) => x.project === 'demo');
    expect((await me.api('POST', '/p/demo/messages/read', { ids: [m.id] })).j).toEqual({ marked: 1 });
    await s.decide('approve');
    expect((await me.api('GET', '/inbox')).j).toMatchObject({ waiting: [], messages: [{ project: 'englishbright' }] });
  });

  it('R22: new content of a reviewed component sends one message to its owner', async () => {
    const s = await setup();
    s.write('src/x.ts', 'x');
    await s.aha(newArgs('x', 'src/x.ts'));
    const r = s.read('components/x/component.json');
    const { hashOf } = await import('../src/aha/canon');
    // A review record in the ledger of the server (the review screens come in the next step).
    await s.agent('GET', '/p/demo/v1/aha/ledger');
    s.db('_aha').prepare('INSERT INTO aha_ledger (project, seq, record) VALUES (?, 1, ?)').run('demo', JSON.stringify({ v: 1, seq: 1, project: 'demo', type: 'review', person: 'owner', at: 'x', subject: { kind: 'review', id: 'r', version: 1, hash: await hashOf(1), components: [{ id: 'x', hash: r.hash }] }, prev: null }));
    const put = (c: unknown) => s.agent('PUT', '/p/demo/v1/aha/registry', { components: [c] });
    await put(withClass(r, 'human_reviewed', 'owner'));
    expect((await s.agent('GET', '/v1/aha/inbox')).j.messages).toEqual([]);
    for (let i = 0; i < 2; i++) await put({ ...withClass(r, 'human_reviewed', 'owner'), hash: await hashOf(2) });
    expect((await s.agent('GET', '/v1/aha/inbox')).j.messages).toMatchObject([{ project: 'demo', recipient: 'person:owner', data: { aha: 'component_changed', component: 'x' } }]);
  });

  it('"aha ledger pull" writes a ledger that "aha check" accepts, and refuses another key', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await s.decide('approve');
    const pull = await s.aha(['ledger', 'pull']);
    expect(pull).toMatchObject({ code: 0, j: { records: 1 } });
    expect(await s.aha(['check'])).toMatchObject({ code: 0, j: { ledger_records: 1, ledger_key: pull.j.key } });
    s.write('aha/ledger-key.json', { kty: 'OKP', crv: 'Ed25519', x: 'AAAA' });
    expect(await s.aha(['ledger', 'pull'])).toMatchObject({ code: 1, j: { error: 'key_changed', server: pull.j.key } });
    expect((await s.aha(['ledger', 'pull', '--accept-key', pull.j.key])).code).toBe(0);
  });
});

describe('only a person decides', () => {
  const yes = (v: any) => ({ decision: 'approve', version: v.version, hash: v.hash });

  it('R28: the hub password, a batch, a forged header and an agent name are refused', async () => {
    const s = await setup();
    const { version, hash } = (await s.aha(['plan', 'submit', 'shop'])).j;
    const b = yes({ version, hash });
    for (const path of ['/p/demo/v1/aha/plans/shop/decide', '/v1/aha/person/plans/shop/decide', '/v1/aha/../person/plans/shop/decide', '/v1/aha/door/session', '/v1/aha/comments', '/s/_aha/person/plans/shop/decide', '/p/_aha/v1/aha/plans']) {
      const r = await s.agent('POST', path, b);
      expect(r.status, path).toBeGreaterThanOrEqual(400);
    }
    expect((await s.agent('POST', '/p/demo/v1/batch', { ops: [{ method: 'POST', path: '/v1/aha/plans/shop/decide', body: b }] })).status).toBe(409);
    const basic = `Basic ${btoa(`x:${HUB_PASSWORD}`)}`;
    const forged = { origin: ORIGIN, 'content-type': 'application/json', authorization: basic, 'x-aha-session': 'x', 'x-aha-key': 'x', 'x-hub-space': '_aha', cookie: `__Host-aha=${'0'.repeat(64)}` };
    expect((await s.raw('/app/api/p/demo/plans/shop/decide', { method: 'POST', headers: forged, body: JSON.stringify(b) })).status).toBe(401);
    expect((await s.raw('/app/api/inbox', { headers: { authorization: basic } })).status).toBe(401);
    expect((await s.agent('GET', '/v1/messages?unread=1', undefined, 'person:owner')).j.error).toBe('bad_agent');
    expect((await s.aha(['plan', 'status', 'shop'])).code).toBe(5);
    expect((await s.agent('GET', '/p/demo/v1/aha/ledger')).j.records).toEqual([]);
  });

  it('R28: the cookie alone cannot decide; the key ends after 15 minutes; the session ends after 12 hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const s = await setup();
    const v = (await s.aha(['plan', 'submit', 'shop'])).j;
    const me = await s.person();
    const decide = () => me.api('POST', '/p/demo/plans/shop/decide', yes(v));
    expect(await decide()).toMatchObject({ status: 403, j: { error: 'password_needed' } });
    await me.unlock();
    vi.setSystemTime(Date.now() + 15 * 60_000);
    expect(await decide()).toMatchObject({ status: 403, j: { error: 'password_needed' } });
    await me.unlock();
    // The key of one session is not good in another one.
    const other = await s.person();
    expect((await other.api('POST', '/p/demo/plans/shop/decide', yes(v), { 'x-aha-key': me.headers['x-aha-key']! })).status).toBe(403);
    vi.setSystemTime(Date.now() + 12 * 3600_000);
    expect((await decide()).status).toBe(401);
    expect((await (await s.person()).api('GET', '/inbox')).status).toBe(200);
  });

  it('R28: sign-out ends the session on the server; a new password ends all sessions', async () => {
    const s = await setup();
    const a = await s.person();
    const b = await s.person();
    expect((await s.raw('/app/signout', { method: 'POST', headers: a.headers, body: '{}' })).headers.get('set-cookie')).toMatch(/Max-Age=0/);
    expect((await a.api('GET', '/inbox')).status).toBe(401);
    expect((await b.api('GET', '/inbox')).status).toBe(200);
    s.env.AHA_PERSON_PASSWORD = 'another-long-password';
    expect((await b.api('GET', '/inbox')).status).toBe(401);
  });

  it('R28: a write from another origin, or without an origin, is refused', async () => {
    const s = await setup();
    const me = await s.person();
    for (const origin of ['https://evil.example', 'null', undefined]) {
      const { origin: _, ...rest } = me.headers;
      const r = await s.raw('/app/api/key', { method: 'POST', headers: origin ? { ...rest, origin } : rest, body: JSON.stringify({ password: PERSON_PASSWORD }) });
      expect(r.status, String(origin)).toBe(403);
    }
  });

  it('R28: nobody signs in without the secret, with a short one, or when it is the hub password', async () => {
    for (const AHA_PERSON_PASSWORD of [undefined, '', 'short', HUB_PASSWORD]) {
      const w = world({ env: { AHA_PERSON_PASSWORD } });
      expect((await w.person(AHA_PERSON_PASSWORD ?? '')).status, String(AHA_PERSON_PASSWORD)).toBe(503);
    }
    expect((await world().person('wrong')).status).toBe(401);
    expect((await world().person(HUB_PASSWORD)).status).toBe(401);
  });

  it('R28: wrong passwords are limited, on the sign-in and on the key, apart from the limit of the hub', async () => {
    const store = new Map<string, string>();
    const w = world({ env: { LOGIN_LIMIT: { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => void store.set(k, v), delete: async (k: string) => void store.delete(k) } } });
    const me = await w.person();
    const ip = { 'cf-connecting-ip': '203.0.113.9' };
    for (let i = 0; i < 5; i++) expect((await me.api('POST', '/key', { password: 'no' }, ip)).status).toBe(401);
    expect((await me.api('POST', '/key', { password: 'no' }, ip)).status).toBe(429);
    const signIn = await w.raw('/app/signin', { method: 'POST', headers: { ...me.headers, ...ip }, body: JSON.stringify({ password: PERSON_PASSWORD }) });
    expect(signIn.status).toBe(429);
    expect(signIn.headers.get('retry-after')).toBeTruthy();
    expect((await w.raw('/v1/stats', { headers: { ...ip, authorization: `Bearer ${HUB_PASSWORD}` } })).status).toBe(200);
  });

  it('the sign-in page is the only open page; the cookie is strict; "next" stays inside the app', async () => {
    const w = world();
    const page = await w.raw('/app/plan/demo/shop');
    expect(await page.text()).toContain('name="next" value="/app/plan/demo/shop"');
    expect(page.headers.get('content-security-policy')).toMatch(/default-src 'none'.*frame-ancestors 'none'/);
    expect((await w.raw('/app/static/text.js')).status).toBe(401);
    expect((await w.raw('/text.js')).status).toBe(401);
    const form = (next: string) => w.raw('/app/signin', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ password: PERSON_PASSWORD, next }).toString() });
    const r = await form('/app/plan/demo/shop');
    expect([r.status, r.headers.get('location')]).toEqual([303, '/app/plan/demo/shop']);
    expect(r.headers.get('set-cookie')).toMatch(/^__Host-aha=[0-9a-f]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
    for (const next of ['https://evil.example', '//evil.example', '/app//evil', '/v1/projects', '/app/../v1', '/app/"><script>']) expect((await form(next)).headers.get('location'), next).toBe('/app/');
  });

  it('a browser at / goes to the app; every other client gets the old answers', async () => {
    const w = world();
    const nav = await w.raw('/', { headers: { 'sec-fetch-mode': 'navigate' } });
    expect([nav.status, nav.headers.get('location')]).toEqual([302, '/app/']);
    expect((await w.raw('/')).status).toBe(401);
    expect((await w.agent('GET', '/')).j.service).toMatch(/agent hub/);
    expect((await w.raw('/v1/board', { headers: { 'sec-fetch-mode': 'navigate' } })).status).toBe(401);
  });
});

describe('the decision on the command line', () => {
  const tty = (password = PERSON_PASSWORD, yes = true) => ({ askPassword: async () => password, confirm: async () => yes });

  it('R29: a person approves with the password; the session ends after it', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    expect((await s.aha(['approve', 'shop', '--url', ORIGIN], {}, tty('wrong password'))).code).toBe(2);
    expect((await s.aha(['approve', 'shop', '--url', ORIGIN], {}, tty(PERSON_PASSWORD, false))).j.error).toBe('not_confirmed');
    expect((await s.aha(['changes', 'shop', '--url', ORIGIN], {}, tty())).code).toBe(2);
    const done = await s.aha(['approve', 'shop', '--url', ORIGIN], {}, tty());
    expect(done).toMatchObject({ code: 0, j: { state: 'approved' } });
    expect(done.err).toContain('A small shop');
    expect(s.db('_aha').prepare('SELECT COUNT(*) AS n FROM aha_sessions').get()).toEqual({ n: 0 });
  });

  it('R28 R29: refused without a terminal and in an agent session; the password never goes to an address from the env', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    const none = await s.aha(['approve', 'shop', '--url', ORIGIN]);
    expect([none.code, none.j.message]).toEqual([2, expect.stringMatching(/real terminal/)]);
    const claude = await s.aha(['approve', 'shop', '--url', ORIGIN], { CLAUDECODE: '1' }, tty());
    expect([claude.code, claude.j.message]).toEqual([2, expect.stringMatching(/agent session/)]);
    const seen: string[] = [];
    await s.aha(['approve', 'shop'], { AHA_URL: 'https://evil.example' }, { ...tty(), fetch: async (u: string) => { seen.push(u); throw new Error('stop'); } });
    expect(seen).toEqual(['https://agent.blacksnake.my.id/app/signin']);
    expect((await s.aha(['plan', 'status', 'shop'])).code).toBe(5);
  });

  it('R29: no connection, no password in the env, a bad address → exit 2', async () => {
    const s = await setup();
    expect((await s.aha(['plan', 'status', 'shop'], {}, { fetch: async () => { throw new Error('x'); } })).code).toBe(2);
    expect((await s.aha(['plan', 'status', 'shop'], { AGENT_HUB_TOKEN: undefined })).code).toBe(2);
    expect((await s.aha(['plan', 'status', 'shop'], { AHA_URL: 'http://evil.example' })).code).toBe(2);
    expect((await s.aha(['plan', 'status', 'shop'], { AGENT_HUB_TOKEN: 'wrong' })).code).toBe(2);
    expect((await s.aha(['plan', 'status', 'none'])).code).toBe(1);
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

describe('the index and the guide', () => {
  it('every listed AHA endpoint answers; the guide has the flow', async () => {
    const w = world();
    for (const [method, path] of AHA_ENDPOINTS) {
      const r = await w.agent(method, path.replace('{id}', 'x'), method === 'GET' ? undefined : {});
      expect(r.j.error, `${method} ${path}`).not.toBe('not_found');
    }
    expect((await w.agent('POST', '/v1/aha/nope', {})).j.error).toBe('not_found');
    expect(API_INDEX.aha_endpoints).toHaveLength(AHA_ENDPOINTS.length);
    expect(GUIDE).toContain('## Accountable plans (AHA)');
  });
});
