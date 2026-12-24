// What every command of `aha` shares.
import { UserError, type Repo } from './repo.ts';

export const EXIT = { ok: 0, failed: 1, usage: 2, changes: 3, refused: 4, waiting: 5 } as const;

export interface Io {
  cwd: string;
  env: Record<string, string | undefined>;
  out(s: string): void;
  err(s: string): void;
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
  /** Reads a password from a real terminal without an echo. null = there is no terminal. */
  askPassword: ((prompt: string) => Promise<string>) | null;
  /** Asks the person on the same terminal. */
  confirm(prompt: string): Promise<boolean>;
}

/** The answer of a command: the exit code, the value for --json, and the text for a person. */
export interface Result { code: number; json: unknown; text: string }
export interface Ctx { io: Io; repo: Repo; args: string[]; opt: Record<string, string | boolean | string[] | undefined> }
export type Command = (c: Ctx) => Promise<Result>;

export const text = (c: Ctx, name: string): string | undefined => (typeof c.opt[name] === 'string' ? (c.opt[name] as string) : undefined);
export const list = (c: Ctx, name: string): string[] => (Array.isArray(c.opt[name]) ? (c.opt[name] as string[]) : []);
export const need = (v: string | undefined, what: string): string => {
  if (!v) throw new UserError(`${what} is absent. Run "aha --help".`);
  return v;
};
