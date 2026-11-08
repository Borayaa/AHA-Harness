#!/usr/bin/env node
// Loads work into the agent hub (POST /v1/import: idempotent, by ext — re-running changes nothing).
//
//   node web/agent/scripts/seed.mjs --flows web/briefing/public/data.js [--ranks dump.tsv --ste ste.json]
//                                   [--linear issues.json] [--url https://agent.blacksnake.my.id] [--space main]
//                                   [--secrets .secrets/dev.env] [--dry-run]
//
// Token (never printed, never on a command line): env AGENT_HUB_TOKEN, else env BRIEFING_PASSWORD, else
// that name in the --secrets file (default .secrets/dev.env). --dry-run builds and counts, sends nothing.
// --ranks / --ste: the ranked list's sources (rank + short STE sentence per "slug|title"); without them
// an improvement's title is its original title and its rank the order found.
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { chunks, flowItems, linearItems } from './seed-lib.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const dry = args.includes('--dry-run');
const url = (opt('url', 'https://agent.blacksnake.my.id') ?? '').replace(/\/$/, '');
const space = opt('space', 'main');
if (!/^https:\/\/[a-z0-9.-]+$|^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) throw new Error('--url must be https://<host> or http://127.0.0.1:<port>');
if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(space)) throw new Error('bad --space');

const all = [];
let masks = 0;
const flowsPath = opt('flows');
if (flowsPath) {
  const ctx = { window: {} };
  runInNewContext(readFileSync(flowsPath, 'utf8'), ctx, { timeout: 5000 });
  const flows = ctx.window.BRIEFING?.flows;
  if (!flows) throw new Error(`${flowsPath} has no window.BRIEFING.flows`);
  const ranks = new Map();
  const ranksPath = opt('ranks');
  const ste = opt('ste') ? JSON.parse(readFileSync(opt('ste'), 'utf8')) : {};
  if (ranksPath) {
    for (const line of readFileSync(ranksPath, 'utf8').split('\n')) {
      const [rank, key] = line.split('\t');
      if (/^\d+$/.test(rank ?? '') && key) ranks.set(key, { rank: Number(rank), sentence: ste[key] ?? key.split('|').slice(1).join('|') });
    }
  }
  const r = flowItems(flows, ranks);
  all.push(...r.items);
  masks += r.masks;
  const imp = r.items.filter((i) => i.kind === 'improvement').length;
  console.log(`flows: ${imp} improvements, ${r.items.length - imp} bugs${ranksPath ? `, ${ranks.size} ranks` : ''}`);
}
const linearPath = opt('linear');
if (linearPath) {
  const r = linearItems(JSON.parse(readFileSync(linearPath, 'utf8')));
  all.push(...r.items);
  masks += r.masks;
  console.log(`linear: ${r.items.length} issues`);
}
if (!all.length) throw new Error('nothing to import: pass --flows and / or --linear');
const dup = all.length - new Set(all.map((i) => i.ext)).size;
if (dup) throw new Error(`${dup} duplicate ext keys`);
console.log(`masked ${masks} phone / e-mail / secret-looking strings`);
if (dry) {
  console.log(`dry run: ${all.length} items in ${chunks(all).length} calls, nothing sent`);
  process.exit(0);
}

function token() {
  for (const k of ['AGENT_HUB_TOKEN', 'BRIEFING_PASSWORD']) if (process.env[k]) return process.env[k];
  const file = opt('secrets', '.secrets/dev.env');
  if (file && existsSync(file)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    for (const k of ['AGENT_HUB_TOKEN', 'BRIEFING_PASSWORD']) {
      const hit = lines.filter((l) => l.startsWith(`${k}=`)).pop();
      if (hit) return hit.slice(k.length + 1).trim();
    }
  }
  throw new Error('no token: set AGENT_HUB_TOKEN (or BRIEFING_PASSWORD), or pass --secrets <file>');
}
const auth = `Bearer ${token()}`;
const base = space === 'main' ? url : `${url}/s/${space}`;
const total = { created: 0, updated: 0, unchanged: 0, unresolved: [] };
// Two passes: the second resolves parent / blocker links that pointed at items of a later call.
for (const pass of [1, 2]) {
  for (const part of chunks(all, 200)) {
    const res = await fetch(`${base}/v1/import`, { method: 'POST', headers: { authorization: auth, 'x-agent': 'seed', 'content-type': 'application/json' }, body: JSON.stringify({ items: part }) });
    const out = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`import failed: HTTP ${res.status} ${JSON.stringify(out)?.slice(0, 300)}`);
    if (pass === 1) for (const k of ['created', 'updated', 'unchanged']) total[k] += out[k];
    else total.unresolved.push(...out.unresolved);
  }
}
console.log(`imported: ${total.created} created, ${total.updated} updated, ${total.unchanged} unchanged; unresolved links: ${total.unresolved.length}`);
for (const u of total.unresolved.slice(0, 20)) console.log(`  unresolved ${u}`);
const stats = await (await fetch(`${base}/v1/stats`, { headers: { authorization: auth } })).json();
console.log(`hub now: ${stats.items} items, ${stats.open} open, by kind ${JSON.stringify(stats.by_kind)}`);
