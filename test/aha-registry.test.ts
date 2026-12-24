/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// Slice 2: the registry record, the score bands, the ledger evidence and the command `aha check`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { canonical, contentHash, safePath, sha256 } from '../src/aha/canon';
import { BANDS, checkComponent, CLASSES, scoreOf, withClass } from '../src/aha/component';
import { evidenceFor, makeKeys, signHead, signRecord, verifyLedger } from '../src/aha/ledger';
import { newArgs, project, signer } from './aha-helpers';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const REC = 'components/cart/component.json';
const codes = (r: { j: any }) => r.j.problems.map((p: any) => p.code);

/** A repository with one component `cart` (src/cart.ts); `lift` puts it in a class with a signed record. */
async function cart() {
  const p = project({ 'src/cart.ts': 'export const cart = 1;\n' });
  expect((await p.aha(newArgs('cart', 'src/cart.ts', '--domain', 'shop'))).code).toBe(0);
  const s = await signer();
  const lift = async (cls: 'human_reviewed' | 'human_written', type: 'review' | 'authorship' | null) => {
    const rec = p.read(REC);
    if (type) await s.add(type, [{ id: 'cart', hash: rec.hash }]);
    for (const [f, v] of Object.entries(await s.files())) p.write(f, v);
    p.write(REC, withClass(rec, cls, 'owner'));
  };
  return { ...p, s, lift };
}

describe('the registry record', () => {
  it('R1: a new component has all fields, starts as ai_generated, and "aha check" exits 0', async () => {
    const p = await cart();
    expect(p.read(REC)).toEqual({
      id: 'cart', name: 'The cart', purpose: 'Does one thing.', interface: 'f(x) → y', class: 'ai_generated', score: 0, owner: null, domains: ['shop'], files: ['src/cart.ts'],
      hash: await contentHash({ name: 'The cart', purpose: 'Does one thing.', interface: 'f(x) → y', domains: ['shop'] }, [{ path: 'src/cart.ts', content: 'export const cart = 1;\n' }]), grade: { status: 'ungraded' },
    });
    expect(await p.aha(['check'])).toMatchObject({ code: 0, j: { ok: true, components: 1 } });
  });

  it('R1: each absent field makes "aha check" exit 1', async () => {
    const p = await cart();
    const good = p.read(REC);
    for (const f of Object.keys(good)) {
      const { [f]: _, ...rest } = good;
      p.write(REC, rest);
      const r = await p.aha(['check']);
      expect(r.code, f).toBe(1);
      expect(codes(r), f).toContain('missing_field');
    }
  });

  it('R2: each class has its band; a score outside the band fails, both ends pass', async () => {
    const base = (await cart()).read(REC);
    expect(BANDS).toEqual({ human_written: [500, 1000], human_reviewed: [300, 499], open_source: [100, 299], ai_generated: [0, 99] });
    const has = (cls: 'open_source', score: number) => {
      const [lo, hi] = BANDS[cls];
      const quality = Math.min(1, Math.max(0, (score - lo) / (hi - lo)));
      return checkComponent({ ...base, class: cls, score, grade: { status: 'graded', quality, model: 'm', rubric: '1', hash: base.hash } }, []).some((x) => x.code === 'score_band');
    };
    for (const c of CLASSES) {
      const [lo, hi] = BANDS[c];
      expect([has(c as 'open_source', lo - 1), has(c as 'open_source', lo), has(c as 'open_source', hi), has(c as 'open_source', hi + 1)], c).toEqual([true, false, false, true]);
      expect([scoreOf(c, 0), scoreOf(c, 1)]).toEqual([lo, hi]);
    }
    expect(has('open_source', 450)).toBe(true);
    expect(has('human_reviewed' as 'open_source', 500)).toBe(true);
    expect(has('ai_generated' as 'open_source', 1.5)).toBe(true);
  });

  it('R2: a score that does not agree with the quality of the grade fails', async () => {
    const base = (await cart()).read(REC);
    const grade = { status: 'graded', quality: 0.5, model: 'm', rubric: '1', hash: base.hash };
    expect(checkComponent({ ...base, score: scoreOf('ai_generated', 0.5), grade }, [])).toEqual([]);
    expect(checkComponent({ ...base, score: 99, grade }, []).map((x) => x.code)).toEqual(['score_band']);
    // Without a grade the score is the lowest of the class: nobody invents one.
    expect(checkComponent({ ...base, score: 99 }, []).map((x) => x.code)).toEqual(['score_band']);
    expect(checkComponent({ ...base, grade: { status: 'graded', quality: 0 } }, []).map((x) => x.code)).toEqual(['bad_field']);
  });

  it('R5 R7: a reviewed component passes; one changed byte makes the review void and "aha check" exits 1', async () => {
    const p = await cart();
    await p.lift('human_reviewed', 'review');
    expect(await p.aha(['check'])).toMatchObject({ code: 0, j: { ledger_records: 1 } });
    p.write('src/cart.ts', 'export const cart = 2;\n');
    const r = await p.aha(['check']);
    expect(r.code).toBe(1);
    expect(codes(r)).toEqual(['review_void']);
    // An agent cannot repair it with a new hash.
    await p.aha(['component', 'hash', 'cart', '--write']);
    expect(codes(await p.aha(['check']))).toEqual(['review_void']);
    p.write('src/cart.ts', 'export const cart = 1;\n');
    await p.aha(['component', 'hash', 'cart', '--write']);
    expect((await p.aha(['check'])).code).toBe(0);
  });

  it('R6: an agent that writes the class human_reviewed in git fails without a signed record', async () => {
    const p = await cart();
    await p.lift('human_reviewed', null);
    expect(codes(await p.aha(['check']))).toEqual(['no_record']);
  });

  it('R6: a record that an agent signed, or changed, is no evidence', async () => {
    const p = await cart();
    await p.lift('human_reviewed', 'review');
    const real = p.s.records[0]!;
    const other = await makeKeys();
    p.write('aha/ledger/000001.json', await signRecord(real, other.privateKey, other.publicKey));
    expect(codes(await p.aha(['check']))).toEqual(['ledger_signature', 'ledger_head', 'no_record']);
    for (const change of [{ person: 'agent' }, { subject: { ...real.subject, id: 'x' } }, { at: 'now' }, { sig: '!!' }, { sig: '' }]) {
      p.write('aha/ledger/000001.json', { ...real, ...change });
      expect(codes(await p.aha(['check'])), JSON.stringify(change)).toEqual(['ledger_signature', 'ledger_head', 'no_record']);
    }
    p.write('aha/ledger/000001.json', { ...real, type: 'nonsense' });
    expect(codes(await p.aha(['check']))).toEqual(['ledger_shape', 'ledger_head', 'no_record']);
  });

  it('R6: a record of another project or another component does not count; a gap in the ledger fails', async () => {
    const s = await signer('other');
    const r = await s.add('review', [{ id: 'cart', hash: await sha256('a') }]);
    const end = (x: typeof r) => signHead(x, s.keys.privateKey);
    const found = async (rows: unknown[], head: unknown, name: string | undefined = 'other', key: unknown = s.keys.publicKey) => (await verifyLedger(rows, key, name, head)).problems.map((x) => x.code);
    expect(await found([r], await end(r), 'demo')).toContain('ledger_project');
    expect((await verifyLedger([r], s.keys.publicKey, 'demo', await end(r))).good).toEqual([]);
    expect((await verifyLedger([r], s.keys.publicKey, undefined, await end(r))).problems.map((x) => x.code)).toEqual(['ledger_project']);
    expect(evidenceFor([r], 'other', await sha256('a'), 'review').state).toBe('none');
    const second = await s.add('review', [{ id: 'cart', hash: await sha256('b') }]);
    expect(await found([r, second], await end(second))).toEqual([]);
    expect(await found([second], await end(second))).toEqual(['ledger_chain']);
    expect(await found([r], undefined, 'other', null)).toEqual(['ledger_key']);
    // The right number, but another record before it.
    const twin = await signRecord({ ...second, prev: await sha256('x') }, s.keys.privateKey, s.keys.publicKey);
    expect(await found([r, twin], await end(twin))).toEqual(['ledger_chain']);
  });

  it('R6: deleted newest records, or a deleted end, are visible', async () => {
    const p = await cart();
    await p.lift('human_reviewed', 'review');
    await p.s.add('review_refused', [{ id: 'cart', hash: p.read(REC).hash }]);
    for (const [f, v] of Object.entries(await p.s.files())) p.write(f, v);
    unlinkSync(join(p.dir, 'aha/ledger/000002.json'));
    expect(codes(await p.aha(['check']))).toEqual(['ledger_head']);
    unlinkSync(join(p.dir, 'aha/ledger-head.json'));
    expect(codes(await p.aha(['check']))).toEqual(['ledger_head']);
    p.write('aha.json', {});
    expect(codes(await p.aha(['check']))).toEqual(['ledger_project', 'no_record']);
  });

  it('R6 R7: the hash covers what the component says about itself', async () => {
    const p = await cart();
    await p.lift('human_reviewed', 'review');
    for (const change of [{ purpose: 'Takes payments.' }, { interface: 'pay()' }, { name: 'Pay' }, { domains: ['payments'] }]) {
      const rec = p.read(REC);
      p.write(REC, { ...rec, ...change });
      expect(codes(await p.aha(['check'])), JSON.stringify(change)).toEqual(['review_void']);
      p.write(REC, rec);
    }
  });

  it('R7: an old hash in a record fails, and "aha component hash --write" repairs it', async () => {
    const p = await cart();
    p.write('src/cart.ts', 'export const cart = 2;\n');
    expect(codes(await p.aha(['check']))).toEqual(['hash_stale']);
    await p.aha(['component', 'hash', 'cart', '--write']);
    expect((await p.aha(['check'])).code).toBe(0);
  });

  it('R7: a later refusal, or a later request for changes, of the same content ends the review', async () => {
    for (const type of ['review_refused', 'review_changes'] as const) {
      const p = await cart();
      await p.lift('human_reviewed', 'review');
      await p.s.add(type, [{ id: 'cart', hash: p.read(REC).hash }]);
      for (const [f, v] of Object.entries(await p.s.files())) p.write(f, v);
      expect(codes(await p.aha(['check'])), type).toEqual(['no_record']);
    }
  });

  it('R22: an accountable component without an owner, or with another owner than the ledger, fails', async () => {
    const p = await cart();
    await p.lift('human_reviewed', 'review');
    const rec = p.read(REC);
    p.write(REC, { ...rec, owner: null });
    expect(codes(await p.aha(['check']))).toEqual(['owner_missing']);
    p.write(REC, { ...rec, owner: 'somebody' });
    expect(codes(await p.aha(['check']))).toEqual(['owner_wrong']);
  });

  it('R22: a search by file, by domain and by text finds the owner', async () => {
    const p = await cart();
    await p.lift('human_reviewed', 'review');
    for (const by of [['--file', 'src/cart.ts'], ['--domain', 'shop'], ['CART']]) expect((await p.aha(['component', 'find', ...by])).j.components, by.join()).toMatchObject([{ id: 'cart', owner: 'owner', valid: true }]);
    expect((await p.aha(['component', 'find', '--domain', 'none'])).code).toBe(1);
    // A name that nobody proved is marked, and an owner on agent code fails.
    unlinkSync(join(p.dir, 'aha/ledger/000001.json'));
    expect((await p.aha(['component', 'find', 'cart'])).j.components).toMatchObject([{ valid: false }]);
    p.write(REC, { ...p.read(REC), class: 'ai_generated', score: 0 });
    expect(codes(await p.aha(['check']))).toContain('owner_unproven');
  });

  it('R31: human_written needs an authorship record; a review record is not enough', async () => {
    const p = await cart();
    await p.lift('human_written', null);
    expect(codes(await p.aha(['check']))).toEqual(['no_record']);
    await p.lift('human_written', 'review');
    expect(codes(await p.aha(['check']))).toEqual(['no_record']);
    await p.lift('human_written', 'authorship');
    expect((await p.aha(['check'])).code).toBe(0);
  });
});

describe('the command', () => {
  it('R29: wrong use exits 2 and never crashes', async () => {
    const p = await cart();
    for (const a of [['nope'], ['check', '--nope'], ['component'], ['component', 'show', 'nope'], ['component', 'show', '../x'], newArgs('cart', 'src/cart.ts'), newArgs('BAD', 'src/cart.ts'), newArgs('x', '../../etc/passwd'),
      newArgs('x', 'src/none.ts'), newArgs('x', 'src/cart.ts', '--class', 'human_written'), newArgs('x', 'src/cart.ts', '--class', 'constructor'), ['constructor']]) {
      expect((await p.aha(a)).code, a.join(' ')).toBe(2);
    }
    expect((await p.aha(['--help'])).code).toBe(0);
  });

  it('bad files in the registry are problems, not crashes: JSON, folder name, a file twice, a link', async () => {
    const p = await cart();
    p.write('components/broken/component.json', '{');
    p.write('components/copy/component.json', p.read(REC));
    expect(codes(await p.aha(['check'])).sort()).toEqual(['bad_json', 'id_twice', 'wrong_folder']);
    p.write('components/copy/component.json', { ...p.read(REC), id: 'copy' });
    expect(codes(await p.aha(['check']))).toContain('file_shared');
    p.write('secret.txt', 'x');
    unlinkSync(join(p.dir, 'src/cart.ts'));
    symlinkSync(join(p.dir, 'secret.txt'), join(p.dir, 'src/cart.ts'));
    expect(codes(await p.aha(['check']))).toContain('file_missing');
    symlinkSync(join(p.dir, 'components/copy'), join(p.dir, 'components/linked'));
    expect(codes(await p.aha(['check']))).toContain('link');
    // A file behind a linked folder is not read either.
    mkdirSync(join(p.dir, 'real'));
    p.write('real/x.ts', 'x');
    symlinkSync(join(p.dir, 'real'), join(p.dir, 'fake'));
    expect((await p.aha(newArgs('x', 'fake/x.ts'))).code).toBe(2);
  });

  it('hostile JSON is a problem with exit 1, never a crash', async () => {
    const p = await cart();
    const good = p.read(REC);
    const evil = { toString: 1, valueOf: 1 };
    for (const f of Object.keys(good)) for (const v of [evil, null, [], [evil], -1, 'a\nb']) {
      if ((f === 'owner' && v === null) || (f === 'domains' && Array.isArray(v) && !v.length) || (['purpose', 'interface'].includes(f) && v === 'a\nb')) continue;
      p.write(REC, { ...good, [f]: v });
      expect((await p.aha(['check'])).code, `${f} ${JSON.stringify(v)}`).toBe(1);
      await p.aha(['component', 'show', 'cart']);
      await p.aha(['component', 'find', 'cart']);
    }
    p.write(REC, 'null');
    expect((await p.aha(['check'])).code).toBe(1);
    expect((await p.aha(['component', 'show', 'cart'])).code).toBe(2);
    p.write(REC, { ...good, files: ['src/cart.ts', 'src/cart.ts'] });
    expect(codes(await p.aha(['check']))).toContain('bad_field');
    p.write(REC, good);
    p.write('aha/ledger/000001.json', { seq: evil });
    p.write('aha/ledger/000002.json', '{');
    expect((await p.aha(['check'])).code).toBe(1);
    // A record in the wrong folder never writes over another component.
    p.write('components/x/component.json', good);
    expect((await p.aha(['component', 'hash', 'x', '--write'])).code).toBe(2);
  });

  it('the registry of this repository passes, started as a person starts it', () => {
    const r = spawnSync(join(root, 'cli/aha.ts'), ['check'], { cwd: root, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.stdout).toMatch(/^OK: \d+ components/);
    expect(r.status).toBe(0);
  });
});

describe('hashes', () => {
  it('canonical JSON sorts keys and refuses what JSON drops; the content hash ignores the order of the files', async () => {
    expect(canonical({ b: [1, 'é'], a: null })).toBe('{"a":null,"b":[1,"é"]}');
    expect(() => canonical({ a: undefined })).toThrow();
    expect(() => canonical(NaN)).toThrow();
    const [a, b] = [{ path: 'a', content: '1' }, { path: 'b', content: '2' }];
    const card = { name: 'n', purpose: 'p', interface: 'i', domains: [] };
    expect(await contentHash(card, [a, b])).toBe(await contentHash(card, [b, a]));
    expect(await contentHash(card, [a, b])).not.toBe(await contentHash(card, [{ path: 'a', content: '2' }, { path: 'b', content: '1' }]));
  });

  it('safePath keeps every path inside the repository', () => {
    for (const p of ['', '/etc/x', '../x', 'a/../b', './a', 'a//b', 'C:/x', 'a\\b', 'a\nb', '.git/config', null]) expect(safePath(p), String(p)).toBe(false);
    for (const p of ['a', 'src/a.ts', '.github/x.yml', 'a b/ü.ts']) expect(safePath(p), p).toBe(true);
  });
});
