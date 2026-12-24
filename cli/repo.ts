// What `aha` reads from and writes to the repository of the project.
//   components/<id>/component.json   one record for each component (A4)
//   aha/ledger/<seq>.json            the signed records, written by "aha ledger pull"
//   aha/ledger-key.json              the public key of the server
//   aha.json                         {"project": "<hub project>"}
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { contentHash, isObj, safePath } from '../src/aha/canon.ts';
import { checkRegistry, ID_RE, type ComponentRecord, type Problem } from '../src/aha/component.ts';
import { fingerprint, verifyLedger, type LedgerProblem, type LedgerRecord, type PublicKey } from '../src/aha/ledger.ts';

export class UserError extends Error {}

/** The folder that holds aha.json, else the git root, else a clear error. */
export function findRoot(cwd: string): string {
  for (const mark of ['aha.json', '.git']) {
    for (let d = resolve(cwd); ; d = dirname(d)) {
      if (existsSync(join(d, mark))) return d;
      if (dirname(d) === d) break;
    }
  }
  throw new UserError('This folder is not in a repository. Go into a repository first.');
}

export class Repo {
  readonly root: string;
  constructor(cwd: string) {
    this.root = realpathSync(findRoot(cwd));
  }

  config(): { project?: string } {
    const v = this.json('aha.json');
    if (v === undefined) return {};
    if (!isObj(v) || (v.project !== undefined && typeof v.project !== 'string')) throw new UserError('aha.json must be {"project": "<name>"}.');
    return { project: v.project as string | undefined };
  }

  /** The bytes of a normal file inside the repository, or null. A link is refused: its content is somewhere else. */
  bytes(path: string): Uint8Array | null {
    if (!safePath(path)) return null;
    const full = join(this.root, path);
    try {
      if (!lstatSync(full).isFile()) return null;
      const real = realpathSync(full);
      if (real !== full || !real.startsWith(this.root + sep)) return null;
      return readFileSync(full);
    } catch {
      return null;
    }
  }

  /** A JSON file; undefined when it does not exist. */
  json(path: string): unknown {
    const b = this.bytes(path);
    if (!b) return undefined;
    try {
      return JSON.parse(new TextDecoder().decode(b));
    } catch {
      throw new UserError(`${path} is not valid JSON.`);
    }
  }

  write(path: string, value: unknown): void {
    if (!safePath(path)) throw new UserError(`bad path: ${path}`);
    const full = join(this.root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
  }

  /** A path that the user typed (relative to where the user is) → relative to the root. */
  toRoot(cwd: string, typed: string): string {
    return relative(this.root, resolve(realpathSync(cwd), typed)).split(sep).join('/');
  }

  private list(dir: string): string[] {
    const full = join(this.root, dir);
    return existsSync(full) ? readdirSync(full).sort() : [];
  }

  /** Every record, as it is in git (not checked yet). The folder name must be the ID. */
  components(): { records: unknown[]; problems: Problem[] } {
    const records: unknown[] = [];
    const problems: Problem[] = [];
    for (const dir of this.list('components')) {
      if (!lstatSync(join(this.root, 'components', dir)).isDirectory()) continue;
      let v: unknown;
      try {
        v = this.json(`components/${dir}/component.json`);
      } catch {
        problems.push({ component: dir, code: 'bad_json', message: 'component.json is not valid JSON.' });
        continue;
      }
      if (v === undefined) problems.push({ component: dir, code: 'no_file', message: 'component.json is absent.' });
      else {
        if (!isObj(v) || v.id !== dir) problems.push({ component: dir, code: 'wrong_folder', message: 'The ID is not the name of the folder.' });
        records.push(v);
      }
    }
    return { records, problems };
  }

  component(id: string): ComponentRecord {
    const v = ID_RE.test(id) ? this.json(`components/${id}/component.json`) : undefined;
    if (v === undefined) throw new UserError(`There is no component "${id}". Run "aha component find" to see all.`);
    return v as ComponentRecord;
  }

  /** The content hash of files now; null when one is absent. */
  async hash(files: unknown): Promise<string | null> {
    if (!Array.isArray(files) || !files.length) return null;
    const out: { path: string; content: Uint8Array }[] = [];
    for (const path of files as string[]) {
      const content = this.bytes(path);
      if (!content) return null;
      out.push({ path, content });
    }
    return contentHash(out);
  }

  key(): PublicKey | undefined {
    return this.json('aha/ledger-key.json') as PublicKey | undefined;
  }

  async ledger(project?: string): Promise<{ good: LedgerRecord[]; problems: LedgerProblem[] }> {
    const records = this.list('aha/ledger').filter((f) => f.endsWith('.json')).map((f) => this.json(`aha/ledger/${f}`));
    return verifyLedger(records, this.key(), project);
  }

  /** The check of the full registry against the files and the ledger, offline. */
  async check(project?: string): Promise<{ records: unknown[]; ledger: LedgerRecord[]; key: string | null; problems: { component: string | null; code: string; message: string }[] }> {
    const { records, problems } = this.components();
    const ledger = await this.ledger(project);
    const actual = new Map<string, string | null>();
    for (const r of records) if (isObj(r)) actual.set(String(r.id), await this.hash(r.files));
    const key = this.key();
    return {
      records,
      ledger: ledger.good,
      key: key && ledger.good.length ? await fingerprint(key) : null,
      problems: [...ledger.problems.map((p) => ({ component: null, code: p.code, message: p.message })), ...problems, ...checkRegistry(records, ledger.good, actual)],
    };
  }
}
