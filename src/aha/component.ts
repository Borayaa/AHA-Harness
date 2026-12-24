// The registry record of a component, its score band and its check (R1, R2, R5, R7, R22, R31). A pure module: the
// Worker and `aha` run the same check.
import { asText, HASH_RE, isObj, safePath } from './canon.ts';
import { evidenceFor, type LedgerRecord } from './ledger.ts';
import { checkSource, plainSource } from './source.ts';

export const CLASSES = ['human_written', 'human_reviewed', 'open_source', 'ai_generated'] as const;
export type SourceClass = (typeof CLASSES)[number];
/** R2: the lowest and the highest score of each class. */
export const BANDS: Record<SourceClass, readonly [number, number]> = { human_written: [500, 1000], human_reviewed: [300, 499], open_source: [100, 299], ai_generated: [0, 99] };
export const isAccountable = (c: SourceClass): boolean => c === 'human_written' || c === 'human_reviewed';

export interface Grade { status: 'graded' | 'ungraded'; quality?: number; model?: string; rubric?: string; /** The content that was graded. */ hash?: string; at?: string }
export interface ComponentRecord {
  id: string;
  name: string;
  purpose: string;
  interface: string;
  class: SourceClass;
  score: number;
  /** contentHash() of the card (name, purpose, interface, domains) and the `files`. */
  hash: string;
  /** The person who wrote or reviewed it (R22). null only when no person answers for it yet. */
  owner: string | null;
  /** Words to find the owner by (R22). */
  domains: string[];
  files: string[];
  grade: Grade;
  /** Open source only (R8): where it comes from. */
  source?: Record<string, unknown>;
}

/** A record as `aha` sends it to the server: with the hash of each file, so the server can prove the content hash. */
export interface Snapshot { record: unknown; files: [path: string, sha256: string][] | null }

export interface Problem { component: string; code: string; message: string }

export const ID_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
export const PERSON_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TEXTS: [keyof ComponentRecord, number][] = [['name', 100], ['purpose', 1000], ['interface', 4000]];

/** Score = band minimum + quality × band width (quality 0 to 1). */
export function scoreOf(cls: SourceClass, quality: number): number {
  if (!(quality >= 0 && quality <= 1)) throw new Error('quality must be 0 to 1');
  const [lo, hi] = BANDS[cls];
  return lo + Math.round(quality * (hi - lo));
}

/** The record with another class. A known quality stays; without one the score is the band minimum. */
export function withClass(r: ComponentRecord, cls: SourceClass, owner: string | null): ComponentRecord {
  const q = typeof r.grade?.quality === 'number' ? r.grade.quality : 0;
  return { ...r, class: cls, owner, score: scoreOf(cls, q) };
}

/** The form of a record. No problem = the value is a ComponentRecord. */
export function checkForm(value: unknown): Problem[] {
  const id = isObj(value) && typeof value.id === 'string' ? value.id.slice(0, 60) : '?';
  const out: Problem[] = [];
  const bad = (code: string, message: string) => void out.push({ component: id, code, message });
  if (!isObj(value)) return [{ component: id, code: 'bad_field', message: 'The record is not a JSON object.' }];
  for (const f of ['id', 'name', 'purpose', 'interface', 'class', 'score', 'hash', 'owner', 'domains', 'files', 'grade']) if (!(f in value)) bad('missing_field', `The field "${f}" is absent.`);
  if (out.length) return out;
  if (!ID_RE.test(asText(value.id))) bad('bad_field', 'id = a-z 0-9 -, 60 characters at most.');
  if (JSON.stringify(value).length > 20_000) bad('bad_field', 'The record is larger than 20,000 characters.');
  for (const [f, max] of TEXTS) {
    const v = value[f];
    if (typeof v !== 'string' || !v.trim() || v.length > max) bad('bad_field', `"${f}" must be a text of 1 to ${max} characters.`);
  }
  // A new line in the name could look like a second row in a list.
  // eslint-disable-next-line no-control-regex -- control characters are refused on purpose
  if (/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(asText(value.name))) bad('bad_field', '"name" must be one line.');
  if (!HASH_RE.test(asText(value.hash))) bad('bad_field', '"hash" must be sha256:<64 hex characters>.');
  if (value.owner !== null && !(typeof value.owner === 'string' && PERSON_RE.test(value.owner))) bad('bad_field', '"owner" must be a person ID, or null.');
  if (!Array.isArray(value.domains) || value.domains.length > 20 || !value.domains.every((d) => typeof d === 'string' && ID_RE.test(d))) bad('bad_field', '"domains" must be a list of words (a-z 0-9 -).');
  const files = value.files;
  // An open-source component has no files here: its version and its integrity value pin it (source). A copy in this
  // repository could be any code, so it is agent code until a person reads it.
  if (value.class === 'open_source') {
    if (!Array.isArray(files) || files.length) bad('bad_field', 'An open-source component has no files in this repository. Make a component without --class for a copy. It needs a review.');
  } else if (!Array.isArray(files) || !files.length || files.length > 200 || !files.every(safePath) || new Set(files).size !== files.length) bad('bad_field', '"files" must be a list of 1 to 200 different paths inside the repository.');
  const g = value.grade;
  if (!isObj(g) || !['graded', 'ungraded'].includes(asText(g.status))) bad('bad_field', '"grade.status" must be graded or ungraded.');
  else {
    if (g.quality !== undefined && !(typeof g.quality === 'number' && g.quality >= 0 && g.quality <= 1)) bad('bad_field', '"grade.quality" must be 0 to 1.');
    if (g.status === 'graded' && !(typeof g.quality === 'number' && typeof g.model === 'string' && g.model && typeof g.rubric === 'string' && g.rubric)) bad('bad_field', 'A graded record needs quality, model and rubric (R3).');
    else if (g.status === 'graded' && g.hash !== value.hash) bad('grade_old', 'The grade is for other content. Grade the component again, or set grade.status to ungraded.');
  }
  if (value.source !== undefined && (value.class !== 'open_source' || !isObj(value.source) || !plainSource(value.source))) bad('bad_field', '"source" is only for open_source, and it has only plain values.');
  if (!CLASSES.includes(value.class as SourceClass)) bad('bad_field', `"class" must be one of ${CLASSES.join(', ')}.`);
  else {
    const cls = value.class as SourceClass;
    const [lo, hi] = BANDS[cls];
    if (typeof value.score !== 'number' || !Number.isInteger(value.score) || value.score < lo || value.score > hi) bad('score_band', `The score is outside the band of ${cls}: ${lo} to ${hi}.`);
    else if (!out.length && isObj(g) && typeof g.quality === 'number' && value.score !== scoreOf(cls, g.quality)) bad('score_band', `The score ${value.score} does not agree with the quality ${g.quality}. It must be ${scoreOf(cls, g.quality)}.`);
    else if (!out.length && isObj(g) && g.quality === undefined && value.score !== lo) bad('score_band', `A component without a grade has the lowest score of its class: ${lo}.`);
    if (!isAccountable(cls) && value.owner !== null) bad('owner_unproven', `No person answers for a ${cls} component yet. Its owner must be null.`);
    if (isAccountable(cls) && value.owner === null) bad('owner_missing', `A ${cls} component needs an owner (R22).`);
  }
  return out;
}

/**
 * The full check of one record. `actual` = the hash of the files now (undefined = the caller cannot see the files: the
 * Worker). `ledger` = verified records only. An accountable class needs a valid ledger record of the same content,
 * because an agent can write any class in git.
 */
export function checkComponent(value: unknown, ledger: LedgerRecord[], actual?: string | null, now = Date.now()): Problem[] {
  const out = checkForm(value);
  if (out.length) return out;
  const r = value as ComponentRecord;
  const bad = (code: string, message: string) => void out.push({ component: r.id, code, message });
  if (actual === null) {
    bad('file_missing', 'A file of the component does not exist, or it is not a normal file.');
    return out;
  }
  const hash = actual ?? r.hash;
  if (isAccountable(r.class)) {
    const type = r.class === 'human_written' ? 'authorship' : 'review';
    const e = evidenceFor(ledger, r.id, hash, type);
    if (e.state === 'void') bad('review_void', `The content changed after the ${type} of ${e.record.person} (record ${e.record.seq}). The ${type} is void until a person reads the new content (R7).`);
    else if (e.state === 'none') bad('no_record', `The class is ${r.class}, but the ledger has no ${type} record of a person for this content (${type === 'review' ? 'R6' : 'R31'}).`);
    else {
      if (e.record.person !== r.owner) bad('owner_wrong', `The owner is "${r.owner}", but the ledger names "${e.record.person}" (R22).`);
      if (r.hash !== hash) bad('hash_stale', 'The hash in the record is old. Run "aha component hash".');
    }
  } else {
    if (r.class === 'open_source') for (const p of checkSource(r.source, now)) bad(p.code, p.message);
    if (r.hash !== hash) bad('hash_stale', 'The hash in the record is old. Run "aha component hash".');
  }
  return out;
}

/** Checks a full registry: each record, no ID twice, and no file in two components. */
export function checkRegistry(records: unknown[], ledger: LedgerRecord[], actual?: Map<string, string | null>): Problem[] {
  const out: Problem[] = [];
  const ids = new Set<string>();
  const files = new Map<string, string>();
  for (const v of records) {
    const id = isObj(v) ? asText(v.id) : '?';
    out.push(...checkComponent(v, ledger, actual ? (actual.get(id) ?? null) : undefined));
    if (ids.has(id)) out.push({ component: id, code: 'id_twice', message: 'Two records have this ID.' });
    ids.add(id);
    if (isObj(v) && Array.isArray(v.files)) for (const f of v.files) {
      const path = asText(f);
      const by = files.get(path);
      if (by !== undefined && by !== id) out.push({ component: id, code: 'file_shared', message: `The file ${path} is also in the component ${by}.` });
      files.set(path, id);
    }
  }
  return out;
}

/** R22: find components (and so their owners) by ID, by file or by domain. */
export function findComponents(records: ComponentRecord[], by: { id?: string; file?: string; domain?: string; text?: string }): ComponentRecord[] {
  const text = by.text?.toLowerCase();
  return records.filter((r) => (!by.id || r.id === by.id) && (!by.file || r.files.includes(by.file)) && (!by.domain || r.domains.includes(by.domain))
    && (!text || [r.id, r.name, r.purpose, r.interface, ...r.domains].some((s) => s.toLowerCase().includes(text))));
}
