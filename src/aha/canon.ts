// Canonical JSON and hashes, shared by the Worker, the command `aha` and the tests. Same input, same bytes, everywhere.

/** JSON with sorted keys and no spaces. Refuses what JSON would drop without a word (undefined, NaN, functions). */
export function canonical(v: unknown): string {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('canonical: a number is not finite');
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  throw new Error(`canonical: ${typeof v} is not JSON`);
}

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
export const hex = (b: ArrayBuffer | Uint8Array): string => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

/** `sha256:<64 hex>` of a text (as UTF-8) or of bytes. */
export async function sha256(data: string | Uint8Array): Promise<string> {
  return `sha256:${hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? utf8(data) : data))}`;
}
export const HASH_RE = /^sha256:[0-9a-f]{64}$/;

/** The hash of any JSON value. */
export const hashOf = (v: unknown): Promise<string> => sha256(canonical(v));

/** What a component says about itself. A person reads it together with the code, so the hash covers it. */
export interface Card { name: string; purpose: string; interface: string; domains: string[] }

/** The content hash of a component: its card, and every path with the hash of its bytes. The order does not matter. */
export async function contentHash(card: Card, files: { path: string; content: string | Uint8Array }[]): Promise<string> {
  return cardHash(card, await Promise.all(files.map(async (f) => [f.path, await sha256(f.content)] as [string, string])));
}
/** The same hash from the hashes of the files, for a server that does not have the files. */
export async function cardHash(card: Card, files: [path: string, sha256: string][]): Promise<string> {
  const rows = [...files].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return hashOf({ card: { name: card.name, purpose: card.purpose, interface: card.interface, domains: [...card.domains].sort() }, files: rows });
}

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The value when it is a text, else an empty text. String() can crash on a hostile object. */
export const asText = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A path inside the repository: relative, with `/`, and no way out. */
export function safePath(p: unknown): p is string {
  // eslint-disable-next-line no-control-regex -- a control character in a path is refused on purpose
  if (typeof p !== 'string' || !p || p.length > 300 || /[\x00-\x1f\x7f\\]/.test(p) || p.startsWith('/') || /^[A-Za-z]:/.test(p)) return false;
  return p.split('/').every((s) => s !== '' && s !== '.' && s !== '..' && s !== '.git');
}
