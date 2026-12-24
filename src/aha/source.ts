// The credibility check for open-source components (R8, A3). A pure module: the record holds the evidence with the time
// of the measurement, so the check gives the same answer today and next year.
import { asText, isObj } from './canon.ts';

/** A3. Change a value here only with the owner's word (AGENTS.md, spec "Stop and ask before"). */
export const THRESHOLDS = {
  stars: 1000,
  release_days: 365,
  licences: ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'ISC', 'MPL-2.0'],
} as const;

export interface Source {
  /** owner/name on GitHub. */
  repo: string;
  /** The npm package, or null for code that comes from the repository itself. */
  npm: string | null;
  /** One exact version or tag. */
  version: string;
  /** What pins the content: the npm integrity value, or "git:<commit>". */
  integrity: string;
  licence: string;
  stars: number;
  /** Popularity: the npm downloads of the last week, or null without a package. */
  downloads: number | null;
  /** The newest release of the project. */
  released_at: string;
  archived: boolean;
  /** Open advisories for this version, by severity. */
  advisories: { high: number; other: number };
  /** What the agent saw: tests, types, documentation, open faults. */
  quality: string;
  checked_at: string;
}

const day = 24 * 3600_000;
const time = (v: unknown): number => (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(asText(v)) ? Date.parse(asText(v)) : NaN);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const NPM = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
export const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
/** No range, no "latest": it must begin like a version and hold no sign of a range, also not "4.x". */
export const VERSION = /^(?!.*\.x(\.|$))[A-Za-z]*[-_@/]?v?\d[A-Za-z0-9._+-]{0,60}$/;

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** One licence of the list, or an "OR" with one side on the list. "AND" and "WITH" add conditions: a person must look. */
export const licenceOk = (v: string): boolean => v.replace(/^\((.*)\)$/, '$1').split(' OR ').some((x) => (THRESHOLDS.licences as readonly string[]).includes(x));

/** Only plain values: the app puts them into text. */
export const plainSource = (v: Record<string, unknown>): boolean => Object.entries(v).every(([k, x]) => x === null || ['string', 'number', 'boolean'].includes(typeof x) || (k === 'advisories' && isObj(x) && Object.values(x).every((n) => typeof n === 'number')));

/** `now` only refuses a measurement from the future. */
export function checkSource(v: unknown, now: number): { code: string; message: string }[] {
  const out: { code: string; message: string }[] = [];
  const bad = (code: string, message: string) => void out.push({ code, message });
  if (!isObj(v)) return [{ code: 'source_missing', message: 'An open-source component needs its evidence in "source" (R8).' }];
  const field = (ok: boolean, name: string, what: string) => { if (!ok) bad('source_field', `source.${name} must be ${what}.`); };
  field(REPO.test(asText(v.repo)), 'repo', 'owner/name on GitHub');
  field(v.npm === null || NPM.test(asText(v.npm)), 'npm', 'a package name, or null');
  field(/^(sha512-[A-Za-z0-9+/]{86}==|git:[0-9a-f]{40})$/.test(asText(v.integrity)), 'integrity', 'the npm value sha512-… or git:<commit>');
  field(count(v.stars), 'stars', 'a number');
  field(v.npm === null ? v.downloads === null : count(v.downloads), 'downloads', 'the npm downloads of one week, or null without a package');
  field(typeof v.archived === 'boolean', 'archived', 'true or false');
  field(isObj(v.advisories) && count(v.advisories.high) && count(v.advisories.other), 'advisories', '{high, other}');
  field(asText(v.quality).trim().length >= 20 && asText(v.quality).length <= 2000, 'quality', 'a text of 20 to 2,000 characters');
  const [released, checked] = [time(v.released_at), time(v.checked_at)];
  field(!Number.isNaN(released), 'released_at', 'a time like 2026-12-24T00:00:00Z');
  field(!Number.isNaN(checked) && checked <= now + day, 'checked_at', 'the time of the measurement, not in the future');
  if (!VERSION.test(asText(v.version))) bad('source_version', 'source.version must be one exact version, not a range and not "latest".');
  else if (typeof v.npm === 'string' && !SEMVER.test(asText(v.version))) bad('source_version', 'The version of a package has three numbers, for example 4.1.0.');
  if (count(v.stars) && v.stars < THRESHOLDS.stars) bad('source_stars', `The project has ${v.stars} stars. ${THRESHOLDS.stars} is the limit.`);
  if (released > checked) bad('source_field', 'source.released_at is after the measurement.');
  if (checked - released > THRESHOLDS.release_days * day) bad('source_old', `The newest release was ${Math.floor((checked - released) / day)} days before the measurement. ${THRESHOLDS.release_days} is the limit.`);
  if (!licenceOk(asText(v.licence))) bad('source_licence', `The licence "${asText(v.licence).slice(0, 40)}" is not on the list: ${THRESHOLDS.licences.join(', ')}.`);
  if (isObj(v.advisories) && count(v.advisories.high) && v.advisories.high > 0) bad('source_advisory', `This version has ${v.advisories.high} open advisories of high or critical severity.`);
  if (v.archived === true) bad('source_archived', 'The project is archived. Nobody repairs it.');
  return out;
}
