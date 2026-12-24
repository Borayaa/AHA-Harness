// Proves that the tests of the important requirements can fail (AGENTS.md rule 4). For each entry it copies the
// repository to a temporary folder, breaks one line, and runs the tests of that requirement. They must fail.
// Run: npm run prove [-- R6]
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** [requirement, file, exact text (one time in the file), the broken text] */
const BREAKS = [
  ['R6', 'src/aha/component.ts', "else if (e.state === 'none') bad(", "else if (e.state === 'none') void ("],
  ['R6', 'src/aha/ledger.ts', 'ok = r.key === print && ', 'ok = true || '],
  ['R7', 'src/aha/component.ts', "if (e.state === 'void') bad(", "if (e.state === 'void') void ("],
  ['R7', 'src/aha/component.ts', "} else if (r.hash !== hash) bad(", "} else if (r.hash !== hash) void ("],
  ['R6', 'src/aha/ledger.ts', 'if (r.project !== project)', 'if (false)'],
  ['R6', 'src/aha/ledger.ts', 'if (!ended) problems.push', 'if (false) problems.push'],
  ['R13', 'src/aha/store.ts', "if (p.state !== 'approved' || !record) refuse(", "if (false) refuse("],
  ['R25', 'src/aha/store.ts', 'if (p.hash !== hash) refuse(', 'if (false) refuse('],
  ['R25', 'src/aha/store.ts', 'if (p.version !== b.version || p.hash !== b.hash) refuse(', 'if (false) refuse('],
  ['R28', 'src/aha/store.ts', 'if (!req.key || s.key_hash !== req.key || !(Number(s.key_until) > this.now())) refuse(', 'if (false) refuse('],
  ['R28', 'src/aha/web.ts', "if (write && request.headers.get('origin') !== url.origin)", 'if (false)'],
  ['R28', 'src/aha/web.ts', "p.length >= MIN_PASSWORD && p !== (env.AGENT_HUB_TOKEN ?? '')", 'p.length >= 0'],
  ['R28', 'src/gate.ts', "if (agent?.startsWith('person:'))", 'if (false)'],
  ['R28', 'cli/hub.ts', 'if (c.io.env.CLAUDECODE !== undefined)', 'if (false)'],
  ['R31', 'src/aha/component.ts', "r.class === 'human_written' ? 'authorship' : 'review'", "r.class === 'human_written' ? 'review' : 'review'"],
];

const root = fileURLToPath(new URL('..', import.meta.url));
const only = process.argv[2];
let bad = 0;
// The tests must pass before a break can prove anything.
if (spawnSync(join(root, 'node_modules/.bin/vitest'), ['run'], { cwd: root }).status !== 0) throw new Error('The tests fail without a break. Repair them first.');
for (const [id, file, from, to] of BREAKS) {
  if (only && only !== id) continue;
  const dir = mkdtempSync(join(tmpdir(), 'aha-prove-'));
  try {
    cpSync(root, dir, { recursive: true, filter: (p) => !/[\\/](node_modules|\.git|\.wrangler)([\\/]|$)/.test(p.slice(root.length - 1)) });
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
    const text = readFileSync(join(dir, file), 'utf8');
    if (text.split(from).length !== 2) throw new Error(`${id}: the text to break is not one time in ${file}: ${from}`);
    writeFileSync(join(dir, file), text.replace(from, () => to));
    const r = spawnSync(join(root, 'node_modules/.bin/vitest'), ['run', '-t', `\\b${id}\\b`], { cwd: dir, encoding: 'utf8' });
    const failed = r.status !== 0 && /\d+ failed/.test(r.stdout);
    if (!failed) bad++;
    console.log(`${failed ? 'ok  ' : 'BAD '} ${id}: ${file}: ${from.slice(0, 60)} → the tests ${failed ? 'fail, as they must' : 'did NOT fail'}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
process.exitCode = bad ? 1 : 0;
