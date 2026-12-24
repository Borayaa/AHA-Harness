// The command `aha`: one step of the AHA flow for each call. Every command accepts --json.
// Exit codes: 0 passed or approved, 1 a check failed or the server refused, 2 wrong use or no connection,
// 3 changes asked, 4 refused by the person, 5 still waiting.
import { parseArgs } from 'node:util';
import { CLASSES, checkForm, findComponents, ID_RE, scoreOf, type ComponentRecord, type SourceClass } from '../src/aha/component.ts';
import { visible } from '../app/text.js';
import { FLOW } from './flow.ts';
import { report } from './report.ts';
import { readFileSync } from 'node:fs';
import { gradeComponent, readRubric } from '../src/aha/grade.ts';
import { collect } from './evidence.ts';
import { claudeGrader, MODEL } from './grader.ts';
import { checkSource } from '../src/aha/source.ts';
import { Repo, UserError } from './repo.ts';
import { EXIT, list, need, text, type Command, type Io, type Result } from './types.ts';

export const HELP = `aha — the accountable flow

  aha check                         check the registry and the ledger (offline)
  aha component new <id> --name … --purpose … --interface … --file <path> [--file …] [--domain <word> …]
  aha component new <id> --class open_source --repo <owner/name> [--npm <package>] --version <exact> --quality "<what you saw>" …
                                    collects stars, licence, release, downloads and advisories, and refuses a weak one (R8)
                                    --source <file> gives the evidence from a JSON file
  aha component show <id>
  aha component hash <id> [--write]  the content hash of the files now
  aha component grade <id> [--again]   a model gives the score inside the band; needs ANTHROPIC_API_KEY
  aha component find [<text>] [--file <path>] [--domain <word>]   who owns what
  aha plan new <id> --spec <file> [--title …]
  aha plan check <id>               check aha/plans/<id>.json (offline)
  aha plan submit <id> [--note …] [--wait]
  aha plan status <id> [--version <n>] [--wait]
  aha build start <plan>            needs the approval of a person; makes one hub task for each system
  aha review submit <component> [<component> …] --tests "<command>: <result>" [--id <id>] [--note …] [--wait]
  aha review submit <component> --authorship    ask the person to confirm that they wrote it
  aha review status <id> [--wait]
  aha report [<plan>]               who answers for each line; with a plan also its tasks and the "Done when" checks
  aha ledger pull                   write the signed records of the server to git

For the person (a decision asks for your password on your own terminal):
  aha inbox                         what waits for you
  aha show <id>
  aha open [<id>] [--kind review]   the address in the app
  aha approve <plan> [--resolve]    --resolve also closes your open comments (a review: only in the app)
  aha changes <id> "<comment>"
  aha refuse <id> "<comment>"

Options: --project <name> · --url <address> · --agent <name> (or AHA_AGENT) · --timeout <seconds, 240 at most>
The hub password comes from the env var AGENT_HUB_TOKEN.

Each command accepts --json. Exit codes: 0 passed or approved, 1 check failed or refused by the server,
2 wrong use or no connection, 3 changes asked, 4 refused by the person, 5 still waiting.
`;

const OPTIONS = {
  json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, write: { type: 'boolean' }, again: { type: 'boolean' },
  name: { type: 'string' }, purpose: { type: 'string' }, interface: { type: 'string' }, class: { type: 'string' },
  spec: { type: 'string' }, title: { type: 'string' }, note: { type: 'string' }, wait: { type: 'boolean' }, timeout: { type: 'string' }, version: { type: 'string' }, tests: { type: 'string' }, authorship: { type: 'boolean' }, id: { type: 'string' }, kind: { type: 'string' }, resolve: { type: 'boolean' },
  project: { type: 'string' }, url: { type: 'string' }, agent: { type: 'string' }, 'accept-key': { type: 'string' }, replace: { type: 'boolean' },
  repo: { type: 'string' }, npm: { type: 'string' }, quality: { type: 'string' }, source: { type: 'string' },
  file: { type: 'string', multiple: true }, domain: { type: 'string', multiple: true },
} as const;

const line = (r: ComponentRecord): string => `${r.id}\t${r.class}\t${r.score}${r.grade.status === 'ungraded' ? ' (ungraded)' : ''}\towner: ${r.owner ?? '-'}\t${r.name}`;

/** The rubric comes from these guides of the harness, not from the project: an agent there cannot change it. */
const GUIDES = ['06-code', '07-code-architecture', '08-clean-code'];
const read = (u: URL) => readFileSync(u, 'utf8');

const check: Command = async ({ repo }) => {
  const r = await repo.check(repo.config().project);
  const ok = !r.problems.length;
  return {
    code: ok ? EXIT.ok : EXIT.failed,
    json: { ok, project: repo.config().project ?? null, root: repo.root, components: r.records.length, ledger_records: r.ledger.length, ledger_key: r.key, problems: r.problems },
    text: `${r.problems.map((p) => `FAIL ${p.component ?? 'ledger'}: ${p.message} [${p.code}]\n`).join('')}${ok ? 'OK' : 'FAIL'}: ${r.records.length} components, ${r.ledger.length} ledger records, ${r.problems.length} problems. Project: ${repo.config().project ?? '-'}. Folder: ${repo.root}.${r.key ? ` Ledger key: ${r.key}.` : ''}`,
  };
};

const component: Command = async (c) => {
  const [sub, id] = c.args;
  const { repo } = c;
  if (sub === 'new') {
    const cid = need(id, 'The ID');
    if (!ID_RE.test(cid)) throw new UserError('ID = a-z 0-9 -, 60 characters at most.');
    if (repo.bytes(`components/${cid}/component.json`)) throw new UserError(`The component "${cid}" exists already.`);
    const cls = (text(c, 'class') ?? 'ai_generated') as SourceClass;
    if (!CLASSES.includes(cls)) throw new UserError(`--class must be one of ${CLASSES.join(', ')}.`);
    // Nobody can start with a class that only a person can give: the record starts low, and the ledger lifts it.
    if (cls === 'human_written' || cls === 'human_reviewed') throw new UserError(`Only a person gives the class ${cls}. Make the component without --class. Then a person reads it.`);
    const files = list(c, 'file').map((f) => repo.toRoot(c.io.cwd, f)).sort();
    const card = { name: need(text(c, 'name'), '--name'), purpose: need(text(c, 'purpose'), '--purpose'), interface: need(text(c, 'interface'), '--interface'), domains: list(c, 'domain') };
    if (cls === 'open_source' && files.length) throw new UserError('An open-source component has no files here. Leave out --file. A copy in this repository is agent code: make it without --class.');
    const hash = await repo.hash(card, files);
    if (!hash || (!files.length && cls !== 'open_source')) throw new UserError('Give one --file or more. Each must be a normal file in this repository.');
    const record: ComponentRecord = {
      id: cid, name: card.name, purpose: card.purpose, interface: card.interface,
      class: cls, score: scoreOf(cls, 0), hash, owner: null, domains: card.domains, files, grade: { status: 'ungraded' },
    };
    if (cls === 'open_source') {
      const file = text(c, 'source');
      record.source = file ? (repo.json(repo.toRoot(c.io.cwd, file)) as Record<string, unknown>) : { ...(await collect(c.io.fetch, c.io.now(), { repo: need(text(c, 'repo'), '--repo'), npm: text(c, 'npm') ?? null, version: need(text(c, 'version'), '--version'), quality: need(text(c, 'quality'), '--quality') })) };
    }
    // R8: a component below a threshold does not enter the registry.
    const problems = [...checkForm(record), ...(cls === 'open_source' ? checkSource(record.source, c.io.now()) : [])];
    if (problems.length) return { code: EXIT.failed, json: { ok: false, problems, ...(record.source ? { source: record.source } : {}) }, text: problems.map((p) => p.message).join('\n') };
    repo.write(`components/${cid}/component.json`, record);
    return { code: EXIT.ok, json: record, text: `Made components/${cid}/component.json (${cls}, score ${record.score}).` };
  }
  if (sub === 'show') {
    const r = repo.component(need(id, 'The ID'));
    const all = await repo.check(repo.config().project);
    const problems = all.problems.filter((p) => p.component === r.id);
    return { code: EXIT.ok, json: { ...r, problems }, text: `${JSON.stringify(r, null, 2)}\n${problems.length ? problems.map((p) => `PROBLEM: ${p.message}`).join('\n') : 'The record is valid.'}` };
  }
  if (sub === 'hash') {
    const r = repo.component(need(id, 'The ID'));
    const hash = await repo.hash(r, r.files);
    if (!hash) return { code: EXIT.failed, json: { ok: false, error: 'file_missing' }, text: 'A file of the component does not exist, or it is not a normal file.' };
    if (c.opt.write && hash !== r.hash) repo.write(`components/${r.id}/component.json`, { ...r, hash, grade: { ...r.grade, status: 'ungraded' } }); // the grade was for the old content
    return { code: EXIT.ok, json: { id: r.id, hash, recorded: r.hash, changed: hash !== r.hash, written: !!c.opt.write && hash !== r.hash }, text: `${hash}${hash === r.hash ? '' : c.opt.write ? ' (written)' : ' (the record has an old hash; add --write)'}` };
  }
  if (sub === 'grade') {
    const r = repo.component(need(id, 'The ID'));
    if ((await repo.hash(r, r.files)) !== r.hash) throw new UserError('The hash in the record is old. Run "aha component hash --write" first.');
    if (!r.files.length) throw new UserError('This component has no files here. Nothing can be graded.');
    const key = c.io.env.ANTHROPIC_API_KEY;
    if (!key) throw new UserError('The env var ANTHROPIC_API_KEY is not set. The grader needs it.');
    const guides = GUIDES.map((name) => ({ name, text: read(new URL(`../docs/guides/${name}.md`, import.meta.url)) }));
    const rubric = await readRubric(guides);
    // The same content, rubric and model again would only give another random number.
    if (r.grade.status === 'graded' && r.grade.rubric === rubric.version && r.grade.model === MODEL && r.grade.hash === r.hash && !c.opt.again) return { code: EXIT.ok, json: { ...r, error: null }, text: `${line(r)}\nThe component has a grade for this content. Use --again to repeat it.` };
    const files = r.files.map((path) => ({ path, content: new TextDecoder().decode(repo.bytes(path)!) }));
    const { record: graded, error, reasons } = await gradeComponent({ record: r, files, rubric }, claudeGrader(c.io.fetch, key), c.io.now());
    // The model can take minutes. Another command could change the record in that time: only the grade is ours.
    const now = repo.component(r.id);
    if (now.hash !== r.hash || now.class !== r.class) throw new UserError('The component changed while the grader worked. Nothing is written. Grade it again.');
    const record = { ...now, score: graded.score, grade: graded.grade };
    repo.write(`components/${r.id}/component.json`, record);
    return { code: error ? EXIT.failed : EXIT.ok, json: { ...record, error, reasons }, text: error ? `${error} The last score stays, and the component is ungraded.\n${line(record)}` : `${line(record)}\n${rubric.criteria.map((k) => `${k.name}: ${reasons[k.id] ?? ''}`).join('\n')}` };
  }
  if (sub === 'find') {
    const all = await repo.check(repo.config().project);
    const good = all.records.filter((r) => !checkForm(r).length) as ComponentRecord[];
    const failed = new Set(all.problems.map((p) => p.component));
    const file = list(c, 'file')[0];
    const found = findComponents(good, { text: id, file: file === undefined ? undefined : repo.toRoot(c.io.cwd, file), domain: list(c, 'domain')[0] });
    return { code: found.length ? EXIT.ok : EXIT.failed, json: { components: found.map((r) => ({ ...r, valid: !failed.has(r.id) })) }, text: found.length ? `${found.map((r) => (failed.has(r.id) ? `NOT VALID (run "aha check")\t${line(r)}` : line(r))).join('\n')}\nTo ask an owner: send a hub message to "person:<owner>" (POST /v1/messages).` : 'No component agrees.' };
  }
  throw new UserError('Use: aha component new|show|hash|find|grade.');
};

const COMMANDS: Record<string, Command> = { check, component, report, ...FLOW };

export async function run(argv: string[], io: Io): Promise<number> {
  const json = argv.includes('--json');
  const print = (r: Result): number => {
    io.out((json ? JSON.stringify(r.json) : visible(r.text)) + '\n');
    return r.code;
  };
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
    } catch (e) {
      throw new UserError(`${(e as Error).message}`);
    }
    const [name, ...args] = parsed.positionals;
    if (parsed.values.help || name === undefined || name === 'help') return print({ code: name === undefined && !parsed.values.help ? EXIT.usage : EXIT.ok, json: { help: HELP }, text: HELP });
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
    if (!command) throw new UserError(`There is no command "${name}". Run "aha --help".`);
    return print(await command({ io, repo: new Repo(io.cwd), args, opt: parsed.values }));
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    if (json) io.out(JSON.stringify({ error: 'usage', message: e.message }) + '\n');
    else io.err(`${e.message}\n`);
    return EXIT.usage;
  }
}
