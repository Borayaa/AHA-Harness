// Collects the evidence of an open-source component (R8) from public addresses: GitHub, npm and OSV (advisories). The
// requests hold only the name and the version of the package. No password goes to them.
import { isObj, safePath } from '../src/aha/canon.ts';
import { REPO, VERSION, type Source } from '../src/aha/source.ts';
import { UserError } from './repo.ts';

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
type Json = Record<string, unknown>;

export async function collect(fetch: Fetch, now: number, o: { repo: string; npm: string | null; version: string; quality: string }): Promise<Source> {
  if (!REPO.test(o.repo)) throw new UserError('--repo = owner/name on GitHub.');
  if (!VERSION.test(o.version)) throw new UserError('--version = one exact version, not a range and not "latest".');
  const get = async (url: string, body?: unknown): Promise<Json> => {
    const host = new URL(url).host;
    const r = await fetch(url, body === undefined ? { redirect: 'error', headers: { accept: 'application/json', 'user-agent': 'aha' } } : { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .catch(() => { throw new UserError(`No connection to ${host}. Collect the evidence by hand and use --source <file>.`); });
    if (!r.ok) throw new UserError(`${host} answered ${r.status} for ${new URL(url).pathname}.`);
    const v: unknown = await r.json().catch(() => null);
    if (!isObj(v)) throw new UserError(`${host} did not answer with JSON.`);
    return v;
  };
  const list = async (first: Record<string, unknown>): Promise<Json[]> => {
    // OSV gives its answer in pages.
    const all: Json[] = [];
    for (let page: unknown = undefined, n = 0; n < 20; n++) {
      const v = await get('https://api.osv.dev/v1/query', page === undefined ? first : { ...first, page_token: page });
      if (v.vulns !== undefined && !(Array.isArray(v.vulns) && v.vulns.every(isObj))) throw new UserError('The answer of api.osv.dev has a bad form.');
      all.push(...((v.vulns ?? []) as Json[]));
      page = v.next_page_token;
      if (!page) return all.filter((x) => !x.withdrawn);
    }
    throw new UserError('api.osv.dev has too many pages for this component.');
  };
  const severity = async (v: Json): Promise<string> => {
    const own = isObj(v.database_specific) ? String(v.database_specific.severity ?? '').toUpperCase() : '';
    if (own) return own;
    // A CVE record has no level. The GitHub record of the same fault has one.
    const twin = Array.isArray(v.aliases) ? v.aliases.map(String).find((a) => /^GHSA(-[0-9a-z]{4}){3}$/.test(a)) : undefined;
    const other = twin ? await get(`https://api.osv.dev/v1/vulns/${twin}`) : {};
    return isObj(other.database_specific) ? String(other.database_specific.severity ?? '').toUpperCase() : '';
  };
  const gh = `https://api.github.com/repos/${o.repo}`;
  const repo = await get(gh);
  if (typeof repo.archived !== 'boolean' || typeof repo.stargazers_count !== 'number') throw new UserError('The answer of api.github.com has a bad form.');
  let [integrity, released, downloads, licence] = ['', '', null as number | null, 'none'];
  let vulns: Json[];
  if (o.npm) {
    const pkg = await get(`https://registry.npmjs.org/${o.npm.replace('/', '%2f')}`);
    const versions = isObj(pkg.versions) ? pkg.versions : {};
    const one = Object.hasOwn(versions, o.version) ? versions[o.version] : null;
    if (!isObj(one) || !isObj(one.dist)) throw new UserError(`The package ${o.npm} has no version ${o.version}.`);
    if (one.deprecated) throw new UserError(`The version ${o.version} is deprecated: ${String(one.deprecated).slice(0, 200)}`);
    integrity = String(one.dist.integrity);
    // Only the licence of this version counts. Old packages use {type} or a list.
    const l = one.license ?? (Array.isArray(one.licenses) && one.licenses.length === 1 ? one.licenses[0] : undefined);
    licence = typeof l === 'string' ? l : isObj(l) && typeof l.type === 'string' ? l.type : 'none';
    await sameProject(get, gh, o.repo, o.npm, one.repository);
    // The newest release that a user gets: published, not a test version, not deprecated.
    const times = isObj(pkg.time) ? pkg.time : {};
    released = Object.entries(versions).filter(([k, v]) => /^\d+\.\d+\.\d+$/.test(k) && isObj(v) && !v.deprecated && Object.hasOwn(times, k)).map(([k]) => String(times[k])).sort().at(-1) ?? '';
    downloads = Number((await get(`https://api.npmjs.org/downloads/point/last-week/${o.npm}`)).downloads);
    vulns = await list({ version: o.version, package: { name: o.npm, ecosystem: 'npm' } });
  } else {
    const commit = String((await get(`${gh}/commits/${encodeURIComponent(o.version)}`)).sha);
    integrity = `git:${commit}`;
    const l = (await get(`${gh}/license?ref=${commit}`)).license;
    licence = isObj(l) ? String(l.spdx_id) : 'none';
    released = String((await get(`${gh}/releases/latest`)).published_at);
    vulns = await list({ commit });
  }
  // An advisory without a level counts as high: nobody knows that it is harmless.
  const levels = await Promise.all(vulns.map(severity));
  const low = levels.filter((x) => ['LOW', 'MODERATE'].includes(x)).length;
  return {
    repo: o.repo, npm: o.npm, version: o.version, integrity, licence, stars: repo.stargazers_count, downloads, released_at: Number.isNaN(Date.parse(released)) ? '' : new Date(released).toISOString(),
    archived: repo.archived, advisories: { high: levels.length - low, other: low }, quality: o.quality, checked_at: new Date(now).toISOString(),
  };
}

/**
 * The package and the repository must name each other. The package alone is no proof: its author writes that field, so
 * a package with a similar name could show the stars of the real project.
 */
async function sameProject(get: (url: string) => Promise<Json>, gh: string, repo: string, npm: string, field: unknown): Promise<void> {
  const raw = isObj(field) ? String(field.url) : String(field);
  const short = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(raw)?.[1];
  const long = /^(?:git\+)?(?:https|git|ssh):\/\/(?:git@)?github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?(?:#.*)?$/.exec(raw)?.[1];
  if ((short ?? long)?.toLowerCase() !== repo.toLowerCase()) throw new UserError(`The package ${npm} does not name the repository ${repo}. It names: ${raw.slice(0, 200)}`);
  const dir = isObj(field) && typeof field.directory === 'string' ? field.directory.replace(/^\.?\/+|\/+$/g, '') : '';
  if (dir && !safePath(dir)) throw new UserError(`The package ${npm} names a bad folder.`);
  const file = await get(`${gh}/contents/${dir ? `${dir.split('/').map(encodeURIComponent).join('/')}/` : ''}package.json`);
  let name: unknown;
  try {
    name = (JSON.parse(atob(String(file.content).replace(/\s/g, ''))) as Json).name;
  } catch { /* no name = no proof */ }
  if (name !== npm) throw new UserError(`The repository ${repo} does not make the package ${npm}. Its package.json names: ${String(name).slice(0, 100)}`);
}
