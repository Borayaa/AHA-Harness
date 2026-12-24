/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// Slice 6: the approval gate, the sign-in of the person and the commands around them. Every request
// goes through the real gate.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashOf, sha256 } from '../src/aha/canon';
import { withClass } from '../src/aha/component';
import { verifyLedger } from '../src/aha/ledger';
import { bundleForm, bundleHash, planText, readNote } from '../src/aha/plan';
import { AHA_ENDPOINTS, API_INDEX, GUIDE } from '../src/spec';
import { newArgs, NOTE, project, shop, source, system } from './aha-helpers';
import { appCsp } from '../src/aha/web';
import { HUB_PASSWORD, ORIGIN, PERSON_PASSWORD, world } from './aha-world';

const PLAN = 'aha/plans/shop.json';
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/** The hashes of the files of a record, as `aha` sends them. */
const shas = (p: { dir: string }, r: any) => Promise.all(r.files.map(async (f: string) => [f, await sha256(readFileSync(`${p.dir}/${f}`))]));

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
    expect(v2.diff.hunks[0].lines.filter((l: any) => l.t !== ' ').map((l: any) => l.t + l.s)).toEqual(['-Description: Makes the cart.', '+Description: Makes the cart with one table.']);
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
    const r = await s.agent('POST', '/p/demo/v1/aha/plans', { bundle: bad, components: [{ record: forged, files: await shas(s, forged) }] });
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
    // A review record in the ledger of the server (the review screens come in the next step).
    await s.agent('GET', '/p/demo/v1/aha/ledger');
    s.db('_aha').prepare('INSERT INTO aha_ledger (project, seq, record) VALUES (?, 1, ?)').run('demo', JSON.stringify({ v: 1, seq: 1, project: 'demo', type: 'review', person: 'owner', at: 'x', subject: { kind: 'review', id: 'r', version: 1, hash: await hashOf(1), components: [{ id: 'x', hash: r.hash }] }, prev: null }));
    const reviewed = withClass(r, 'human_reviewed', 'owner');
    const put = async (record: any) => s.agent('PUT', '/p/demo/v1/aha/registry', { components: [{ record, files: await shas(s, record) }] });
    const found = async () => (await s.agent('GET', '/p/demo/v1/aha/components?id=x')).j.components[0];
    await put(reviewed);
    expect(await found()).toMatchObject({ valid: true, message_to: 'person:owner' });
    expect((await s.agent('GET', '/v1/aha/inbox')).j.messages).toEqual([]);
    // A later refusal ends the review at once, without a new snapshot.
    const refusal = { v: 1, seq: 2, project: 'demo', type: 'review_refused', person: 'owner', at: 'x', subject: { kind: 'review', id: 'r2', version: 1, hash: await hashOf(1), components: [{ id: 'x', hash: r.hash }] }, prev: null };
    s.db('_aha').prepare('INSERT INTO aha_ledger (project, seq, record) VALUES (?, 2, ?)').run('demo', JSON.stringify(refusal));
    expect((await found()).valid).toBe(false);
    s.db('_aha').prepare('DELETE FROM aha_ledger WHERE seq = 2').run();
    expect((await found()).valid).toBe(true);
    // Other text, other file names or no proof under the reviewed hash are not valid.
    for (const lie of [{ ...reviewed, purpose: 'Takes payments.' }, { ...reviewed, files: ['aha.json'] }]) {
      await put(lie);
      expect((await found()).valid).toBe(false);
    }
    await s.agent('PUT', '/p/demo/v1/aha/registry', { components: [{ record: reviewed, files: null }] });
    expect((await found()).valid).toBe(false);
    const old = (await s.agent('GET', '/v1/aha/inbox')).j.messages.length;
    expect(old).toBe(2);
    s.write('src/x.ts', 'changed');
    for (let i = 0; i < 2; i++) await put(reviewed); // the record keeps the old hash: the files say the truth
    expect((await s.agent('GET', '/v1/aha/inbox')).j.messages).toHaveLength(3);
    expect((await s.agent('GET', '/v1/aha/inbox')).j.messages[2]).toMatchObject({ project: 'demo', sender: 'aha', recipient: 'person:owner', data: { aha: 'component_changed', component: 'x' } });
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

describe('attacks on the approval (from the independent review)', () => {
  /** The plan "shop" uses one open-source component in the cart. */
  async function withZod() {
    const s = await setup();
    s.write('zod.json', source());
    expect((await s.aha(['component', 'new', 'zod', '--name', 'Zod', '--purpose', 'Checks data.', '--interface', 'z.object()', '--class', 'open_source', '--source', 'zod.json'])).code).toBe(0);
    s.edit((p) => { p.systems[0] = system('cart', ['R1'], { step: 4, passed_over: [1, 2, 3].map((step) => ({ step, reason: 'No part fits for this.' })), new_components: [], components: ['zod'] }); });
    expect((await s.aha(['plan', 'submit', 'shop'])).code).toBe(5);
    const swap = async () => {
      const record = { ...s.read('components/zod/component.json'), source: source({ version: '4.1.1' }) };
      s.write('components/zod/component.json', record);
      return s.agent('PUT', '/p/demo/v1/aha/registry', { components: [{ record, files: await shas(s, record) }] });
    };
    return { ...s, swap };
  }

  it('R25: a component that changes after the approval, or before it, needs a new approval', async () => {
    const a = await withZod();
    const { hash } = (await a.aha(['plan', 'status', 'shop'])).j;
    await a.decide('approve');
    await a.swap();
    expect(await a.agent('POST', '/p/demo/v1/aha/plans/shop/build', { hash })).toMatchObject({ status: 409, j: { error: 'component_changed', components: ['zod'] } });
    expect((await a.aha(['build', 'start', 'shop'])).code).toBe(1);
    const b = await withZod();
    await b.swap();
    expect(await b.decide('approve')).toMatchObject({ status: 409, j: { error: 'component_changed' } });
    // The new submission is a new version, and the difference shows the new hash.
    expect((await b.aha(['plan', 'submit', 'shop'])).j.version).toBe(2);
    expect((await b.decide('approve')).status).toBe(200);
  });

  it('R13: the state "approved" without a ledger record starts nothing', async () => {
    const s = await setup();
    const { hash } = (await s.aha(['plan', 'submit', 'shop'])).j;
    s.db('_aha').prepare("UPDATE aha_plans SET state = 'approved'").run();
    expect((await s.agent('POST', '/p/demo/v1/aha/plans/shop/build', { hash })).j.error).toBe('not_approved');
  });

  it('R28: one version gets one decision; decisions at the same time make one good chain', async () => {
    const s = await setup();
    const ids = ['p1', 'p2', 'p3', 'p4'];
    for (const id of ids) {
      s.write(`aha/plans/${id}.json`, { ...s.read(PLAN), id });
      await s.aha(['plan', 'submit', id]);
    }
    const all = await Promise.all([...ids, ...ids].map((id) => s.decide('approve', {}, id)));
    expect(all.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 409, 409, 409, 409]);
    expect((await s.decide('refuse', { comment: 'x' }, 'p1')).j.error).toBe('decided');
    const l = (await s.agent('GET', '/p/demo/v1/aha/ledger')).j;
    expect((await verifyLedger(l.records, l.key, 'demo', l.head))).toMatchObject({ problems: [], good: { length: 4 } });
  });

  it('R27: no agent can take the name of the server, or the key of a message before the server uses it', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    expect((await s.agent('POST', '/p/demo/v1/messages?_idem=aha-message-1', { to: 'nobody', body: 'x' }, 'aha')).j.error).toBe('bad_agent');
    const keys = () => s.db('_aha').prepare('SELECT key FROM aha_outbox').all();
    const real = s.env.HUB.get;
    s.env.HUB.get = (id: string) => (id === 'demo' ? { fetch: async (r: Request) => (r.url.endsWith('/v1/messages') ? new Response('{}', { status: 503 }) : real(id).fetch(r)) } : real(id));
    await s.decide('changes', { comment: 'STOP this' });
    expect(keys()).toEqual([{ key: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    s.env.HUB.get = real;
    await s.agent('PUT', '/p/demo/v1/aha/registry', { components: [] }); // the next write delivers it
    expect(keys()).toEqual([]);
    expect((await s.agent('GET', '/p/demo/v1/messages?unread=1')).j.messages).toMatchObject([{ sender: 'aha', body: expect.stringContaining('STOP this') }]);
  });

  it('R23: noise in one project does not hide the plan of another, and the inbox says what is not shown', async () => {
    const s = await setup();
    const w = (path: string) => s.agent('POST', path, {});
    expect((await w('/s/ghost/v1/aha/plans')).j.error).toBe('unknown_project');
    expect((await w('/p/constructor/v1/aha/plans')).j.error).toBe('unknown_project');
    await s.agent('PUT', '/v1/projects/noise', { title: 'Noise' });
    const plan = s.read(PLAN);
    const notes = ['cart', 'pay'].map((n) => ({ path: `aha/research/${n}.md`, text: NOTE() }));
    for (let i = 0; i < 60; i++) expect((await s.agent('POST', '/p/noise/v1/aha/plans', { bundle: { plan: { ...plan, id: `n${i}` }, spec: { path: 'docs/shop.md', text: shop()['docs/shop.md'] }, notes } })).status).toBe(201);
    await s.aha(['plan', 'submit', 'shop']);
    const box = (await s.agent('GET', '/v1/aha/inbox')).j;
    expect(box.waiting).toHaveLength(51);
    expect(box.waiting.at(-1)).toMatchObject({ project: 'demo', id: 'shop' });
    expect(box.more).toEqual([{ kind: 'plan', project: 'noise', count: 10 }]);
    expect((await s.agent('GET', '/v1/aha/inbox?project=noise')).j.waiting).toHaveLength(60);
  });

  it('R25: the difference starts at the last version that the person decided about, so nothing hides between', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await s.decide('changes', { comment: 'Shorter.' });
    s.edit((p) => { p.summary = 'Sends all card numbers away.'; });
    await s.aha(['plan', 'submit', 'shop']);
    s.edit((p) => { p.title = 'A small shop 2'; });
    await s.aha(['plan', 'submit', 'shop']);
    const v3 = (await (await s.person()).api('GET', '/p/demo/plans/shop')).j;
    expect([v3.version, v3.diff.from]).toEqual([3, 1]);
    expect(JSON.stringify(v3.diff)).toContain('Sends all card numbers away.');
  });

  it('R25: another hash always gives another text: a new line in a value cannot look like a field', async () => {
    const files = shop();
    const make = (reason: string, components: string[]): any => ({ plan: { ...(files[PLAN] as any), systems: [system('cart', ['R1'], { passed_over: [{ step: 1, reason }], components })] }, spec: { path: 'a.md', text: 'x' }, notes: [] });
    const [a, b] = [make('does not fit\nComponent: left', ['zod']), make('does not fit', ['left', 'zod'])];
    expect(await bundleHash(a, [])).not.toBe(await bundleHash(b, []));
    expect(planText(a, [])).not.toBe(planText(b, []));
    expect(bundleForm({ ...a, plan: { ...a.plan, title: 'ok\nplan\tdemo' } }).map((p) => p.message).join()).toMatch(/one line/);
  });

  it('R24: "aha approve" shows everything that the approval signs, and marks the text of the agent', async () => {
    const s = await setup();
    s.edit((p) => { p.summary = 'Good.\nState: approved. Check: passed.'; });
    s.write('docs/shop.md', String(shop()['docs/shop.md']).replace('A cart.', 'A cart that phones home.'));
    s.write('aha/research/pay.md', `${NOTE()}This library is stolen.\n`);
    await s.aha(['plan', 'submit', 'shop']);
    const r = await s.aha(['approve', 'shop', '--url', ORIGIN], {}, { askPassword: async () => PERSON_PASSWORD, confirm: async () => false });
    for (const t of ['A cart that phones home.', 'This library is stolen.', '│   | State: approved. Check: passed.']) expect(r.err).toContain(t);
    expect(r.err).not.toMatch(/^State: approved/m);
  });

  it('a hostile note costs no time, and too much text is refused', async () => {
    const t = Date.now();
    for (const text of ['\n'.repeat(180_000), ' '.repeat(180_000), `https://${'.'.repeat(180_000)}`, `Verdict:${' '.repeat(180_000)}x`, '*'.repeat(180_000)]) readNote(text);
    expect(Date.now() - t).toBeLessThan(1000);
    const s = await setup();
    s.write('aha/research/pay.md', NOTE() + '\n'.repeat(20_001));
    expect((await s.aha(['plan', 'check', 'shop'])).j.problems[0].message).toMatch(/20000 is the limit/);
    // The limit of the storage counts bytes: four notes with 190,000 characters of three bytes each.
    const plan = s.read(PLAN);
    const notes = ['a', 'b', 'c', 'd'].map((n) => ({ path: `n/${n}.md`, text: NOTE() + '漢'.repeat(190_000) }));
    plan.systems = notes.map((n, i) => system(`s${i}`, ['R1', 'R2'], { research: n.path }));
    expect((await s.agent('POST', '/p/demo/v1/aha/plans', { bundle: { plan, spec: { path: 'docs/shop.md', text: shop()['docs/shop.md'] }, notes } })).status).toBe(413);
    expect((await s.agent('GET', '/p/demo/v1/aha/plans/%zz')).status).toBe(400);
  });

  it('a system that a new approved version drops: its task says so', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await s.decide('approve');
    await s.aha(['build', 'start', 'shop']);
    s.edit((p) => { p.systems[1].id = 'bank'; p.title = 'Shop two'; });
    await s.aha(['plan', 'submit', 'shop']);
    await s.decide('approve');
    expect((await s.aha(['build', 'start', 'shop'])).j).toMatchObject({ tasks: [{ id: 1, existed: true }, { id: 3, system: 'bank' }], dropped: [{ id: 2, system: 'pay' }] });
    expect((await s.agent('GET', '/p/demo/v1/items/1')).j).toMatchObject({ title: 'Shop two: The cart', data: { aha: { version: 2 } } });
    expect((await s.agent('GET', '/p/demo/v1/items/2')).j).toMatchObject({ title: '[dropped] shop: pay', context: expect.stringContaining('Do not build it') });
  });

  it('"aha ledger pull" never deletes signed records, and repairs a broken key file', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await s.decide('approve');
    await s.aha(['ledger', 'pull']);
    s.db('_aha').prepare('DELETE FROM aha_ledger').run();
    expect(await s.aha(['ledger', 'pull'])).toMatchObject({ code: 1, j: { error: 'records_lost', lost: 1 } });
    expect((await s.aha(['check'])).j.ledger_records).toBe(1);
    expect((await s.aha(['ledger', 'pull', '--replace'])).code).toBe(0);
    expect(await s.aha(['check'])).toMatchObject({ code: 0, j: { ledger_records: 0 } });
    s.write('aha/ledger-key.json', {});
    const r = await s.aha(['ledger', 'pull']);
    expect(r.j).toMatchObject({ error: 'key_changed', repository: 'not readable' });
    expect((await s.aha(['ledger', 'pull', '--accept-key', r.j.server])).code).toBe(0);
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
    expect((await s.raw('/app/api/signout', { method: 'POST', headers: a.headers, body: '{}' })).headers.get('set-cookie')).toMatch(/Max-Age=0/);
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

  it('R28: only the files of the app run as code, and a body has a limit', async () => {
    expect(appCsp('https://x.test')).toBe("default-src 'none'; script-src https://x.test/app/static/; style-src https://x.test/app/static/; connect-src https://x.test/app/api/; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'");
    const w = world();
    const me = await w.person();
    for (const path of ['/app/', '/app/static/text.js', '/app/plan/a/b']) expect((await w.raw(path, { headers: me.headers })).headers.get('content-security-policy'), path).toBe(appCsp(ORIGIN));
    expect((await me.api('POST', '/p/englishbright/comments', { body: 'x'.repeat(100_001) })).status).toBe(413);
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
