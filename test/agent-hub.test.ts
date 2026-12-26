/* eslint-disable @typescript-eslint/no-explicit-any -- the hub answers are loosely typed JSON under test */
// The agent hub (web/agent/): its pipeline (todo → coded → integrated → done, three roles) on a real
// SQLite (node:sqlite, the engine the Durable Object uses), the front door (token, spaces, agent
// header), the API index, the seed builders and the TypeScript check of the Worker.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Hub, SCHEMA, UPGRADES, envFromName, filesOfPatch, mergePatch, normalizePath, scopesOverlap, type Db, type HubResponse } from '../src/hub';
import { ENDPOINTS, API_INDEX, PROJECT_ENDPOINTS, GUIDE } from '../src/spec';
import { DEFAULT_PROJECT, REGISTRY, gate, presentedToken, projectInput, sameSecret, spaceOf } from '../src/gate';
// @ts-expect-error plain ESM without types (web/agent/scripts)
import { chunks, flowItems, linearItems, scrub } from '../scripts/seed-lib.mjs';
// @ts-expect-error plain ESM without types (test/fixtures)
import { flowsFixture } from './fixtures/flows.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

/** node:sqlite behind the hub's Db interface; nested tx = savepoints (as the Durable Object nests). */
function memoryDb(db = new DatabaseSync(':memory:')): Db {
  let depth = 0;
  return {
    all: (sql, ...p) => db.prepare(sql).all(...(p as never[])) as Record<string, unknown>[],
    tx(fn) {
      const sp = `sp${depth++}`;
      db.exec(`SAVEPOINT ${sp}`);
      try {
        const out = fn();
        db.exec(`RELEASE ${sp}`);
        return out;
      } catch (e) {
        db.exec(`ROLLBACK TO ${sp}`);
        db.exec(`RELEASE ${sp}`);
        throw e;
      } finally {
        depth--;
      }
    },
  };
}

const SHA = 'abcdef1234567';
const diff = (...files: string[]) => files.map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1 @@\n-a\n+b\n`).join('');

function setup() {
  let now = Date.parse('2026-11-08T10:00:00Z');
  const hub = new Hub(memoryDb(), () => now);
  const call = async (method: string, path: string, body?: unknown, agent: string | null = 'lead', env: string | null = null): Promise<HubResponse & { j: any }> => {
    const url = new URL(path, 'http://hub');
    const r = await hub.handle({ method, path: url.pathname, query: url.searchParams, body, agent, space: 'main', env });
    return { ...r, j: r.json as any };
  };
  const task = (title: string, extra: Record<string, unknown> = {}) => call('POST', '/v1/items', { title, context: `Context of ${title}.`, ...extra });
  const register = (agent: string, role: string, parent?: string) => call('POST', '/v1/agents/register', { role, ...(parent ? { parent } : {}) }, agent);
  /** A coding agent takes a task and attaches code touching `files` → coded. */
  const coded = async (id: number, agent: string, files: string[]) => {
    expect((await call('POST', `/v1/items/${id}/claim`, {}, agent)).status).toBe(200);
    const r = await call('POST', `/v1/items/${id}/code`, { patch: diff(...files), base: SHA, notes: `did #${id}` }, agent);
    expect(r.status, JSON.stringify(r.j)).toBe(200);
    return r;
  };
  return { hub, call, task, register, coded, tick: (s: number) => (now += s * 1000) };
}

describe('tasks', () => {
  it('a task needs a context, starts todo, and lists / filters / prints compactly', async () => {
    const { call, task } = setup();
    expect((await call('POST', '/v1/items', { title: 'no context' })).j).toMatchObject({ error: 'invalid', field: 'context' });
    expect((await task('A', { priority: 70, labels: ['x', 'y', 'x'], kind: 'bug', data: { n: 1 } })).status).toBe(201);
    await task('B 100%_done', { priority: 20 });
    expect((await call('GET', '/v1/items/1')).j).toMatchObject({ id: 1, kind: 'bug', state: 'todo', context: 'Context of A.', labels: ['x', 'y'], data: { n: 1 }, version: 1, rev: 0, scope: [] });
    expect((await call('GET', '/v1/items?label=-x')).j.items.map((i: any) => i.id)).toEqual([2]);
    expect((await call('GET', '/v1/items?q=100%25_')).j.items.map((i: any) => i.id)).toEqual([2]);
    expect((await call('GET', '/v1/items?q=Context%20of%20A')).j.total).toBe(1);
    expect(Object.keys((await call('GET', '/v1/items?fields=id,title')).j.items[0])).toEqual(['id', 'title']);
    expect((await call('GET', '/v1/items?format=lines')).text!.split('\n')[1]).toBe('#1\ttodo\tp70\t-\tbug\t-\tA');
    expect((await call('GET', '/v1/items?limit=1')).j).toMatchObject({ total: 2, next: '1' });
  });

  it('the stage never moves by PATCH, and nobody is assigned by hand', async () => {
    const { call, task } = setup();
    await task('A');
    expect((await call('PATCH', '/v1/items/1', { state: 'done' })).j.error).toBe('use_transition');
    expect((await call('PATCH', '/v1/items/1', { assignee: 'x' })).j.error).toBe('use_claim');
    expect((await task('B', { state: 'coded' })).j.error).toBe('invalid');
    expect((await call('POST', '/v1/items/1/release', { state: 'done' })).j.error).toBe('use_transition');
  });

  it('PATCH: version check, labels, data merge, context replace / append; bad input is a 4xx', async () => {
    const { call, task, tick } = setup();
    await task('A', { labels: ['a'], data: { keep: 1, drop: 2, deep: { x: 1 } } });
    expect((await call('PATCH', '/v1/items/1', { if_version: 9, title: 'x' })).status).toBe(409);
    tick(5);
    const r = await call('PATCH', '/v1/items/1', { if_version: 1, labels_add: ['b'], labels_remove: ['a'], data: { drop: null, deep: { y: 2 } }, context_append: 'Use the new API.' }, 'helper');
    expect(r.j).toMatchObject({ labels: ['b'], data: { keep: 1, deep: { x: 1, y: 2 } }, version: 2 });
    expect(r.j.context).toBe('Context of A.\n\n---\nAdded by helper at 2026-11-08T10:00:05.000Z:\nUse the new API.');
    expect((await call('PATCH', '/v1/items/1', { context: 'Replaced.' })).j.context).toBe('Replaced.');
    expect((await call('PATCH', '/v1/items/1', { context: '' })).status).toBe(422);
    for (const b of [{}, { title: '', context: 'c' }, { title: 'a', context: 'c', priority: 101 }, { title: 'a', context: 'c', kind: 'Bad Kind' }, { title: 'a', context: 'c', labels: 'x' }, 'text', [1]]) {
      const res = await call('POST', '/v1/items', b);
      expect(res.status, JSON.stringify(b)).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
    expect((await call('POST', '/v1/items', { title: 'a', context: 'c' }, null)).j.error).toBe('agent_required');
  });

  it('ext is unique; a ref may be the ext', async () => {
    const { call, task } = setup();
    await task('L', { ext: 'linear:DEV-1' });
    expect((await task('other', { ext: 'linear:DEV-1' })).j).toMatchObject({ id: 1, existed: true });
    expect((await call('GET', '/v1/items/linear:DEV-1')).j.id).toBe(1);
  });
});

describe('roles', () => {
  it('work needs a registered role; integrators (only) register helpers down to depth 3', async () => {
    const { call, task, register } = setup();
    await task('A');
    expect((await call('POST', '/v1/items/1/claim', {}, 'nobody')).j.error).toBe('role_required');
    expect((await register('c1', 'boss')).status).toBe(422);
    expect((await register('i0', 'integrator')).j).toMatchObject({ role: 'integrator', depth: 0, root: 'i0', takes: 'coded' });
    expect((await register('i1', 'integrator', 'i0')).j).toMatchObject({ depth: 1, root: 'i0' });
    expect((await register('i2', 'integrator', 'i1')).j.depth).toBe(2);
    expect((await register('i3', 'integrator', 'i2')).j.depth).toBe(3);
    expect((await register('i4', 'integrator', 'i3')).j).toMatchObject({ error: 'too_deep', max: 3 });
    await register('c1', 'coding');
    expect((await register('c2', 'coding', 'c1')).j.error).toBe('no_children');
    expect((await register('c3', 'integrator', 'c1')).j.error).toBe('no_children');
    expect((await register('t1', 'test', 'i0')).j.error).toBe('no_children');
    expect((await register('x', 'integrator', 'ghost')).j.error).toBe('no_parent');
    const agents = (await call('GET', '/v1/agents')).j.agents.map((a: any) => `${a.name}:${a.role}:${a.depth}`);
    expect(agents).toEqual(expect.arrayContaining(['i0:integrator:0', 'i3:integrator:3', 'c1:coding:0']));
  });

  it('an agent holding work cannot change its role', async () => {
    const { call, task, register } = setup();
    await task('A');
    await register('c1', 'coding');
    await call('POST', '/v1/items/1/claim', {}, 'c1');
    expect((await register('c1', 'test')).j.error).toBe('busy');
    await call('POST', '/v1/items/1/release', {}, 'c1');
    expect((await register('c1', 'test')).j.role).toBe('test');
  });
});

describe('the pipeline', () => {
  it('todo → coded → integrated → done, each step by its role, with the code and the reports attached', async () => {
    const { call, task, register, coded } = setup();
    await task('Feature', { ext: 'improvement:x' });
    for (const [a, r] of [['c1', 'coding'], ['i1', 'integrator'], ['t1', 'test']]) await register(a!, r!);
    // A role only takes its own stage.
    expect((await call('POST', '/v1/items/1/claim', {}, 'i1')).j).toMatchObject({ error: 'wrong_stage', state: 'todo' });
    const c = await coded(1, 'c1', ['web/dashboard/src/a.ts', 'shared/b.ts']);
    expect(c.j).toMatchObject({ state: 'coded', rev: 1, assignee: null, scope: ['shared/b.ts', 'web/dashboard/src/a.ts'] });
    expect((await call('GET', '/v1/items/1/patch')).text).toBe(diff('web/dashboard/src/a.ts', 'shared/b.ts'));
    expect((await call('POST', '/v1/items/1/integrate', { commit: SHA }, 'i1')).j.error).toBe('not_holder');
    expect((await call('POST', '/v1/items/1/claim', {}, 'i1')).j.claim_role).toBe('integrator');
    expect((await call('POST', '/v1/items/1/pass', { report: 'x' }, 'i1')).j.error).toBe('wrong_role');
    expect((await call('POST', '/v1/items/1/integrate', { commit: 'nothex' }, 'i1')).status).toBe(422);
    expect((await call('POST', '/v1/items/1/integrate', { commit: SHA, branch: 'integrate/x' }, 'i1')).j).toMatchObject({ state: 'integrated', assignee: null });
    await call('POST', '/v1/items/1/claim', {}, 't1');
    const done = await call('POST', '/v1/items/1/pass', { report: 'journeys green', commit: SHA }, 't1');
    expect(done.j).toMatchObject({ state: 'done' });
    expect(done.j.closed_at).not.toBeNull();
    const arts = (await call('GET', '/v1/items/1/artifacts')).j.artifacts.map((a: any) => `${a.kind}:${a.role}`);
    expect(arts).toEqual(['code:coding', 'integration:integrator', 'test:test']);
    const types = (await call('GET', '/v1/events?item=1')).j.events.map((e: any) => e.type);
    expect(types).toEqual(['item.created', 'item.claimed', 'comment.added', 'item.coded', 'item.claimed', 'item.integrated', 'item.claimed', 'item.done']);
    const brief = (await call('GET', '/v1/items/1/brief')).text!;
    expect(brief).toContain('# #1 Feature');
    expect(brief).toContain('## Context\n\nContext of Feature.');
    expect(brief).toMatch(/code rev 1 — patch \d+ bytes: GET \/v1\/items\/1\/patch\?rev=1/);
    expect(brief).toContain(`integrated at ${SHA} (integrate/x)`);
  });

  it('coding agents ignore blockers but hold one task at a time; code needs files', async () => {
    const { call, task, register } = setup();
    await task('Base');
    await task('After', { blocked_by: [1] });
    await register('c1', 'coding');
    await register('c2', 'coding');
    expect((await call('POST', '/v1/items/2/claim', {}, 'c1')).status).toBe(200); // blocked, still codable
    expect((await call('POST', '/v1/items/1/claim', {}, 'c1')).j).toMatchObject({ error: 'one_task', holding: 2 });
    expect((await call('POST', '/v1/claim-next', {}, 'c1')).j.error).toBe('one_task');
    expect((await call('POST', '/v1/claim-next', {}, 'c2')).j.item.id).toBe(1);
    expect((await call('POST', '/v1/items/2/code', { notes: 'nothing attached' }, 'c1')).j.error).toBe('no_code');
    expect((await call('POST', '/v1/items/2/code', { patch: 'not a diff' }, 'c1')).j.error).toBe('no_files');
    expect((await call('POST', '/v1/items/2/code', { branch: 'worker/after', commit: SHA, files: ['./server/x.ts'] }, 'c1')).j).toMatchObject({ state: 'coded', scope: ['server/x.ts'] });
    expect((await call('GET', '/v1/items/2/patch')).j.error).toBe('no_patch');
    expect((await call('POST', '/v1/items/1/code', { patch: diff('a.ts') }, 'c1')).j.error).toBe('claimed'); // c2 holds it
  });

  it('integrators wait for blockers and never overlap another integrator family; helpers share their root', async () => {
    const { call, task, register, coded } = setup();
    await register('c1', 'coding');
    for (const t of ['Base', 'After', 'Same files', 'Other files', 'Folder']) await task(t);
    await call('POST', '/v1/items/2/deps', { blocked_by: [1] });
    await coded(1, 'c1', ['server/a.ts']);
    await coded(2, 'c1', ['server/b.ts']);
    await coded(3, 'c1', ['server/a.ts', 'shared/x.ts']);
    await coded(4, 'c1', ['web/site/y.ts']);
    await call('POST', '/v1/items/5/claim', {}, 'c1');
    await call('POST', '/v1/items/5/code', { branch: 'worker/folder', commit: SHA, files: ['server/'] }, 'c1'); // a whole folder
    await register('i1', 'integrator');
    await register('i2', 'integrator');
    await register('i1h', 'integrator', 'i1');
    expect((await call('POST', '/v1/items/2/claim', {}, 'i1')).j).toMatchObject({ error: 'blocked' });
    expect((await call('POST', '/v1/items/1/claim', {}, 'i1')).status).toBe(200);
    const conflict = await call('POST', '/v1/items/3/claim', {}, 'i2');
    expect(conflict.j).toMatchObject({ error: 'scope_conflict', conflicts: [{ item: 1, holder: 'i1', files: ['server/a.ts'] }] });
    expect((await call('POST', '/v1/items/5/claim', {}, 'i2')).j.error).toBe('scope_conflict'); // the folder holds the file
    expect((await call('POST', '/v1/items/3/claim', {}, 'i1h')).status).toBe(200); // same family: no conflict
    // claim-next skips what it may not take now and gives the free one (the conflicting one is tried first).
    await call('PATCH', '/v1/items/5', { priority: 60 });
    const next = await call('POST', '/v1/claim-next', {}, 'i2');
    expect(next.j.item.id).toBe(4);
    expect(next.j.skipped).toBe(1); // 5 conflicts; 3 is held and 2 blocked, so neither is even listed
    await call('POST', '/v1/items/1/integrate', { commit: SHA }, 'i1');
    expect((await call('POST', '/v1/items/2/claim', {}, 'i1')).status).toBe(200); // its blocker is integrated
    const board = (await call('GET', '/v1/board')).j;
    expect(board.stages).toMatchObject({ coded: 4, integrated: 1, todo: 0 });
    expect(board.working.map((w: any) => `${w.item}:${w.agent}:${w.root}`)).toEqual(expect.arrayContaining(['2:i1:i1', '3:i1h:i1', '4:i2:i2']));
  });

  it('send back: integrator coded → todo, test integrated → coded or todo; cancel and reopen', async () => {
    const { call, task, register, coded } = setup();
    await register('c1', 'coding');
    await register('i1', 'integrator');
    await register('t1', 'test');
    await task('A');
    await coded(1, 'c1', ['a.ts']);
    await call('POST', '/v1/items/1/claim', {}, 'i1');
    expect((await call('POST', '/v1/items/1/reject', { to: 'coded', reason: 'x' }, 'i1')).status).toBe(422);
    expect((await call('POST', '/v1/items/1/reject', { reason: 'Does not compile against development.' }, 'i1')).j).toMatchObject({ state: 'todo', rev: 1 });
    await coded(1, 'c1', ['a.ts', 'b.ts']);
    expect((await call('GET', '/v1/items/1')).j.rev).toBe(2);
    await call('POST', '/v1/items/1/claim', {}, 'i1');
    await call('POST', '/v1/items/1/integrate', { commit: SHA }, 'i1');
    await call('POST', '/v1/items/1/claim', {}, 't1');
    expect((await call('POST', '/v1/items/1/reject', { to: 'coded', reason: 'Journey fails after the merge.' }, 't1')).j.state).toBe('coded');
    const brief = (await call('GET', '/v1/items/1/brief')).text!;
    expect(brief).toContain('Does not compile against development.');
    expect(brief).toContain('Journey fails after the merge.');
    expect((await call('POST', '/v1/items/1/cancel', { reason: 'dropped' }, 'c1')).j.error).toBe('wrong_role');
    expect((await call('POST', '/v1/items/1/cancel', { reason: 'dropped' }, 'i1')).j.state).toBe('cancelled');
    expect((await call('POST', '/v1/items/1/reopen', {}, 'i1')).j.state).toBe('todo');
  });

  it('park: a low-value task leaves every queue, keeps its code, and comes back with unpark', async () => {
    const { call, task, register, coded } = setup();
    await register('c1', 'coding');
    await register('c2', 'coding');
    await register('i1', 'integrator');
    await task('A'); // parked while todo
    await task('B'); // parked while coded
    await task('C'); // parked while a coding agent holds it
    await coded(2, 'c1', ['b.ts']);
    await call('POST', '/v1/items/3/claim', {}, 'c2');
    // only an integrator parks, and a reason is required
    expect((await call('POST', '/v1/items/1/park', { reason: 'low value' }, 'c1')).j.error).toBe('wrong_role');
    expect((await call('POST', '/v1/items/1/park', {}, 'i1')).status).toBe(422);
    for (const id of [1, 2, 3]) {
      expect((await call('POST', `/v1/items/${id}/park`, { reason: 'Small text change; later.' }, 'i1')).j).toMatchObject({ state: 'parked', claimed: false });
    }
    expect((await call('POST', '/v1/items/1/park', { reason: 'again' }, 'i1')).j.error).toBe('wrong_stage');
    // no queue offers a parked task
    const board = (await call('GET', '/v1/board')).j;
    expect(board.stages).toMatchObject({ parked: 3, todo: 0, coded: 0 });
    expect(board.queues).toMatchObject({ coding: 0, integrator: 0 });
    expect((await call('POST', '/v1/claim-next', {}, 'c1')).j.item).toBeNull();
    expect((await call('POST', '/v1/claim-next', {}, 'i1')).j.item).toBeNull();
    // the coding agent that held #3 can still attach its code: it stays parked, the code is kept
    const late = await call('POST', '/v1/items/3/code', { branch: 'worker/c', commit: SHA, files: ['c.ts'] }, 'c2');
    expect(late.j).toMatchObject({ state: 'parked', rev: 1 });
    expect((await call('GET', '/v1/items/3/brief')).text).toContain('Small text change; later.');
    // unpark: with code → coded, without → todo
    expect((await call('POST', '/v1/items/1/unpark', {}, 'i1')).j.state).toBe('todo');
    expect((await call('POST', '/v1/items/2/unpark', { reason: 'Now needed.' }, 'i1')).j.state).toBe('coded');
    expect((await call('POST', '/v1/items/3/unpark', {}, 'i1')).j.state).toBe('coded');
    expect((await call('POST', '/v1/items/3/unpark', {}, 'i1')).j.error).toBe('wrong_stage');
    expect((await call('GET', '/v1/guide')).text).toContain('## Work fast');
    expect((await call('GET', '/v1/guide')).text).toContain('tools/claude-md/context.mjs');
  });

  it('leases end by themselves; force takes an item over', async () => {
    const { call, task, register, tick } = setup();
    await register('c1', 'coding');
    await register('c2', 'coding');
    await task('T');
    await call('POST', '/v1/items/1/claim', { lease_s: 60 }, 'c1');
    expect((await call('POST', '/v1/items/1/claim', {}, 'c2')).j).toMatchObject({ error: 'claimed', holder: 'c1' });
    expect((await call('POST', '/v1/items/1/heartbeat', {}, 'c2')).j.error).toBe('not_holder');
    tick(61);
    expect((await call('GET', '/v1/items?for=coding')).j.total).toBe(1);
    expect((await call('POST', '/v1/items/1/claim', {}, 'c2')).j.assignee).toBe('c2');
    expect((await call('POST', '/v1/items/1/claim', { force: true }, 'c1')).j.assignee).toBe('c1');
  });
});

describe('import', () => {
  it('upserts by ext with any stage and a context, keeps the stage on update, links parents across calls', async () => {
    const { call } = setup();
    const ctx = { context: 'c' };
    const first = await call('POST', '/v1/import', { items: [{ ext: 'linear:DEV-2', title: 'child', ...ctx, parent_ext: 'linear:DEV-1', blocked_by_ext: ['linear:DEV-3'] }] });
    expect(first.j).toMatchObject({ created: 1, unresolved: ['linear:DEV-2 parent linear:DEV-1', 'linear:DEV-2 blocked_by linear:DEV-3'] });
    const second = await call('POST', '/v1/import', {
      items: [
        { ext: 'linear:DEV-1', title: 'parent', state: 'done', ...ctx },
        { ext: 'linear:DEV-3', title: 'blocker', ...ctx },
        { ext: 'linear:DEV-2', title: 'child', ...ctx, parent_ext: 'linear:DEV-1', blocked_by_ext: ['linear:DEV-3'] },
      ],
    });
    expect(second.j).toMatchObject({ created: 2, unchanged: 1, unresolved: [] });
    expect((await call('GET', '/v1/items/linear:DEV-1')).j).toMatchObject({ state: 'done' });
    expect((await call('GET', '/v1/items/linear:DEV-2')).j.blocked_by).toEqual([{ id: 3, state: 'todo', holds: true }]);
    await call('POST', '/v1/import', { items: [{ ext: 'linear:DEV-1', title: 'parent', state: 'todo', context: 'new context' }] });
    expect((await call('GET', '/v1/items/linear:DEV-1')).j).toMatchObject({ state: 'done', context: 'new context' });
    await call('POST', '/v1/import', { items: [{ ext: 'linear:DEV-1', title: 'parent', state: 'todo', context: 'new context' }], update_state: true });
    expect((await call('GET', '/v1/items/linear:DEV-1')).j.state).toBe('todo');
    expect((await call('POST', '/v1/import', { items: [{ ext: 'x:1', title: 't', context: 'c', state: 'wip' }] })).status).toBe(422);
    expect((await call('POST', '/v1/import', { items: [{ ext: 'x:1', title: 't' }] })).j.error).toBe('invalid');
    expect((await call('POST', '/v1/import', { items: Array.from({ length: 1001 }, (_, i) => ({ ext: `x:${i}`, title: 't', context: 'c' })) })).status).toBe(413);
  });
});

describe('events, messages, locks, kv, batch', () => {
  it('events page by seq and filter', async () => {
    const { call, task } = setup();
    await task('A');
    await call('POST', '/v1/items', { title: 'B', context: 'c' }, 'a2');
    expect((await call('GET', '/v1/events?since=0')).j).toMatchObject({ next: 2, head: 2 });
    expect((await call('GET', '/v1/events?not_agent=lead')).j.events.map((e: any) => e.agent)).toEqual(['a2']);
    expect((await call('GET', '/v1/events?type=lock.*')).j.events).toHaveLength(0);
  });

  it('long-poll returns at the first write, or empty after the wait', async () => {
    const { call } = setup();
    const t0 = Date.now();
    const waiting = call('GET', '/v1/messages?wait=5', undefined, 'a2');
    setTimeout(() => void call('POST', '/v1/messages', { to: 'a2', body: 'hi' }), 50);
    expect((await waiting).j.messages.map((m: any) => m.body)).toEqual(['hi']);
    expect(Date.now() - t0).toBeLessThan(3000);
    const t1 = Date.now();
    expect((await call('GET', '/v1/events?since=99&wait=1')).j.events).toEqual([]);
    expect(Date.now() - t1).toBeGreaterThanOrEqual(900);
  });

  it('messages: direct, broadcast, unread, mark read', async () => {
    const { call } = setup();
    await call('POST', '/v1/messages', { to: 'a2', body: 'one' });
    await call('POST', '/v1/messages', { to: '*', body: 'all' });
    await call('POST', '/v1/messages', { to: 'a3', body: 'not yours' });
    expect((await call('GET', '/v1/messages', undefined, 'a2')).j.messages.map((m: any) => m.body)).toEqual(['one', 'all']);
    expect((await call('POST', '/v1/messages/read', { up_to: 10 }, 'a2')).j.marked).toBe(1);
    expect((await call('GET', '/v1/messages?unread=1', undefined, 'a2')).j.messages).toEqual([]);
  });

  it('locks and kv compare-and-set', async () => {
    const { call, tick } = setup();
    expect((await call('POST', '/v1/locks/e2e-stack', { lease_s: 60 })).j.holder).toBe('lead');
    expect((await call('POST', '/v1/locks/e2e-stack', {}, 'a2')).j).toMatchObject({ error: 'locked', holder: 'lead' });
    tick(61);
    expect((await call('POST', '/v1/locks/e2e-stack', {}, 'a2')).j.holder).toBe('a2');
    expect((await call('PUT', '/v1/kv/dev/version', { value: 'v1', if_version: 0 })).j.version).toBe(1);
    expect((await call('PUT', '/v1/kv/dev/version', { value: 'v2', if_version: 0 }, 'a2')).status).toBe(409);
    expect((await call('GET', '/v1/kv/dev/version')).j).toMatchObject({ value: 'v1', version: 1 });
  });

  it('batch is all or nothing; an idempotency key replays the first answer', async () => {
    const { call } = setup();
    const bad = await call('POST', '/v1/batch', { ops: [{ method: 'POST', path: '/v1/items', body: { title: 'kept?', context: 'c' } }, { method: 'PATCH', path: '/v1/items/99', body: { title: 'x' } }] });
    expect(bad.j).toMatchObject({ ok: false, failed: 1 });
    expect((await call('GET', '/v1/stats')).j.items).toBe(0);
    expect((await call('GET', '/v1/events')).j.events).toEqual([]);
    const k1 = await call('POST', '/v1/items?_idem=abc', { title: 'once', context: 'c' });
    expect((await call('POST', '/v1/items?_idem=abc', { title: 'once', context: 'c' })).j.id).toBe(k1.j.id);
    expect((await call('GET', '/v1/stats')).j.items).toBe(1);
  });
});

describe('two environments (local + cloud)', () => {
  /** A task integrated by `integrator` (on its default line, or on `line`). */
  const integrated = async (s: ReturnType<typeof setup>, title: string, coder: string, integrator: string, line?: string) => {
    const id = (await s.task(title)).j.id as number;
    await s.coded(id, coder, [`${title}.ts`]);
    expect((await s.call('POST', `/v1/items/${id}/claim`, {}, integrator)).status).toBe(200);
    const r = await s.call('POST', `/v1/items/${id}/integrate`, { commit: SHA, branch: 'hub-integration', ...(line ? { line } : {}) }, integrator);
    expect(r.status, JSON.stringify(r.j)).toBe(200);
    return { id, r };
  };

  it('env: the register body, else X-Env, else "cloud" for a cloud-… name, else local; shown in agents and the board', async () => {
    const { call, task, register } = setup();
    expect((await call('POST', '/v1/agents/register', { role: 'coding', env: 'lab-2' }, 'a1', 'cloud')).j.env).toBe('lab-2');
    expect((await call('POST', '/v1/agents/register', { role: 'coding' }, 'a2', 'cloud')).j.env).toBe('cloud');
    expect((await register('cloud-c1', 'coding')).j.env).toBe('cloud');
    expect((await register('c2', 'coding')).j.env).toBe('local');
    expect(envFromName('Cloud-X')).toBe('cloud');
    expect((await call('POST', '/v1/agents/register', { role: 'coding', env: 'Bad Env' }, 'a3')).j).toMatchObject({ error: 'invalid', field: 'env' });
    expect((await call('GET', '/v1/stats', undefined, 'a3', 'NO!')).status).toBe(422);
    const agents = (await call('GET', '/v1/agents')).j.agents.map((a: any) => `${a.name}:${a.env}`);
    expect(agents).toEqual(expect.arrayContaining(['a1:lab-2', 'a2:cloud', 'cloud-c1:cloud', 'c2:local']));
    expect((await call('GET', '/v1/agents?env=cloud')).j.agents.map((a: any) => a.name).sort()).toEqual(['a2', 'cloud-c1']);
    await task('A');
    await call('POST', '/v1/items/1/claim', {}, 'cloud-c1');
    const board = (await call('GET', '/v1/board')).j;
    expect(board.working).toEqual([expect.objectContaining({ item: 1, agent: 'cloud-c1', env: 'cloud' })]);
    expect(board.envs).toEqual([{ env: 'cloud', active: 2, holding: 1 }, { env: 'lab-2', active: 1, holding: 0 }, { env: 'local', active: 1, holding: 0 }]);
    // a heartbeat with X-Env changes the env of an agent; without it the env stays
    expect((await call('POST', '/v1/agents/heartbeat', {}, 'c2', 'cloud')).j.env).toBe('cloud');
    expect((await call('POST', '/v1/agents/heartbeat', {}, 'c2')).j.env).toBe('cloud');
  });

  it('every event records the env of its agent; env= and not_env= filter; a long-poll with not_env waits through own writes', async () => {
    const { call, register } = setup();
    await register('l1', 'coding');
    await register('cloud-1', 'coding');
    await call('POST', '/v1/items', { title: 'L', context: 'c' }, 'l1');
    await call('POST', '/v1/items', { title: 'C', context: 'c' }, 'cloud-1');
    const all = (await call('GET', '/v1/events')).j.events.map((e: any) => `${e.type}:${e.env}`);
    expect(all).toEqual(['agent.registered:local', 'agent.registered:cloud', 'item.created:local', 'item.created:cloud']);
    expect((await call('GET', '/v1/events?not_env=local')).j.events.map((e: any) => e.agent)).toEqual(['cloud-1', 'cloud-1']);
    expect((await call('GET', '/v1/events?env=local&type=item.*')).j.events.map((e: any) => e.item)).toEqual([1]);
    expect((await call('GET', '/v1/events?not_env=BAD')).status).toBe(422);
    const head = (await call('GET', '/v1/events')).j.head as number;
    const t0 = Date.now();
    const waiting = call('GET', `/v1/events?since=${head}&wait=5&not_env=local`, undefined, 'l1');
    setTimeout(() => void call('POST', '/v1/items', { title: 'own', context: 'c' }, 'l1'), 30);
    setTimeout(() => void call('POST', '/v1/items', { title: 'other', context: 'c' }, 'cloud-1'), 300);
    const got = (await waiting).j.events;
    expect(got.map((e: any) => `${e.agent}:${e.item}`)).toEqual(['cloud-1:4']);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('presence: per env the active agents by role, what they hold, their locks and their line', async () => {
    const { call, task, register, tick } = setup();
    await register('l1', 'coding');
    await register('li', 'integrator');
    await register('cloud-c', 'coding');
    await register('cloud-t', 'test');
    await task('A');
    await call('POST', '/v1/items/1/claim', { lease_s: 3600 }, 'cloud-c');
    await call('POST', '/v1/locks/gradle', { lease_s: 600, note: 'build' }, 'cloud-t');
    await call('PUT', '/v1/lines/local', { branch: 'hub-integration', head: SHA }, 'li');
    tick(16 * 60); // l1 and li are no longer active; the cloud agents write again
    expect((await call('POST', '/v1/items/1/heartbeat', { lease_s: 3600 }, 'cloud-c')).status).toBe(200);
    await call('POST', '/v1/locks/gradle', { lease_s: 600 }, 'cloud-t');
    const p = (await call('GET', '/v1/presence')).j;
    expect(p.now).toBe('2026-11-08T10:16:00.000Z');
    const cloud = p.envs.find((e: any) => e.env === 'cloud');
    const local = p.envs.find((e: any) => e.env === 'local');
    expect(cloud).toMatchObject({ agents: { coding: 1, integrator: 0, test: 1 }, active: 2, last_seen: '2026-11-08T10:16:00.000Z', line: null });
    expect(cloud.holding).toEqual([expect.objectContaining({ item: 1, title: 'A', role: 'coding', agent: 'cloud-c' })]);
    expect(cloud.locks).toEqual([expect.objectContaining({ name: 'gradle', holder: 'cloud-t' })]);
    expect(local).toMatchObject({ agents: { coding: 0, integrator: 0, test: 0 }, active: 0, last_seen: '2026-11-08T10:00:00.000Z', holding: [], locks: [] });
    expect(local.line).toMatchObject({ name: 'local', branch: 'hub-integration', head: SHA, updated_by: 'li' });
  });

  it('seq: one number per call, never twice, at_least skips ahead, the floor only goes up (integrator)', async () => {
    const { call, register } = setup();
    await register('li', 'integrator');
    await register('cloud-c', 'coding');
    const nums: number[] = [];
    for (const [agent, env] of [['l1', null], ['cloud-c', null], ['l1', 'local']] as const) nums.push((await call('POST', '/v1/seq/migration/next', { note: 'x' }, agent, env)).j.value);
    expect(nums).toEqual([1, 2, 3]);
    const skip = await call('POST', '/v1/seq/migration/next', { at_least: 25, note: 'presence ranges' }, 'cloud-c');
    expect(skip.j).toMatchObject({ name: 'migration', value: 25, by: 'cloud-c', env: 'cloud', at: '2026-11-08T10:00:00.000Z' });
    expect((await call('POST', '/v1/seq/migration/next', { at_least: 4 })).j.value).toBe(26);
    expect((await call('PUT', '/v1/seq/migration', { value: 30 }, 'cloud-c')).j.error).toBe('wrong_role');
    expect((await call('PUT', '/v1/seq/migration', { value: 20 }, 'li')).j).toMatchObject({ error: 'seq_lower', value: 26 });
    expect((await call('PUT', '/v1/seq/migration', { value: 26 }, 'li')).j.unchanged).toBe(true);
    expect((await call('PUT', '/v1/seq/migration', { value: 40 }, 'li')).j.value).toBe(40);
    expect((await call('POST', '/v1/seq/migration/next', {})).j.value).toBe(41);
    expect((await call('PUT', '/v1/seq/manual-id', { value: 80 }, 'li')).j.value).toBe(80);
    expect((await call('POST', '/v1/seq/manual-id/next', {})).j.value).toBe(81);
    for (const bad of ['/v1/seq/Bad_Name/next', '/v1/seq/' + 'x'.repeat(41) + '/next']) expect((await call('POST', bad, {})).status).toBe(422);
    expect((await call('POST', '/v1/seq/migration/next', { at_least: -1 })).status).toBe(422);
    expect((await call('POST', '/v1/seq/migration/next', {}, null)).j.error).toBe('agent_required');
    const seqs = (await call('GET', '/v1/seq')).j.seqs;
    expect(seqs.map((x: any) => `${x.name}:${x.value}`)).toEqual(['manual-id:81', 'migration:41']);
    const mig = seqs.find((x: any) => x.name === 'migration');
    expect(mig.allocations.map((a: any) => a.value)).toEqual([41, 26, 25, 3, 2, 1]);
    expect(mig.allocations[2]).toMatchObject({ by: 'cloud-c', env: 'cloud', note: 'presence ranges' });
    expect(new Set(mig.allocations.map((a: any) => a.value)).size).toBe(mig.allocations.length);
  });

  it('lines: a cloud integration is missing on local until a merge; a later one is missing again; counts, item DTO, brief', async () => {
    const s = setup();
    const { call, register } = s;
    await register('lc', 'coding');
    await register('li', 'integrator');
    await register('cloud-i', 'integrator');
    await register('cloud-t', 'test');
    expect((await call('PUT', '/v1/lines/local', { branch: 'hub-integration', head: 'bad' }, 'li')).status).toBe(422);
    expect((await call('PUT', '/v1/lines/local', { branch: 'hub-integration', head: SHA, remote: 'yes' }, 'li')).status).toBe(422);
    expect((await call('PUT', '/v1/lines/local', { branch: 'hub-integration', head: SHA, remote: true }, 'li')).status).toBe(201);
    expect((await call('PUT', '/v1/lines/cloud', { branch: 'hub-integration-cloud', head: '1234567' }, 'cloud-i')).j).toMatchObject({ env: 'cloud', created: true });
    const a = await integrated(s, 'a', 'lc', 'li');
    const b = await integrated(s, 'b', 'lc', 'cloud-i');
    expect(a.r.j.integration).toMatchObject({ line: 'local', commit: SHA });
    expect(b.r.j.integration.line).toBe('cloud');
    expect((await call('GET', `/v1/items/${b.id}`)).j.integration).toMatchObject({ line: 'cloud', branch: 'hub-integration', agent: 'cloud-i' });
    expect((await call('GET', `/v1/items/${b.id}/brief`)).text).toContain('newest integration: line cloud');
    // done on the other line is still missing
    await call('POST', `/v1/items/${b.id}/claim`, {}, 'cloud-t');
    await call('POST', `/v1/items/${b.id}/pass`, { report: 'ok' }, 'cloud-t');
    const onLocal = (await call('GET', '/v1/lines/local/missing')).j;
    expect(onLocal).toMatchObject({ line: 'local', count: 1, missing: [{ item: b.id, title: 'b', state: 'done', line: 'cloud', commit: SHA }] });
    expect((await call('GET', '/v1/lines/cloud/missing')).j.missing.map((m: any) => m.item)).toEqual([a.id]);
    // merge: only an integrator, only into a known line, never from itself
    expect((await call('POST', '/v1/lines/local/merge', { from: 'cloud', head: SHA }, 'lc')).j.error).toBe('wrong_role');
    expect((await call('POST', '/v1/lines/nowhere/merge', { from: 'cloud', head: SHA }, 'li')).j.error).toBe('no_line');
    expect((await call('POST', '/v1/lines/local/merge', { from: 'local', head: SHA }, 'li')).status).toBe(422);
    const merged = await call('POST', '/v1/lines/local/merge', { from: 'cloud', head: 'fedcba9876543' }, 'li');
    expect(merged.j).toMatchObject({ line: 'local', from: 'cloud', missing: 0 });
    expect((await call('GET', '/v1/lines/local/missing')).j).toMatchObject({ count: 0, missing: [] });
    // a later cloud integration is missing again; an explicit line wins over the env
    const c = await integrated(s, 'c', 'lc', 'cloud-i');
    const d = await integrated(s, 'd', 'lc', 'li', 'cloud');
    expect((await call('GET', '/v1/lines/local/missing')).j.missing.map((m: any) => m.item)).toEqual([c.id, d.id]);
    // a rejected and re-integrated task counts by its newest integration
    await call('POST', `/v1/items/${c.id}/claim`, {}, 'cloud-t');
    await call('POST', `/v1/items/${c.id}/reject`, { to: 'coded', reason: 'merge broke it' }, 'cloud-t');
    expect((await call('GET', '/v1/lines/local/missing')).j.missing.map((m: any) => m.item)).toEqual([d.id]);
    await call('POST', `/v1/items/${c.id}/claim`, {}, 'li');
    await call('POST', `/v1/items/${c.id}/integrate`, { commit: SHA }, 'li');
    expect((await call('GET', '/v1/lines/local/missing')).j.missing.map((m: any) => m.item)).toEqual([d.id]);
    const lines = (await call('GET', '/v1/lines')).j.lines;
    expect(lines.map((l: any) => l.name)).toEqual(['cloud', 'local']);
    expect(lines.find((l: any) => l.name === 'local')).toMatchObject({ branch: 'hub-integration', head: 'fedcba9876543', remote: true, env: 'local', tasks: { integrated: 2, done: 0 }, merged: [{ from: 'cloud', head: 'fedcba9876543', by: 'li' }] });
    expect(lines.find((l: any) => l.name === 'cloud')).toMatchObject({ env: 'cloud', tasks: { integrated: 1, done: 1 }, merged: [] });
  });

  it('broadcast: to env:<env> gives every registered agent of that env its own copy (not the sender)', async () => {
    const { call, register } = setup();
    await register('cloud-a', 'coding');
    await register('cloud-b', 'integrator');
    await register('l1', 'integrator');
    const sent = await call('POST', '/v1/messages', { to: 'env:cloud', body: 'New migration 025 on hub-integration.' }, 'l1');
    expect(sent.status).toBe(201);
    expect(sent.j.recipients).toEqual(['cloud-a', 'cloud-b']);
    const mine = (await call('GET', '/v1/messages?unread=1', undefined, 'cloud-a')).j.messages;
    expect(mine).toEqual([expect.objectContaining({ sender: 'l1', recipient: 'cloud-a', via: 'env:cloud', body: 'New migration 025 on hub-integration.' })]);
    expect((await call('POST', '/v1/messages/read', { ids: [mine[0].id] }, 'cloud-a')).j.marked).toBe(1);
    expect((await call('GET', '/v1/messages?unread=1', undefined, 'cloud-b')).j.messages).toHaveLength(1);
    expect((await call('GET', '/v1/messages', undefined, 'l1')).j.messages).toEqual([]);
    expect((await call('POST', '/v1/messages', { to: 'env:cloud', body: 'x' }, 'cloud-a')).j.recipients).toEqual(['cloud-b']);
    expect((await call('POST', '/v1/messages', { to: 'env:mars', body: 'x' }, 'l1')).j.error).toBe('no_recipients');
    expect((await call('POST', '/v1/messages', { to: 'env:BAD', body: 'x' }, 'l1')).status).toBe(422);
  });

  it('an existing database (no env columns) is upgraded in place; its rows stay and old rows read the env of the name', async () => {
    const raw = new DatabaseSync(':memory:');
    for (const stmt of SCHEMA.split(';').map((x) => x.trim()).filter(Boolean)) raw.exec(stmt);
    const t = Date.parse('2026-11-08T09:00:00Z');
    raw.prepare("INSERT INTO agents (name, status, seen_at, first_seen, role, root, depth) VALUES ('cloud-old', 'registered', ?, ?, 'integrator', 'cloud-old', 0)").run(t, t);
    raw.prepare("INSERT INTO agents (name, status, seen_at, first_seen, role, root, depth) VALUES ('old-local', 'registered', ?, ?, 'integrator', 'old-local', 0)").run(t, t);
    raw.prepare("INSERT INTO items (title, context, state, created_at, updated_at) VALUES ('old', 'c', 'done', ?, ?)").run(t, t);
    raw.prepare(`INSERT INTO artifacts (item, rev, kind, agent, role, data, at) VALUES (1, 1, 'integration', 'cloud-old', 'integrator', '{"commit":"${SHA}"}', ?)`).run(t);
    raw.prepare("INSERT INTO events (at, agent, type, item) VALUES (?, 'cloud-old', 'item.integrated', 1)").run(t);
    raw.prepare("INSERT INTO events (at, agent, type, item) VALUES (?, 'old-local', 'item.done', 1)").run(t);
    raw.prepare("INSERT INTO messages (at, sender, recipient, body) VALUES (?, 'old-local', 'cloud-old', 'kept')").run(t);
    const cols = (table: string) => (raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    expect(cols('agents')).not.toContain('env');
    const now = Date.parse('2026-11-08T10:00:00Z');
    new Hub(memoryDb(raw), () => now);
    const hub = new Hub(memoryDb(raw), () => now); // a second start changes nothing
    for (const [table, column] of UPGRADES) expect(cols(table)).toContain(column);
    const get = async (path: string, agent: string | null = null) => {
      const url = new URL(path, 'http://hub');
      return (await hub.handle({ method: 'GET', path: url.pathname, query: url.searchParams, body: undefined, agent, space: 'main' })).json as any;
    };
    expect((await get('/v1/agents?alive_s=86400')).agents.map((a: any) => `${a.name}:${a.env}`).sort()).toEqual(['cloud-old:cloud', 'old-local:local']);
    expect((await get('/v1/events?not_env=local')).events.map((e: any) => `${e.type}:${e.env}`)).toEqual(['item.integrated:cloud']);
    expect((await get('/v1/messages', 'cloud-old')).messages.map((m: any) => m.body)).toEqual(['kept']);
    expect((await get('/v1/lines/local/missing')).missing).toEqual([expect.objectContaining({ item: 1, line: 'cloud', commit: SHA, state: 'done' })]);
    expect((await get('/v1/items/1')).integration).toMatchObject({ line: 'cloud', agent: 'cloud-old' });
    expect((await get('/v1/lines')).lines).toEqual([expect.objectContaining({ name: 'cloud', registered: false, tasks: { integrated: 0, done: 1 } })]);
  });

  it('the guide names the source of the hub, the old copy and the deploy rule', async () => {
    const { call } = setup();
    const guide = (await call('GET', '/v1/guide')).text!;
    const start = guide.indexOf('## The hub itself\n');
    const end = guide.indexOf('## Everybody\n');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const section = guide.slice(start, end);
    for (const s of ['https://github.com/Borayaa/AHA-Harness', '`web/agent/` in the EnglishBright repository is the old copy', '`--skip-agent`', 'Deploy the hub only when the owner says so.']) expect(section).toContain(s);
    expect(section.match(/^## /gm)).toHaveLength(1); // the section is directly before "Everybody"
  });

  it('the guide tells both environments the rules', async () => {
    const { call } = setup();
    const guide = (await call('GET', '/v1/guide')).text!;
    for (const s of ['## Two environments work here (local + cloud)', 'POST /v1/seq/<name>/next', '`migration`', '`room-version`', '`manual-id`', '`question-id`', '/missing', 'not_env=<your env>', 'env:<other env>', '## Work fast', 'parked']) expect(guide).toContain(s);
    expect(API_INDEX.environments).toMatch(/not_env/);
  });
});

describe('scope helpers', () => {
  it('files of a patch: git headers, plain diffs, renames, never /dev/null', () => {
    const patch = [
      'diff --git a/old/name.ts b/new/name.ts',
      'similarity index 90%',
      'rename from old/name.ts',
      'rename to new/name.ts',
      'diff --git a/added.md b/added.md',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/added.md',
      '--- a/./x/../y.ts\t2026-11-08',
      '+++ b/y.ts\t2026-11-08',
    ].join('\n');
    expect(filesOfPatch(patch)).toEqual(['added.md', 'new/name.ts', 'old/name.ts', 'y.ts']);
    expect(normalizePath('/a//b/./c/../d/')).toBe('a/b/d/');
  });

  it('overlap: same file, a folder holding a file, an empty scope = everything', () => {
    expect(scopesOverlap(['a/b.ts', 'c.ts'], ['a/b.ts'])).toEqual(['a/b.ts']);
    expect(scopesOverlap(['a/'], ['a/x/y.ts'])).toEqual(['a/']);
    expect(scopesOverlap(['a/x.ts'], ['a/'])).toEqual(['a/x.ts']);
    expect(scopesOverlap(['ab.ts'], ['a/'])).toEqual([]);
    expect(scopesOverlap([], ['x'])).toEqual(['*']);
    expect(mergePatch({ a: 1, b: { c: 1, d: 2 } }, { a: null, b: { d: null, e: 3 } })).toEqual({ b: { c: 1, e: 3 } });
  });
});

describe('the API index', () => {
  it('every listed endpoint is routed; the index explains the pipeline and the roles', async () => {
    const { call } = setup();
    for (const [method, path] of ENDPOINTS) {
      const p = path.replace('{ref}', '1').replace('{blocker}', '2').replace('{name}', 'n').replace('{key}', 'k').replace('{id}', '1');
      const r = await call(method, p, {});
      expect(r.j?.error === 'not_found', `${method} ${path}`).toBe(false);
    }
    const index = (await call('GET', '/')).j;
    expect(index.endpoints).toHaveLength(ENDPOINTS.length);
    expect(index.pipeline).toMatch(/todo → coded → integrated → done/);
    expect(Object.keys(index.roles)).toEqual(['coding', 'integrator', 'test']);
    expect(API_INDEX.auth).toMatch(/Bearer/);
    expect((await call('GET', '/v1/guide')).text).toMatch(/Coding agent — todo → coded/);
  });
});

describe('the front door (gate.ts)', () => {
  const token = 'tok-' + 'x'.repeat(20);
  const seen: Request[] = [];
  const env = {
    AGENT_HUB_TOKEN: token,
    HUB: { idFromName: (n: string) => n, get: (id: never) => ({ fetch: async (r: Request) => (seen.push(r), Response.json({ space: id, agent: r.headers.get('x-hub-agent'), path: new URL(r.url).pathname })) }) },
  };
  const go = (path: string, headers: Record<string, string> = {}, e: any = env, method = 'GET') => gate(new Request(`https://agent.blacksnake.my.id${path}`, { headers, method }), e);
  const post = (path: string, headers: Record<string, string> = {}, e: any = env) => go(path, headers, e, 'POST');

  it('wrong tokens are limited per client: 5 free, then 429 + Retry-After also for the right token; a request without a token never counts', async () => {
    const store = new Map<string, string>();
    const kv = { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => void store.set(k, v), delete: async (k: string) => void store.delete(k) };
    const lenv = { ...env, LOGIN_LIMIT: kv };
    const from = (ip: string, authorization?: string) => post('/v1/items', { 'cf-connecting-ip': ip, ...(authorization ? { authorization } : {}) }, lenv);
    for (let i = 0; i < 20; i++) expect((await from('203.0.113.9')).status).toBe(401); // no token: never counted
    expect(store.size).toBe(0);
    for (let i = 0; i < 5; i++) expect((await from('203.0.113.9', 'Bearer nope')).status).toBe(401);
    const locked = await from('203.0.113.9', 'Bearer nope');
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await from('203.0.113.9', `Bearer ${token}`)).status).toBe(429); // locked: the token is not even checked
    expect((await from('203.0.113.10', `Bearer ${token}`)).status).not.toBe(429); // another client is not affected
    expect([...store.keys()].join(' ')).not.toContain('203.0.113'); // the address is stored only as a hash
    expect([...store.values()].join(' ')).not.toContain('nope'); // the token is never stored
    seen.length = 0; // the one passed request above reached the fake hub; the next test counts from zero
  });

  it('a write gets 401 without or with a wrong token, and when the hub has no token at all; a wrong token gets 401 on a read too', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await go('/v1/items/1', {}, env, method);
      expect(res.status, method).toBe(401);
      expect(res.headers.get('www-authenticate')).toMatch(/Bearer/);
    }
    expect((await post('/v1/items', { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await go('/', { authorization: 'Bearer nope' })).status).toBe(401); // a wrong token on a read: 401
    expect((await go('/', { authorization: 'Basic !!!' })).status).toBe(401);
    expect((await post('/v1/items', { authorization: `Bearer ${token}` }, { ...env, AGENT_HUB_TOKEN: '' })).status).toBe(401);
    expect((await post('/v1/items', { authorization: `Bearer ${token}` }, { ...env, AGENT_HUB_TOKEN: undefined })).status).toBe(401);
    expect(seen).toHaveLength(0);
    expect((await go('/robots.txt')).status).toBe(200);
  });

  it('locked (owner order 2026-12-18): every request needs the password, reads too; the 401 tells an agent what to do', async () => {
    seen.length = 0;
    for (const [path, method] of [['/', 'GET'], ['/v1/guide', 'GET'], ['/v1/guide', 'HEAD'], ['/p/englishbright/v1/items?limit=3', 'GET'], ['/v1/projects', 'GET'], ['/p/aha-harness/v1/kv?prefix=source:&values=1', 'GET']] as const) {
      const res = await go(path, { 'x-agent': 'stranger' }, env, method);
      expect(res.status, path).toBe(401);
      expect(res.headers.get('www-authenticate'), path).toMatch(/Basic realm="agent-hub"/); // a browser gets the login prompt
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      if (method === 'GET') expect(((await res.json()) as { message: string }).message).toMatch(/Bearer <password>.*GET \/v1\/guide/);
    }
    expect((await go('/', {}, { ...env, AGENT_HUB_TOKEN: undefined })).status).toBe(401); // no token configured: nothing works
    expect(seen).toHaveLength(0); // nothing reached a space
    const withToken = await go('/v1/items?wait=5', { authorization: `Bearer ${token}`, 'x-agent': 'a1' });
    expect(await withToken.json()).toEqual({ space: 'main', agent: 'a1', path: '/v1/items' });
    expect(new URL(seen.at(-1)!.url).search).toBe('?wait=5'); // an agent with the password keeps its long-poll
    const basic = await go('/v1/guide', { authorization: `Basic ${btoa(`anyone:${token}`)}` });
    expect(basic.status).toBe(200); // a person in a browser: any user name + the password
    seen.length = 0;
    // the index and the guide say the same
    expect(API_INDEX.auth).toMatch(/Every request, reads too/);
    expect(GUIDE).toContain('The hub is locked: send `Authorization: Bearer <password>` on every request, reads too.');
    expect(GUIDE).not.toMatch(/Reads are public/);
  });

  it('Bearer or Basic reach the space; the agent and space headers come from the gate only', async () => {
    const ok = await go('/s/lane-1/v1/items', { authorization: `Basic ${btoa(`any:${token}`)}`, 'x-agent': 'me', 'x-hub-agent': 'forged', 'x-hub-space': 'forged' });
    expect(await ok.json()).toEqual({ space: 'lane-1', agent: 'me', path: '/v1/items' });
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(await (await go('/v1/stats', { authorization: `Bearer ${token}` })).json()).toEqual({ space: 'main', agent: null, path: '/v1/stats' });
    expect((await go('/s/BAD!/v1', { authorization: `Bearer ${token}` })).status).toBe(400);
    expect((await go('/v1', { authorization: `Bearer ${token}`, 'x-agent': 'has space' })).status).toBe(400);
  });

  it('X-Env goes to the space as x-hub-env like X-Agent; a forged x-hub-env never does; a bad one is 400', async () => {
    await go('/v1/presence', { authorization: `Bearer ${token}`, 'x-agent': 'cloud-1', 'x-env': 'cloud' });
    expect(seen[seen.length - 1]!.headers.get('x-hub-env')).toBe('cloud');
    await go('/v1/presence', { authorization: `Bearer ${token}`, 'x-hub-env': 'forged' });
    expect(seen[seen.length - 1]!.headers.get('x-hub-env')).toBeNull();
    const bad = await go('/v1/presence', { authorization: `Bearer ${token}`, 'x-env': 'Not Valid' });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe('bad_env');
  });

  describe('projects', () => {
    // A fake namespace with a real kv for the registry space and a stats answer per space.
    const kv = new Map<string, unknown>();
    const reached: string[] = [];
    const penv = {
      AGENT_HUB_TOKEN: token,
      HUB: { idFromName: (n: string) => n, get: (id: never) => ({ fetch: async (r: Request) => {
        const space = String(id); const u = new URL(r.url);
        reached.push(`${space} ${r.method} ${u.pathname}`);
        if (space === REGISTRY && r.method === 'GET') return Response.json({ keys: [...kv].map(([key, value]) => ({ key, value })) });
        if (space === REGISTRY && r.method === 'PUT') { kv.set(decodeURIComponent(u.pathname.slice('/v1/kv/'.length)), ((await r.json()) as { value: unknown }).value); return Response.json({ ok: true }); }
        if (u.pathname === '/v1/stats') return Response.json({ by_state: space === 'main' ? { todo: 3, done: 9 } : {}, open: space === 'main' ? 3 : 0, agents_alive: 0 });
        return Response.json({ space, project: r.headers.get('x-hub-project'), path: u.pathname });
      } }) },
    };
    const auth = { authorization: `Bearer ${token}` };
    const pgo = (path: string, init: RequestInit = {}) => gate(new Request(`https://agent.blacksnake.my.id${path}`, { ...init, headers: { ...auth, ...(init.headers as Record<string, string> | undefined) } }), penv as never);

    it('every existing task is in the project englishbright (the space main), with or without the prefix', async () => {
      expect(spaceOf(DEFAULT_PROJECT)).toBe('main');
      for (const path of ['/v1/board', '/p/englishbright/v1/board']) {
        const r = await pgo(path);
        expect(await r.json()).toEqual({ space: 'main', project: 'englishbright', path: '/v1/board' });
        expect(r.headers.get('x-hub-project')).toBe('englishbright');
      }
      expect(await (await pgo('/v1/board', { headers: { 'x-project': 'englishbright' } })).json()).toMatchObject({ space: 'main' });
      const list = (await (await pgo('/v1/projects')).json()) as { projects: { id: string; tasks: unknown; path: string }[]; default: string };
      expect(list.default).toBe('englishbright');
      expect(list.projects).toEqual([expect.objectContaining({ id: 'englishbright', title: 'EnglishBright', path: '/p/englishbright', tasks: { todo: 3, done: 9 }, open: 3 })]);
    });

    it('a new project must be made first; then it has its own space, by path or by header', async () => {
      expect((await pgo('/p/salon/v1/board')).status).toBe(404);
      expect(((await (await pgo('/v1/board', { headers: { 'x-project': 'salon' } })).json()) as { error: string }).error).toBe('unknown_project');
      expect((await pgo('/v1/projects/salon', { method: 'PUT', body: JSON.stringify({ title: 'Salon' }) })).status).toBe(400); // no X-Agent
      const put = (body: unknown, id = 'salon') => pgo(`/v1/projects/${id}`, { method: 'PUT', headers: { 'x-agent': 'me' }, body: JSON.stringify(body) });
      expect((await put({})).status).toBe(422);
      expect((await put({ title: 'Salon', repo: 'ftp://x' })).status).toBe(422);
      expect((await put({ title: 'x' }, 'BAD!')).status).toBe(400);
      expect((await put({ title: 'x' }, 'main')).status).toBe(409);
      const made = await put({ title: 'Demo Salon', repo: 'https://github.com/x/salon', description: 'A second project' });
      expect(made.status).toBe(201);
      expect((await put({ title: 'Demo Salon 2' })).status).toBe(200);
      expect(await (await pgo('/p/salon/v1/items')).json()).toEqual({ space: 'salon', project: 'salon', path: '/v1/items' });
      expect(await (await pgo('/v1/items', { headers: { 'x-project': 'salon' } })).json()).toMatchObject({ space: 'salon' });
      expect(((await (await pgo('/v1/projects')).json()) as { projects: { id: string }[] }).projects.map((x) => x.id)).toEqual(['englishbright', 'salon']);
      expect(await (await pgo('/v1/projects/salon')).json()).toMatchObject({ id: 'salon', title: 'Demo Salon 2', path: '/p/salon' });
      expect((await pgo('/v1/projects/nope')).status).toBe(404);
      // the registry space is not reachable as a project or a space
      expect((await pgo(`/p/${REGISTRY}/v1/kv`)).status).toBe(400);
      expect((await pgo(`/s/${REGISTRY}/v1/kv`)).status).toBe(400);
      expect((await pgo('/v1/projects/salon', { method: 'DELETE' })).status).toBe(405);
    });

    it('projectInput keeps only the known fields', () => {
      expect(projectInput({ title: '  A  ', extra: 1, archived: true })).toEqual({ title: 'A', archived: true });
      expect(typeof projectInput(null)).toBe('string');
      expect(PROJECT_ENDPOINTS.map((e) => e[1])).toEqual(['/v1/projects', '/v1/projects/{id}', '/v1/projects/{id}']);
      expect(API_INDEX.projects).toMatch(/\/p\/<project>/);
    });
  });

  it('token helpers', async () => {
    expect(presentedToken('Bearer  abc ')).toBe('abc');
    expect(presentedToken(`Basic ${btoa('u:p:q')}`)).toBe('p:q');
    expect(presentedToken('Basic !!!')).toBeNull();
    expect(await sameSecret('a', 'a')).toBe(true);
    expect(await sameSecret('a', 'b')).toBe(false);
  });
});

describe('seed builders', () => {
  it('scrub masks phones, e-mails, JWTs, long hex and API tokens', () => {
    const [s, n] = scrub('call +6281200000001 or 0812-3456-7890, mail a.b@x.co, eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij, id 0123456789abcdef0123456789abcdef, key phc_abcdefghijklmnopqrstu; keep DEV-123 and 2026-11-08');
    expect(s).toBe('call <phone> or <phone>, mail <email>, <jwt>, id <hex>, key <token>; keep DEV-123 and 2026-11-08');
    expect(n).toBe(6);
  });

  it('a generated Flow improvement tab (test/fixtures/flows.mjs) gives every improvement and bug once, todo, with a context', () => {
    const { flows, ranks: rankedList } = flowsFixture(); // invented data: the real tab is in the private EnglishBright repository
    const { items } = flowItems(flows, rankedList);
    const imp = items.filter((i: any) => i.kind === 'improvement');
    expect(imp.length).toBeGreaterThanOrEqual(300);
    expect(items.filter((i: any) => i.kind === 'bug').length).toBeGreaterThanOrEqual(80);
    expect(new Set(items.map((i: any) => i.ext)).size).toBe(items.length);
    for (const i of items) {
      expect(i.state).toBe('todo');
      expect(i.context).toContain('https://docs.blacksnake.my.id/user-flows/features/');
      expect(i.context).toMatch(/Done when/);
      expect(scrub(i.context)[1]).toBe(0);
    }
    const ranks = imp.map((i: any) => i.data.rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    const band = { high: 3, medium: 2, low: 1 } as Record<string, number>;
    for (const a of imp) for (const b of imp) if ((band[a.data.impact] ?? 0) > (band[b.data.impact] ?? 0)) expect(a.priority).toBeGreaterThan(b.priority);
  });

  it('a Linear export maps to stages, keeps the full description as context and the links', () => {
    const { items } = linearItems({
      issues: [
        { identifier: 'DEV-1', title: 'Root', description: 'Full text', stateType: 'completed', state: 'Done', priority: 2, labels: ['infra'], project: 'Platform', url: 'https://linear.app/x/issue/DEV-1', related: ['DEV-2'] },
        { identifier: 'DEV-2', title: 'Child', description: '', stateType: 'started', state: 'In Progress', priority: 0, labels: [], parent: 'DEV-1', blockedBy: ['DEV-3'], url: 'https://linear.app/x/issue/DEV-2' },
        { identifier: 'DEV-3', title: 'Dup', description: 'x', stateType: 'duplicate', state: 'Duplicate', priority: 4, labels: [], url: 'https://linear.app/x/issue/DEV-3' },
      ],
    });
    expect(items[0]).toMatchObject({ ext: 'linear:DEV-1', kind: 'linear', title: 'DEV-1 Root', state: 'done', priority: 75, labels: ['linear', 'infra', 'project:Platform'], data: { related: ['linear:DEV-2'] } });
    expect(items[0].context).toMatch(/^Linear issue DEV-1: Root\nLink: https:\/\/linear\.app\/x\/issue\/DEV-1 · state in Linear: Done · project: Platform · labels: infra\nRelated issues: DEV-2\n\nFull text$/);
    expect(items[1]).toMatchObject({ state: 'todo', priority: 45, parent_ext: 'linear:DEV-1', blocked_by_ext: ['linear:DEV-3'] });
    expect(items[1].context).toMatch(/no description/);
    expect(items[2].state).toBe('cancelled');
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe('the Worker source', () => {
  it('typechecks (tsc -p web/agent)', () => {
    const r = spawnSync(join(root, 'node_modules/.bin/tsc'), ['-p', root], { encoding: 'utf8' });
    expect(r.stdout + r.stderr).toBe('');
    expect(r.status).toBe(0);
  }, 60_000);

  it('the wrangler config has no production env and binds the SQLite Durable Object', () => {
    const cfg = JSON.parse(readFileSync(join(root, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
    expect(Object.keys(cfg.env)).toEqual(['dev']);
    expect(cfg.migrations).toEqual([{ tag: 'v1', new_sqlite_classes: ['AgentHub'] }]);
    expect(cfg.env.dev.durable_objects.bindings[0]).toEqual({ name: 'HUB', class_name: 'AgentHub' });
    expect(cfg.env.dev.routes).toEqual([{ pattern: 'agent.blacksnake.my.id', custom_domain: true }]);
  });
});
