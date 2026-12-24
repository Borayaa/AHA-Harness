// The ledger: signed, append-only records of what a person decided. The server signs (Ed25519). Everybody can verify
// with the public key, also offline. A record holds a person id, hashes and counts: no name and no comment text,
// because the records go to a public repository.
import { asText, canonical, hashOf, HASH_RE, hex, isObj, utf8 } from './canon.ts';

export const RECORD_TYPES = ['plan_approved', 'plan_changes', 'plan_refused', 'review', 'review_changes', 'review_refused', 'authorship'] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

export interface RecordBody {
  v: 1;
  /** 1, 2, 3 … for each project. */
  seq: number;
  project: string;
  type: RecordType;
  /** The person who decided. Never an agent. */
  person: string;
  at: string;
  /** What the decision is about: a plan, or a review with the content hash of each component. */
  subject: { kind: 'plan' | 'review'; id: string; version: number; hash: string; components?: { id: string; hash: string }[]; changed_lines?: number; tests_confirmed?: boolean };
  /** The hash of the record before this one in the same project (null for the first). */
  prev: string | null;
}
export interface LedgerRecord extends RecordBody { key: string; sig: string }
/** The public key as the repository keeps it. */
export interface PublicKey { kty: 'OKP'; crv: 'Ed25519'; x: string }

/** The end of a ledger, signed. Without it, nobody could see that the newest records are deleted. */
export interface LedgerHead { project: string; seq: number; hash: string; sig: string }

const DOMAIN = 'aha-ledger-v1\n';
const HEAD_DOMAIN = 'aha-ledger-head-v1\n';
const b64 = (b: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** A short name of a key, for a person to compare: 16 hex characters. */
export async function fingerprint(key: PublicKey): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', utf8(canonical({ crv: key.crv, kty: key.kty, x: key.x })))).slice(0, 16);
}

export async function makeKeys(): Promise<{ publicKey: PublicKey; privateKey: JsonWebKey }> {
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const pub = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  return { publicKey: { kty: 'OKP', crv: 'Ed25519', x: String(pub.x) }, privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey };
}

const bodyOf = (r: RecordBody | LedgerRecord): RecordBody => ({ v: r.v, seq: r.seq, project: r.project, type: r.type, person: r.person, at: r.at, subject: r.subject, prev: r.prev });

export async function signRecord(body: RecordBody, privateKey: JsonWebKey, publicKey: PublicKey): Promise<LedgerRecord> {
  const key = await crypto.subtle.importKey('jwk', privateKey, { name: 'Ed25519' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, key, utf8(DOMAIN + canonical(bodyOf(body))));
  return { ...bodyOf(body), key: await fingerprint(publicKey), sig: b64(sig) };
}

export async function signHead(last: LedgerRecord, privateKey: JsonWebKey): Promise<LedgerHead> {
  const head = { project: last.project, seq: last.seq, hash: await hashOf(last) };
  const key = await crypto.subtle.importKey('jwk', privateKey, { name: 'Ed25519' }, false, ['sign']);
  return { ...head, sig: b64(await crypto.subtle.sign({ name: 'Ed25519' }, key, utf8(HEAD_DOMAIN + canonical(head)))) };
}

const shapeOk = (r: unknown): r is LedgerRecord => {
  if (!isObj(r) || r.v !== 1 || !Number.isInteger(r.seq) || typeof r.project !== 'string' || typeof r.person !== 'string' || typeof r.at !== 'string') return false;
  if (!RECORD_TYPES.includes(r.type as RecordType) || !(r.prev === null || typeof r.prev === 'string') || typeof r.sig !== 'string' || typeof r.key !== 'string') return false;
  const s = r.subject;
  if (!isObj(s) || typeof s.id !== 'string' || typeof s.hash !== 'string' || !Number.isInteger(s.version)) return false;
  return s.components === undefined || (Array.isArray(s.components) && s.components.every((c) => isObj(c) && typeof c.id === 'string' && HASH_RE.test(asText(c.hash))));
};

export interface LedgerProblem { seq: number | null; code: 'ledger_shape' | 'ledger_signature' | 'ledger_chain' | 'ledger_project' | 'ledger_key' | 'ledger_head'; message: string }

/**
 * Verifies the records of one project: shape, signature, no gap, one chain, and the signed end. Only `good` records
 * count as evidence. Offline, nobody can see that records AND end are both old: "aha ledger pull" shows that.
 */
export async function verifyLedger(records: unknown[], publicKey: unknown, project: string | undefined, head: unknown): Promise<{ good: LedgerRecord[]; problems: LedgerProblem[] }> {
  const problems: LedgerProblem[] = [];
  const good: LedgerRecord[] = [];
  if (!records.length && head === undefined) return { good, problems };
  if (project === undefined) return { good, problems: [{ seq: null, code: 'ledger_project', message: 'aha.json does not name the project of this ledger.' }] };
  let key: CryptoKey;
  let print: string;
  try {
    if (!isObj(publicKey) || publicKey.kty !== 'OKP' || publicKey.crv !== 'Ed25519' || typeof publicKey.x !== 'string') throw new Error('bad key');
    const k: PublicKey = { kty: 'OKP', crv: 'Ed25519', x: publicKey.x };
    print = await fingerprint(k);
    key = await crypto.subtle.importKey('jwk', k as unknown as JsonWebKey, { name: 'Ed25519' }, false, ['verify']);
  } catch {
    return { good, problems: [{ seq: null, code: 'ledger_key', message: 'The public key of the ledger is absent or wrong. Run "aha ledger pull".' }] };
  }
  const formed = records.filter(shapeOk).sort((a, b) => a.seq - b.seq);
  if (formed.length !== records.length) problems.push({ seq: null, code: 'ledger_shape', message: 'A ledger record has a bad form.' });
  let prev: string | null = null;
  let next = 1;
  for (const r of formed) {
    let ok = false;
    try {
      ok = r.key === print && (await crypto.subtle.verify({ name: 'Ed25519' }, key, unb64(r.sig), utf8(DOMAIN + canonical(bodyOf(r)))));
    } catch { /* a bad signature text is a bad signature */ }
    if (!ok) {
      problems.push({ seq: r.seq, code: 'ledger_signature', message: `Ledger record ${r.seq} is not signed by the server. No person made it.` });
      continue;
    }
    if (r.project !== project) {
      problems.push({ seq: r.seq, code: 'ledger_project', message: `Ledger record ${r.seq} is from the project ${r.project}.` });
      continue;
    }
    if (r.seq !== next || r.prev !== prev) problems.push({ seq: r.seq, code: 'ledger_chain', message: `Ledger record ${r.seq} does not follow the record before it. A record is absent. Run "aha ledger pull".` });
    good.push(r);
    prev = await hashOf(r);
    next = r.seq + 1;
  }
  let ended = false;
  try {
    const h = head as LedgerHead;
    ended = isObj(head) && h.project === project && h.seq === next - 1 && h.hash === prev && (await crypto.subtle.verify({ name: 'Ed25519' }, key, unb64(asText(h.sig)), utf8(HEAD_DOMAIN + canonical({ project: h.project, seq: h.seq, hash: h.hash }))));
  } catch { /* a bad form is a bad end */ }
  if (!ended) problems.push({ seq: null, code: 'ledger_head', message: 'The newest ledger record is not the signed end of the ledger. A record is absent. Run "aha ledger pull".' });
  return { good, problems };
}

export type Evidence = { state: 'none' } | { state: 'void'; record: LedgerRecord } | { state: 'valid'; record: LedgerRecord };

/**
 * What the ledger says about one component and one content hash. The newest decision about this hash counts, thus a
 * later refusal, or a later request for changes, ends an earlier review. `void` = a person reviewed other content of this component (R7).
 */
export function evidenceFor(records: LedgerRecord[], component: string, hash: string, type: 'review' | 'authorship'): Evidence {
  let state: Evidence = { state: 'none' };
  let other: LedgerRecord | null = null;
  for (const r of [...records].sort((a, b) => a.seq - b.seq)) {
    const c = r.subject.components?.find((x) => x.id === component);
    if (!c) continue;
    if (r.type === type && c.hash === hash) state = { state: 'valid', record: r };
    else if ((r.type === 'review_refused' || r.type === 'review_changes') && c.hash === hash) state = { state: 'none' };
    else if (r.type === type) other = r;
  }
  return state.state === 'none' && other ? { state: 'void', record: other } : state;
}
