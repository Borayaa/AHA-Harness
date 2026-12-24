// Proves that the tests of the important requirements can fail (AGENTS.md rule 4). For each entry it copies the
// repository to a temporary folder, breaks one line, and runs the tests of that requirement. They must fail.
// Run: npm run prove [-- R6]
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** [requirement, file, exact text (one time in the file), the broken text] */
const BREAKS = [
  ['R6', 'src/aha/component.ts', "else if (e.state === 'none') bad(", "else if (e.state === 'none') void ("],
  ['R6', 'src/aha/ledger.ts', 'ok = r.key === print && ', 'ok = true || '],
  ['R7', 'src/aha/component.ts', "if (e.state === 'void') bad(", "if (e.state === 'void') void ("],
  ['R7', 'src/aha/component.ts', "message);\n    if (r.hash !== hash) bad(", "message);\n    if (r.hash !== hash) void ("],
  ['R8', 'src/aha/component.ts', "for (const p of checkSource(r.source, now)) bad(", "for (const p of checkSource(r.source, now)) void ("],
  ['R6', 'src/aha/ledger.ts', 'if (r.project !== project)', 'if (false)'],
  ['R6', 'src/aha/ledger.ts', 'if (!ended) problems.push', 'if (false) problems.push'],
  ['R13', 'src/aha/store.ts', "if (p.state !== 'approved' || !record) refuse(", "if (false) refuse("],
  ['R25', 'src/aha/store.ts', 'if (p.hash !== hash) refuse(', 'if (false) refuse('],
  ['R25', 'src/aha/store.ts', "if (changed.length) refuse(409, 'component_changed', `After", "if (false) refuse(409, 'component_changed', `After"],
  ['R25', 'src/aha/store.ts', "if (changed.length) refuse(409, 'component_changed', `These", "if (false) refuse(409, 'component_changed', `These"],
  ['R13', 'src/aha/store.ts', "|| !record) refuse(", ') refuse('],
  ['R28', 'src/aha/web.ts', "script-src ${origin}/app/static/", "script-src * 'unsafe-inline'"],
  ['R28', 'src/aha/store.ts', "if (p.state !== 'waiting') refuse(", 'if (false) refuse('],
  ['R25', 'src/aha/store.ts', 'if (p.version !== b.version || p.hash !== b.hash) refuse(', 'if (false) refuse('],
  ['R26', 'src/aha/reviews.ts', 'if (left.length) refuse(', 'if (false) refuse('],
  ['R26', 'src/aha/reviews.ts', '!authorship && lines > MAX_LINES', 'false'],
  ['R26', 'src/aha/reviews.ts', 'if (moved.length) refuse(', 'if (false) refuse('],
  ['R26', 'src/aha/reviews.ts', 'if (data.files.length === before) refuse(', 'if (false) refuse('],
  ['R31', 'src/aha/reviews.ts', "(r.type === 'review' && !authorship)", "r.type === 'review'"],
  ['R31', 'src/aha/reviews.ts', "decision === 'approve' ? (r.authorship === 1 ? 'authorship' : 'review')", "decision === 'approve' ? (r.authorship === 1 ? 'authorship' : 'authorship')"],
  ['R28', 'src/aha/store.ts', 'if (!req.key || s.key_hash !== req.key || !(Number(s.key_until) > this.now())) refuse(', 'if (false) refuse('],
  ['R28', 'src/aha/web.ts', "if (write && request.headers.get('origin') !== url.origin)", 'if (false)'],
  ['R28', 'src/aha/web.ts', "p.length >= MIN_PASSWORD && p !== (env.AGENT_HUB_TOKEN ?? '')", 'p.length >= 0'],
  ['R28', 'src/gate.ts', "if (agent && /^(person:|aha$)/i.test(agent))", 'if (false)'],
  ['R28', 'cli/hub.ts', 'if (c.io.env.CLAUDECODE !== undefined)', 'if (false)'],
  ['R4', 'src/aha/grade.ts', "grade: { ...record.grade, status: 'ungraded' }", "grade: { ...record.grade }"],
  ['R31', 'src/aha/component.ts', "r.class === 'human_written' ? 'authorship' : 'review'", "r.class === 'human_written' ? 'review' : 'review'"],
];

const root = fileURLToPath(new URL('..', import.meta.url));
const vitest = join(root, 'node_modules/.bin/vitest');
/** One vitest run with one worker, so that several can run at the same time. */
/** The tests without a browser: faster, and enough for every break above. */
const FILES = readdirSync(join(root, 'test')).filter((f) => /^aha-.*\.test\.ts$/.test(f) && f !== 'aha-app.test.ts').map((f) => `test/${f}`);
const test = (cwd, args) => new Promise((done) => {
  const p = spawn(vitest, ['run', '--maxWorkers=1', ...args], { cwd });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.resume();
  p.on('close', (code) => done({ code, out }));
});

async function prove([id, file, from, to]) {
  const dir = mkdtempSync(join(tmpdir(), 'aha-prove-'));
  try {
    cpSync(root, dir, { recursive: true, filter: (p) => !/[\\/](node_modules|\.git|\.wrangler)([\\/]|$)/.test(p.slice(root.length - 1)) });
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
    const text = readFileSync(join(dir, file), 'utf8');
    if (text.split(from).length !== 2) return `BAD  ${id}: the text to break is not one time in ${file}: ${from}`;
    writeFileSync(join(dir, file), text.replace(from, () => to));
    const r = await test(dir, [...FILES, '-t', `\\b${id}\\b`]);
    const failed = r.code !== 0 && /\d+ failed/.test(r.out);
    return `${failed ? 'ok  ' : 'BAD '} ${id}: ${file}: ${from.slice(0, 60)} → the tests ${failed ? 'fail, as they must' : 'did NOT fail'}`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const only = process.argv[2];
const todo = BREAKS.filter(([id]) => !only || only === id);
// The tests must pass before a break can prove anything.
if ((await test(root, FILES)).code !== 0) throw new Error('The tests fail without a break. Repair them first.');
let bad = 0;
await Promise.all(Array.from({ length: Math.max(1, Math.min(8, availableParallelism())) }, async () => {
  for (let next = todo.shift(); next; next = todo.shift()) {
    const line = await prove(next);
    if (line.startsWith('BAD')) bad++;
    console.log(line);
  }
}));
process.exitCode = bad ? 1 : 0;
