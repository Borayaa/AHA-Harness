/* eslint-disable @typescript-eslint/no-explicit-any -- the answers are loosely typed JSON under test */
// Slice 3: the credibility check of open-source components (R8), and the collection of the evidence with a fake network.
import { describe, expect, it } from 'vitest';
import { checkSource, THRESHOLDS } from '../src/aha/source';
import { newArgs, project, source } from './aha-helpers';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const codes = (more: Record<string, unknown>) => checkSource(source(more), NOW).map((p) => p.code);

describe('the credibility check', () => {
  it('R8: good evidence passes; each threshold has one value that fails and one that just passes', () => {
    expect(THRESHOLDS).toMatchObject({ stars: 1000, release_days: 365 });
    expect(codes({})).toEqual([]);
    expect(codes({ stars: 999 })).toEqual(['source_stars']);
    expect(codes({ released_at: '2025-12-24T00:00:00Z' })).toEqual([]);
    expect(codes({ released_at: '2025-12-23T00:00:00Z' })).toEqual(['source_old']);
    for (const licence of ['GPL-3.0', 'AGPL-3.0', 'none', 'NOASSERTION', '', undefined]) expect(codes({ licence }), String(licence)).toEqual(['source_licence']);
    for (const version of ['^4.1.0', '~4.1.0', '4.x', '*', 'latest', '>=4', '4.1.0 || 5', '', '4', '4.1', '4.X', 'latest-4', 'next13']) expect(codes({ version }), version).toContain('source_version');
    for (const version of ['4.1.0', '4.1.0-beta.2', '4.1.0+5']) expect(codes({ version }), version).toEqual([]);
    expect(codes({ advisories: { high: 1, other: 0 } })).toEqual(['source_advisory']);
    expect(codes({ archived: true })).toEqual(['source_archived']);
    expect(codes({ released_at: '2099-01-01T00:00:00Z' })).toEqual(['source_field']);
    for (const licence of ['(MIT OR Apache-2.0)', 'MIT OR GPL-3.0']) expect(codes({ licence }), licence).toEqual([]);
    for (const licence of ['MIT AND GPL-3.0', 'GPL-3.0 OR AGPL-3.0', 'Apache-2.0 WITH X']) expect(codes({ licence }), licence).toEqual(['source_licence']);
    expect(codes({ npm: null, downloads: null, integrity: `git:${'a'.repeat(40)}`, version: 'release-4.1' })).toEqual([]);
  });

  it('R8: each absent field fails, and hostile values never crash', () => {
    for (const f of Object.keys(source())) {
      const { [f]: _, ...rest } = source() as Record<string, unknown>;
      expect(checkSource(rest, NOW).length, f).toBeGreaterThan(0);
      for (const v of [{ toString: 1 }, [], -1, 'x\ny']) if (f !== 'quality') expect(checkSource({ ...rest, [f]: v }, NOW).length, `${f} ${JSON.stringify(v)}`).toBeGreaterThan(0);
    }
    expect(checkSource(undefined, NOW)[0]!.code).toBe('source_missing');
    expect(codes({ checked_at: '2027-02-01T00:00:00Z' })).toEqual(['source_field']);
  });

  it('R8: "aha check" exits 1 for an open-source component below a threshold; a package needs no file here', async () => {
    const p = project({ 'good.json': source(), 'weak.json': source({ stars: 5 }) });
    const args = (id: string, file: string) => ['component', 'new', id, '--name', id, '--purpose', 'p', '--interface', 'i', '--class', 'open_source', '--source', file];
    expect(await p.aha(args('weak', 'weak.json'))).toMatchObject({ code: 1, j: { problems: [{ code: 'source_stars' }] } });
    expect((await p.aha(args('good', 'good.json'))).j).toMatchObject({ class: 'open_source', score: 100, files: [], source: { npm: 'zod' } });
    expect((await p.aha(['check'])).code).toBe(0);
    const rec = p.read('components/good/component.json');
    p.write('components/good/component.json', { ...rec, source: { ...rec.source, stars: 1 } });
    expect((await p.aha(['check'])).j.problems).toMatchObject([{ code: 'source_stars' }]);
    const { source: _, ...none } = rec;
    p.write('components/good/component.json', none);
    expect((await p.aha(['check'])).j.problems).toMatchObject([{ code: 'source_missing' }]);
    // Agent code cannot go in as open source, and no other class has a source.
    p.write('src/a.ts', 'a');
    expect((await p.aha([...args('mine', 'good.json'), '--file', 'src/a.ts'])).code).toBe(2);
    p.write('components/good/component.json', { ...rec, files: ['src/a.ts'] });
    expect((await p.aha(['check'])).j.problems).toMatchObject([{ code: 'bad_field' }]);
    for (const change of [{ class: 'ai_generated', score: 0, files: ['src/a.ts'] }, { source: { ...rec.source, version: { toString: 1 } } }]) {
      p.write('components/good/component.json', { ...rec, ...change });
      expect((await p.aha(['check'])).j.problems.map((x: any) => x.code)).toContain('bad_field');
    }
    p.write('components/good/component.json', rec);
    expect((await p.aha(newArgs('own', 'src/a.ts'))).code).toBe(0); // agent code needs a file
    expect((await p.aha(['component', 'new', 'x', '--name', 'x', '--purpose', 'p', '--interface', 'i'])).code).toBe(2);
  });
});

describe('the collection of the evidence', () => {
  /** A fake network; `change` replaces the answer of one address. */
  const net = (change: Record<string, unknown> = {}) => {
    const seen: { url: string; init: any }[] = [];
    const answers: Record<string, unknown> = {
      'https://api.github.com/repos/example/zod': { stargazers_count: 40_000, license: { spdx_id: 'MIT' }, archived: false },
      'https://api.github.com/repos/example/zod/contents/package.json': { content: btoa(JSON.stringify({ name: 'zod' })) },
      [`https://api.github.com/repos/example/zod/license?ref=${'a'.repeat(40)}`]: { license: { spdx_id: 'ISC' } },
      'https://api.github.com/repos/example/zod/commits/v4.1.0': { sha: 'a'.repeat(40) },
      'https://api.github.com/repos/example/zod/releases/latest': { published_at: '2026-12-01T00:00:00Z' },
      'https://registry.npmjs.org/zod': { versions: { '4.1.0': { license: 'MIT', dist: { integrity: source().integrity }, repository: { url: 'git+https://github.com/example/zod.git' } }, '4.2.0': {}, '5.0.0-nightly.1': {}, '4.3.0': { deprecated: 'bad' } }, time: { created: '2020-01-01T00:00:00Z', modified: '2026-12-20T00:00:00Z', '4.1.0': '2026-06-01T00:00:00.000Z', '4.2.0': '2026-11-01T00:00:00.000Z', '5.0.0-nightly.1': '2026-12-20T00:00:00.000Z', '4.3.0': '2026-12-21T00:00:00.000Z', '9.0.0': '2026-12-22T00:00:00.000Z' } },
      'https://api.npmjs.org/downloads/point/last-week/zod': { downloads: 9 },
      'https://api.osv.dev/v1/query': { vulns: [{ database_specific: { severity: 'MODERATE' } }, { withdrawn: 'x', database_specific: { severity: 'HIGH' } }] },
      ...change,
    };
    const fetch = async (url: string, init: any) => {
      seen.push({ url, init });
      const a = answers[url];
      return a === undefined ? new Response('{}', { status: 404 }) : Response.json(a);
    };
    return { seen, fetch };
  };
  const args = (...more: string[]) => ['component', 'new', 'zod', '--name', 'Zod', '--purpose', 'Checks data.', '--interface', 'z.object()', '--class', 'open_source', '--repo', 'example/zod', '--quality', 'Types, many tests, good documentation.', ...more];

  it('R8: a package: stars, licence, exact version, integrity, newest release, downloads and advisories', async () => {
    const p = project();
    const n = net();
    const r = await p.aha(args('--npm', 'zod', '--version', '4.1.0'), { fetch: n.fetch, env: { AGENT_HUB_TOKEN: 'secret-token' }, now: () => NOW });
    expect(r.j.source).toEqual({ repo: 'example/zod', npm: 'zod', version: '4.1.0', integrity: source().integrity, licence: 'MIT', stars: 40_000, downloads: 9, released_at: '2026-11-01T00:00:00.000Z', archived: false, advisories: { high: 0, other: 1 }, quality: 'Types, many tests, good documentation.', checked_at: '2026-12-24T12:00:00.000Z' });
    expect(JSON.stringify(n.seen)).not.toContain('secret-token');
  });

  it('R8: code from a repository: the tag is pinned to its commit', async () => {
    const r = await project().aha(args('--version', 'v4.1.0'), { fetch: net().fetch, now: () => NOW });
    expect(r.j.source).toMatchObject({ npm: null, licence: 'ISC', downloads: null, integrity: `git:${'a'.repeat(40)}`, released_at: '2026-12-01T00:00:00.000Z' });
  });

  it('R8: a high advisory, one without a severity, a foreign package and an unknown version are refused', async () => {
    const osv = 'https://api.osv.dev/v1/query';
    const go = async (change: Record<string, unknown>, version = '4.1.0') => { const r = await project().aha(args('--npm', 'zod', '--version', version), { fetch: net(change).fetch, now: () => NOW }); return [r.code, r.j.problems?.[0]?.code ?? r.j.message]; };
    expect(await go({ [osv]: { vulns: [{ database_specific: { severity: 'CRITICAL' } }] } })).toEqual([1, 'source_advisory']);
    expect(await go({ [osv]: { vulns: [{ id: 'x' }] } })).toEqual([1, 'source_advisory']);
    const at = 'https://registry.npmjs.org/zod';
    const pkg = (more: object) => ({ [at]: { versions: { '4.1.0': { license: 'MIT', dist: { integrity: source().integrity }, repository: 'github:example/zod', ...more } }, time: { '4.1.0': '2026-06-01T00:00:00Z' } } });
    expect((await go(pkg({})))[0]).toBe(0);
    for (const url of ['https://github.com/evil/zod.git', 'https://github.com/example/zod-evil', 'https://github.com.evil.example/x', 'https://evil.example/github.com/example/zod', undefined]) expect((await go(pkg({ repository: { url } })))[1], url).toMatch(/does not name the repository/);
    // A similar name that points to the real project: the project does not make that package.
    expect((await go({ 'https://api.github.com/repos/example/zod/contents/package.json': { content: btoa('{"name":"the-real-one"}') } }))[1]).toMatch(/does not make the package/);
    // Only the licence of this version counts, also in its old forms.
    for (const more of [{ license: { type: 'GPL-3.0' } }, { license: undefined, licenses: [{ type: 'AGPL-3.0' }] }, { license: undefined }]) expect(await go(pkg(more)), JSON.stringify(more)).toEqual([1, 'source_licence']);
    expect((await go(pkg({ deprecated: 'Do not use.' })))[1]).toMatch(/deprecated/);
    expect((await go({ [osv]: { vulns: 'none' } }))[1]).toMatch(/bad form/);
    // A CVE record without a level: the level of its GitHub record counts.
    const cve = { [osv]: { vulns: [{ id: 'CVE-1', aliases: ['GHSA-aaaa-bbbb-cccc'] }] } };
    expect((await go({ ...cve, 'https://api.osv.dev/v1/vulns/GHSA-aaaa-bbbb-cccc': { database_specific: { severity: 'LOW' } } }))[0]).toBe(0);
    expect(await go({ ...cve, 'https://api.osv.dev/v1/vulns/GHSA-aaaa-bbbb-cccc': { database_specific: { severity: 'HIGH' } } })).toEqual([1, 'source_advisory']);
    expect((await go({}, '9.9.9'))[1]).toMatch(/no version/);
    expect(await go({}, 'latest')).toEqual([2, expect.stringMatching(/exact version/)]);
  });
});
