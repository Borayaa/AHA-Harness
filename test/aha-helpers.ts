/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// Helpers for the AHA tests: a small repository in a temporary folder, the command `aha` in this process, a signer.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';
import { run } from '../cli/main';
import type { Io } from '../cli/types';
import { hashOf } from '../src/aha/canon';
import { makeKeys, signHead, signRecord, type LedgerRecord, type RecordBody } from '../src/aha/ledger';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

export function project(files: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aha-'));
  dirs.push(dir);
  const write = (path: string, value: unknown) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  };
  const read = (path: string): any => JSON.parse(readFileSync(join(dir, path), 'utf8'));
  write('aha.json', { project: 'demo' });
  for (const [p, v] of Object.entries(files)) write(p, v);
  /** Runs `aha …args --json`; the environment is empty unless given, so no test can reach a real hub. */
  const aha = async (args: string[], io: Partial<Io> = {}) => {
    let out = '';
    let err = '';
    const code = await run([...args, '--json'], {
      cwd: dir, env: {}, out: (s) => (out += s), err: (s) => (err += s), now: () => Date.now(), askPassword: null, confirm: async () => false,
      fetch: async () => { throw new Error('a test must not reach the network'); }, ...io,
    });
    return { code, out, err, j: (out.trim() ? JSON.parse(out.trim().split('\n').at(-1)!) : null) as any };
  };
  return { dir, write, read, aha };
}

export const NOTE = (verdict = 'not usable') => `# Research\n- https://example.com/a\n- https://example.com/b\n- https://example.com/c\n\nVerdict: ${verdict}\n`;
export const SPEC = '# Spec\n\n| ID | Requirement |\n| --- | --- |\n| R1 | A cart. |\n| R2 | A payment. |\n\n## Slices\n\n1. The cart.\n2. The payment.\n';
/** A system with a good form at step 5. */
export const system = (id: string, covers: string[], more: Record<string, unknown> = {}) => ({
  id, title: `The ${id}`, description: `Makes the ${id}.`, covers, step: 5, passed_over: [1, 2, 3, 4].map((step) => ({ step, reason: `Step ${step} has no part for this.` })),
  components: [], alternatives: [], new_components: [{ id: `new-${id}`, purpose: `The ${id} code.` }], research: `aha/research/${id}.md`, ...more,
});
/** The files of a good plan "shop" with two systems. */
export const shop = (): Record<string, unknown> => ({
  'docs/shop.md': SPEC, 'aha/research/cart.md': NOTE(), 'aha/research/pay.md': NOTE(),
  'aha/plans/shop.json': { id: 'shop', title: 'A small shop', summary: 'Makes a shop.', spec: 'docs/shop.md', systems: [system('cart', ['R1']), system('pay', ['R2'])] },
});

/** Evidence that passes R8. */
export const source = (more: Record<string, unknown> = {}) => ({
  repo: 'example/zod', npm: 'zod', version: '4.1.0', integrity: `sha512-${'A'.repeat(86)}==`, licence: 'MIT', stars: 1000, downloads: 12, released_at: '2026-12-01T00:00:00Z',
  archived: false, advisories: { high: 0, other: 1 }, quality: 'It has types, tests and good documentation.', checked_at: '2026-12-24T00:00:00Z', ...more,
});

export const newArgs = (id: string, file: string, ...more: string[]) => ['component', 'new', id, '--name', `The ${id}`, '--purpose', 'Does one thing.', '--interface', 'f(x) → y', '--file', file, ...more];

/** A ledger as the server makes it: signed, one chain. */
export async function signer(projectId = 'demo') {
  const keys = await makeKeys();
  const records: LedgerRecord[] = [];
  const add = async (type: RecordBody['type'], components: { id: string; hash: string }[], person = 'owner') => {
    const last = records.at(-1);
    const body: RecordBody = {
      v: 1, seq: records.length + 1, project: projectId, type, person, at: '2026-12-24T10:00:00.000Z',
      subject: { kind: 'review', id: `r${records.length + 1}`, version: 1, hash: await hashOf(components), components, changed_lines: 1, tests_confirmed: true },
      prev: last ? await hashOf(last) : null,
    };
    const r = await signRecord(body, keys.privateKey, keys.publicKey);
    records.push(r);
    return r;
  };
  const files = async (): Promise<Record<string, unknown>> => !records.length ? {} : Object.fromEntries([['aha/ledger-key.json', keys.publicKey as unknown], ['aha/ledger-head.json', await signHead(records.at(-1)!, keys.privateKey)], ...records.map((r) => [`aha/ledger/${String(r.seq).padStart(6, '0')}.json`, r] as [string, unknown])]);
  return { keys, records, add, files };
}
