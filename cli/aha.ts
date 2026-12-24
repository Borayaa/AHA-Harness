#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { run } from './main.ts';

/** Reads one line from the terminal in raw mode, so nothing shows a password. */
const ask = (prompt: string, echo: boolean): Promise<string> => new Promise((resolve, reject) => {
  const { stdin, stderr } = process;
  stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  const typed: number[] = [];
  const end = (f: () => void) => {
    stdin.off('data', read);
    stdin.setRawMode(false);
    stdin.pause();
    stderr.write('\n');
    f();
  };
  const read = (data: Uint8Array) => {
    for (const b of data) {
      if (b === 13 || b === 10) return end(() => resolve(new TextDecoder().decode(new Uint8Array(typed))));
      if (b === 3 || b === 4) return end(() => reject(new Error('stopped')));
      // One character can have more than one byte.
      if (b === 127 || b === 8) while (((typed.pop() ?? 0) & 0xc0) === 0x80);
      else if (b >= 32) {
        typed.push(b);
        if (echo) stderr.write(String.fromCharCode(b));
      }
    }
  };
  stdin.on('data', read);
});
const terminal = process.stdin.isTTY === true && process.stderr.isTTY === true;

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
  askPassword: terminal ? (p) => ask(p, false) : null,
  confirm: async (p) => terminal && (await ask(p, true)).trim() === 'yes',
}).catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.message : 'fault'}\n`);
  return 2;
});
