// The few Node functions that `aha` uses. The repository has no @types/node (no new dependency), and the Worker code
// must not see the Node types. Add a line here when the command needs one more function.
declare module 'node:fs' {
  interface Stats { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean; size: number }
  export function readFileSync(path: string): Uint8Array;
  export function readFileSync(path: string | URL, encoding: 'utf8'): string;
  export function writeFileSync(path: string, data: string): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void;
  export function existsSync(path: string): boolean;
  export function lstatSync(path: string): Stats;
  export function realpathSync(path: string): string;
  export function readdirSync(path: string): string[];
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function dirname(path: string): string;
  export function resolve(...parts: string[]): string;
  export function relative(from: string, to: string): string;
  export const sep: string;
}
declare module 'node:child_process' {
  export function spawnSync(command: string, args: string[], options: { cwd: string; encoding: 'utf8'; maxBuffer: number }): { status: number | null; stdout: string };
}
declare module 'node:util' {
  type Opt = { type: 'string' | 'boolean'; multiple?: boolean; short?: string };
  export function parseArgs(c: { args: string[]; options: Record<string, Opt>; allowPositionals: boolean; strict: boolean }): { values: Record<string, string | boolean | string[] | undefined>; positionals: string[] };
}
interface TtyIn { isTTY?: boolean; setRawMode(on: boolean): void; resume(): void; pause(): void; on(e: 'data', f: (d: Uint8Array) => void): void; off(e: 'data', f: (d: Uint8Array) => void): void }
declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  cwd(): string;
  exitCode?: number;
  stdin: TtyIn;
  stdout: { write(s: string): void; isTTY?: boolean };
  stderr: { write(s: string): void; isTTY?: boolean };
};
interface ImportMeta { url: string }
