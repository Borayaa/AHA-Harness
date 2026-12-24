// Collects the evidence of an open-source component (R8) from public addresses: GitHub, npm and OSV (advisories). The
// requests hold only the name and the version of the package. No password goes to them.
import { isObj } from '../src/aha/canon.ts';
import { REPO, VERSION, type Source } from '../src/aha/source.ts';
import { UserError } from './repo.ts';

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
type Json = Record<string, unknown>;

export async function collect(fetch: Fetch, now: number, o: { repo: string; npm: string | null; version: string; quality: string }): Promise<Source> {
  if (!REPO.test(o.repo)) throw new UserError('--repo = owner/name on GitHub.');
  if (!VERSION.test(o.version)) throw new UserError('--version = one exact version, not a range and not "latest".');
  const get = async (url: string, body?: unknown): Promise<Json> => {
    const host = new URL(url).host;
    const r = await fetch(url, body === undefined ? { headers: { accept: 'application/json', 'user-agent': 'aha' } } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .catch(() => { throw new UserError(`No connection to ${host}. Collect the evidence by hand and use --source <file>.`); });
    if (!r.ok) throw new UserError(`${host} answered ${r.status} for ${new URL(url).pathname}.`);
    const v: unknown = await r.json().catch(() => null);
    if (!isObj(v)) throw new UserError(`${host} did not answer with JSON.`);
    return v;
  };
  const gh = `https://api.github.com/repos/${o.repo}`;
  const repo = await get(gh);
  const licence = isObj(repo.license) ? String(repo.license.spdx_id) : 'none';
  let [integrity, released, downloads, license] = ['', '', null as number | null, licence];
  let advisories: Json;
  if (o.npm) {
    const at = `https://registry.npmjs.org/${o.npm.replace('/', '%2f')}`;
    const pkg = await get(at);
    const one = isObj(pkg.versions) && Object.hasOwn(pkg.versions, o.version) ? pkg.versions[o.version] : null;
    if (!isObj(one) || !isObj(one.dist)) throw new UserError(`The package ${o.npm} has no version ${o.version}.`);
    integrity = String(one.dist.integrity);
    license = typeof one.license === 'string' ? one.license : licence;
    // The package must say that it comes from this repository: a package with a good name can be malicious.
    const from = isObj(one.repository) ? String(one.repository.url) : String(one.repository);
    if (!new RegExp(`github\\.com[/:]${o.repo.replaceAll('.', '\\.')}(\\.git)?([/#]|$)`, 'i').test(from)) throw new UserError(`The package ${o.npm} does not name the repository ${o.repo}. It names: ${from.slice(0, 200)}`);
    // The newest release, not the last change of the page of the package.
    const times = isObj(pkg.time) ? Object.entries(pkg.time).filter(([k]) => k !== 'created' && k !== 'modified').map(([, t]) => String(t)).sort() : [];
    released = times.at(-1) ?? '';
    downloads = Number((await get(`https://api.npmjs.org/downloads/point/last-week/${o.npm}`)).downloads);
    advisories = await get('https://api.osv.dev/v1/query', { version: o.version, package: { name: o.npm, ecosystem: 'npm' } });
  } else {
    const commit = String((await get(`${gh}/commits/${encodeURIComponent(o.version)}`)).sha);
    integrity = `git:${commit}`;
    released = String((await get(`${gh}/releases/latest`)).published_at);
    advisories = await get('https://api.osv.dev/v1/query', { commit });
  }
  const vulns = Array.isArray(advisories.vulns) ? advisories.vulns.filter(isObj).filter((v) => !v.withdrawn) : [];
  // An advisory without a severity counts as high: nobody knows that it is harmless.
  const low = vulns.filter((v) => isObj(v.database_specific) && ['LOW', 'MODERATE'].includes(String(v.database_specific.severity).toUpperCase())).length;
  return {
    repo: o.repo, npm: o.npm, version: o.version, integrity, licence: license, stars: Number(repo.stargazers_count), downloads, released_at: new Date(released).toString() === 'Invalid Date' ? '' : new Date(released).toISOString(),
    archived: repo.archived === true, advisories: { high: vulns.length - low, other: low }, quality: o.quality, checked_at: new Date(now).toISOString(),
  };
}
