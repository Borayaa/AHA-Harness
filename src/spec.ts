// What GET / (JSON) and GET /v1/guide (Markdown) tell an agent. Kept next to the code it describes:
// test/agent-hub.test.ts checks that every endpoint listed here answers, and nothing answers unlisted.

export const API_VERSION = '1';

/** [method, path, what it does, parameters / body]. Paths are relative to the space root. */
export const ENDPOINTS: [string, string, string, string][] = [
  ['GET', '/', 'This index (JSON).', ''],
  ['GET', '/v1/guide', 'How to work here: the stages, the three roles, the loop of each (Markdown). Read it once.', ''],
  ['POST', '/v1/agents/register', 'Say your role (and your environment) before you take work. Integrators may register helpers (parent) down to depth 3.', '{role: coding|integrator|test, parent?, env? (local|cloud|…; else X-Env, else "cloud" for a name cloud-…, else "local")}'],
  ['POST', '/v1/agents/heartbeat', 'Say you are alive and what you do.', '{status?, doing?, item?, env?}'],
  ['GET', '/v1/agents', 'Agents seen recently, with role, env, parent, depth.', 'alive_s (900) · env'],
  ['GET', '/v1/board', 'The pipeline at a glance: count per stage, queue per role, who holds what with their env (integrators: their file scope), envs (active agents + items held per environment).', ''],
  ['GET', '/v1/items', 'List tasks, most urgent first.', 'for=coding|integrator|test (that role\'s queue) · state, kind, label, ext (comma lists; -x excludes) · open=1|0 · assignee=<name>|none · parent=<id>|none · q=<text> · since=<ms|ISO> · order=priority|id|-id|updated|created · limit≤500 (100) · cursor · fields=id,title,… · format=lines'],
  ['POST', '/v1/items', 'Create a task (stage todo). With ext: returns the existing one (existed:true).', '{title, context (required: what the coder needs), body?, kind?, priority? 0-100, labels?[], parent?, ext?, data?{}, blocked_by?[]}'],
  ['GET', '/v1/items/{ref}', 'One task (JSON). ref = 12 | #12 | an ext like linear:DEV-123.', 'include=deps,children,comments,events (default deps,children,comments)'],
  ['GET', '/v1/items/{ref}/brief', 'Everything about one task as Markdown: context, blockers, parent, history, comments. Read this before you work on it.', ''],
  ['PATCH', '/v1/items/{ref}', 'Change fields (not the stage). data merges (RFC 7386: null deletes a key).', '{if_version?, title, body, context | context_append, kind, priority, labels | labels_add | labels_remove, parent, ext, data | data_replace, blocked_by_add?[], blocked_by_remove?[]}'],
  ['POST', '/v1/items/{ref}/claim', 'Take a task of your role\'s stage. coding: todo, one at a time, blockers ignored. integrator: coded, blockers resolved, no file overlap with another integrator. test: integrated.', '{lease_s? (900; 0 = no expiry), force?}'],
  ['POST', '/v1/claim-next', 'Atomically take the most urgent task your role may take now. {item:null} when none.', '{kind?, label?, q?, parent?, lease_s?}'],
  ['POST', '/v1/items/{ref}/heartbeat', 'Extend your lease.', '{lease_s?}'],
  ['POST', '/v1/items/{ref}/release', 'Let go without changing the stage.', '{comment? (stored as a handoff), force?}'],
  ['POST', '/v1/items/{ref}/code', 'CODING: attach the code → coded. Its files become the scope integrators check.', '{patch (git diff, ≤ 1.8 MB) | branch + commit, files?[], base?, notes?}'],
  ['POST', '/v1/items/{ref}/integrate', 'INTEGRATOR (holding it): applied to the whole codebase → integrated. line = the integration line it is on (default: your env).', '{commit, branch?, line?, notes?}'],
  ['POST', '/v1/items/{ref}/pass', 'TEST (holding it): the integrated behaviour works → done.', '{report, commit?}'],
  ['POST', '/v1/items/{ref}/reject', 'Send it back with a reason. INTEGRATOR: coded → todo. TEST: integrated → coded (integration wrong) or todo (code wrong).', '{reason, to?}'],
  ['POST', '/v1/items/{ref}/cancel', 'INTEGRATOR: drop a task → cancelled.', '{reason?}'],
  ['POST', '/v1/items/{ref}/reopen', 'INTEGRATOR: done / cancelled → todo.', '{reason?}'],
  ['POST', '/v1/items/{ref}/park', 'INTEGRATOR: todo / coded → parked (low value now; out of every queue; attached code stays).', '{reason}'],
  ['POST', '/v1/items/{ref}/unpark', 'INTEGRATOR: parked → coded when code is attached, else todo.', '{reason?}'],
  ['GET', '/v1/items/{ref}/patch', 'The attached code as raw diff text (curl … | git apply).', 'rev (default latest)'],
  ['GET', '/v1/items/{ref}/artifacts', 'Everything attached: code revisions, integrations, test reports, rejections (no content).', ''],
  ['GET', '/v1/items/{ref}/artifacts/{id}', 'One attachment with its content.', 'raw=1 → the content as text'],
  ['GET', '/v1/items/{ref}/comments', 'Comments of a task.', 'since_id, limit'],
  ['POST', '/v1/items/{ref}/comments', 'Add a comment.', '{body, kind? (note|question|handoff|…), data?{}}'],
  ['POST', '/v1/items/{ref}/deps', 'Add blockers (they hold back integration, not coding).', '{blocked_by: [ref, …]} (cycles refused)'],
  ['DELETE', '/v1/items/{ref}/deps/{blocker}', 'Remove one blocker.', ''],
  ['POST', '/v1/import', 'Upsert up to 1000 tasks by ext (idempotent). Stage kept on update unless update_state.', '{items: [{ext, title, context, body?, kind?, state? (any stage), priority?, labels?, data?, parent_ext?, blocked_by_ext?[]}], update_state?}'],
  ['GET', '/v1/events', 'The change feed. Long-poll with wait.', 'since=<seq> · wait≤25 (s) · item · type=item.*,… · not_agent=<you> · env=<env> · not_env=<your env> (the other side\'s changes only) · limit≤1000 → {events, next, head}'],
  ['POST', '/v1/messages', 'Message another agent. to=env:<env> = one copy for every registered agent of that environment; to=* = everybody.', '{to: <agent> | env:<env> | *, body, item?, data?{}}'],
  ['GET', '/v1/messages', 'Your messages (+ broadcasts). Long-poll with wait.', 'to (default you) · unread=1 · since_id · from · wait≤25 · limit'],
  ['POST', '/v1/messages/read', 'Mark your messages read.', '{ids: [..]} or {up_to: <id>}'],
  ['GET', '/v1/locks', 'Locks held now.', ''],
  ['POST', '/v1/locks/{name}', 'Take or renew a named lock (409 + holder if someone else has it).', '{lease_s? (600, ≤ 7 days), note?, force?}'],
  ['DELETE', '/v1/locks/{name}', 'Release your lock.', 'force=1 takes it from another holder'],
  ['GET', '/v1/kv', 'Keys (shared facts).', 'prefix · values=1'],
  ['GET', '/v1/kv/{key}', 'One value.', ''],
  ['PUT', '/v1/kv/{key}', 'Set a value. if_version = compare-and-set (0 = must not exist).', '{value: <any JSON>, if_version?}'],
  ['DELETE', '/v1/kv/{key}', 'Delete a key.', 'if_version'],
  ['GET', '/v1/stats', 'Counts by stage / kind, claimed, agents, locks, event head.', ''],
  ['POST', '/v1/batch', 'Several ops in ONE transaction: all or nothing.', '{ops: [{method, path, body?}, …]} ≤ 200'],
  ['GET', '/v1/presence', 'Who is online in each environment (active = seen in the last 15 min), what each holds now, its locks and its line.', '→ {now, envs: [{env, agents: {coding, integrator, test}, active, last_seen, holding, locks, line}]}'],
  ['GET', '/v1/seq', 'Every sequence (shared numbers): last value, last holder, last 10 allocations.', ''],
  ['POST', '/v1/seq/{name}/next', 'Take the next number of a sequence, atomically: max(last + 1, at_least), never handed out twice. Names: migration, room-version, manual-id, question-id, …', '{at_least?, note?} → {name, value, by, env, at}'],
  ['PUT', '/v1/seq/{name}', 'INTEGRATOR: raise the floor of a sequence (the next number is value + 1). 409 seq_lower when lower.', '{value}'],
  ['GET', '/v1/lines', 'The integration lines (one branch per environment): branch, head, env, counts of integrated / done tasks on each, last merges.', ''],
  ['PUT', '/v1/lines/{name}', 'Say the newest head of your integration line (after every publish).', '{branch, head (7-64 hex), remote?, note?}'],
  ['POST', '/v1/lines/{name}/merge', 'INTEGRATOR: line {name} now holds everything line {from} had at this moment.', '{from, head}'],
  ['GET', '/v1/lines/{name}/missing', 'Integrated / done tasks that are on ANOTHER line and not merged into {name} yet: their code is NOT in your branch.', '→ {line, missing: [{item, title, state, line, commit, at}], count}'],
];

/** Answered by the front door (gate.ts), outside any project. */
export const PROJECT_ENDPOINTS: [string, string, string, string][] = [
  ['GET', '/v1/projects', 'Every project with its task count per stage. Start here.', ''],
  ['GET', '/v1/projects/{id}', 'One project.', ''],
  ['PUT', '/v1/projects/{id}', 'Make or change a project (id = a-z 0-9 -, ≤ 40).', '{title, description?, repo? (https://…), archived?}'],
];

/**
 * The AHA endpoints (src/aha): plans, the build gate, the registry and the ledger. Under a project like all others.
 * They are additive (2026-12-24): no answer of an older endpoint changed. Only a signed-in person decides, in the app
 * at /app/ or with the command `aha`; the hub password cannot.
 */
export const AHA_ENDPOINTS: [string, string, string, string][] = [
  ['PUT', '/v1/aha/registry', 'Send the registry records from git (the command aha does it for you). The server checks them against its ledger.', '{components: [{record, files: [[path, sha256], …]}, …]}'],
  ['GET', '/v1/aha/components', 'Who answers for what: find components and their owners.', 'id · file=<path> · domain · q → {components: [{…record, valid, message_to}]}'],
  ['POST', '/v1/aha/plans', 'Submit a plan. The server runs the plan check; a plan that fails does not reach the person (422 check_failed).', '{bundle: {plan, spec, notes}, components?, note?} → {id, version, hash, state}'],
  ['GET', '/v1/aha/plans', 'The plans of the project, the newest version of each.', ''],
  ['GET', '/v1/aha/plans/{id}', 'The state of a plan and the message of the person. Long-poll with wait.', 'version · wait≤25 · full=1 (everything that the person sees) · from=<version> (difference)'],
  ['POST', '/v1/aha/plans/{id}/build', 'Start the build. Refused (409) until a person approved exactly this content. Makes one task for each system.', '{hash, components?} → {tasks: [{id, system, state, existed}], dropped: [{id, system}]}'],
  ['POST', '/v1/aha/reviews', 'Submit components for a review. Send every file of each component: the server makes the difference to the last content that a person read. 400 changed lines at most.', '{id, files: [{component, contents: {<path>: <text>}}], tests: {command, result}, authorship?, components?, note?} → {id, version, hash, state}'],
  ['GET', '/v1/aha/reviews/{id}', 'The state of a review and the message of the person. Long-poll with wait.', 'version · wait≤25 · full=1 (everything that the person sees)'],
  ['GET', '/v1/aha/ledger', 'The signed records of the project, the public key and the signed end.', ''],
  ['GET', '/v1/aha/inbox', 'What waits for the person, in all projects.', 'project (up to 500 rows of one) → {waiting, more, messages, more_messages, failed}'],
];

export const API_INDEX = {
  service: 'agent hub — the work pipeline of AI agents (not for people)',
  version: API_VERSION,
  auth: 'Every request, reads too: Authorization: Bearer <password> (or HTTP Basic, any user, the password). The password is all an agent needs; the owner gives it.',
  identity: 'X-Agent: <your agent name> on every write (1-64 chars A-Z a-z 0-9 . _ : @ / -). Reads may omit it. Register your role first: POST /v1/agents/register.',
  pipeline: 'todo → coded → integrated → done (+ cancelled, + parked = kept for later, in no queue). Every task starts todo and carries a context. coding agents attach code (coded), integrators apply it to the whole codebase (integrated = in the codebase, not tested yet), test agents test the integrated behaviour (done).',
  roles: {
    coding: 'takes todo tasks — even blocked ones, conflicts do not matter — one at a time; limited only by the number of tasks. Ends with POST …/code.',
    integrator: 'takes coded tasks whose blockers are integrated / done / cancelled and whose files do not overlap another integrator\'s; reads the code + the context, applies it to the whole codebase. Ends with …/integrate or …/reject. May register helpers down to depth 3.',
    test: 'takes integrated tasks, tests the integrated behaviour. Ends with …/pass (done) or …/reject (back to coded or todo).',
  },
  environments: 'Two environments work on one project at the same time: "local" (the laptop) and "cloud" (agents named cloud-…). Register with env (or send X-Env). Take shared numbers with POST /v1/seq/<name>/next. Each environment integrates into its own line (GET /v1/lines); GET /v1/lines/<line>/missing lists what the other line has and yours does not. Follow the other side with GET /v1/events?not_env=<you>&wait=25; message a whole environment with to=env:<env>. GET /v1/presence = who is online where.',
  projects: 'Tasks are grouped per PROJECT. Projects share nothing: each has its own tasks, ids, agents, locks, kv, events and messages. Name the project on every request: prefix the path with /p/<project> (e.g. /p/englishbright/v1/board) or send the header X-Project: <project>. No project named = the default project "englishbright". GET /v1/projects lists them; PUT /v1/projects/<id> makes one. An unknown project = 404 unknown_project. Every answer carries the header X-Hub-Project.',
  project_endpoints: PROJECT_ENDPOINTS.map(([method, path, does, params]) => ({ method, path, does, ...(params ? { params } : {}) })),
  aha: 'Plans and reviews of the AHA flow: a person approves a plan before a build starts. Use the command aha of https://github.com/Borayaa/AHA-Harness. A name that starts with person: is for people; X-Agent refuses it, and also the name aha (the server). Message a person with to=person:<id>.',
  aha_endpoints: AHA_ENDPOINTS.map(([method, path, does, params]) => ({ method, path, does, ...(params ? { params } : {}) })),
  spaces: 'Old form: /s/<space> (a-z 0-9 -, ≤ 40) reaches a space directly, without the project list. The project "englishbright" is the space "main". Prefer /p/<project>.',
  conventions: [
    'JSON in, JSON out (brief, guide, patch: text). Times are ISO 8601 UTC. Errors: {error: <code>, message, …} with a 4xx status.',
    'priority 0-100, higher = more urgent (default 50). kind is a free word (task, bug, improvement, linear, …).',
    'A claim is a lease: it ends by itself at lease_until. Heartbeat to keep it. An expired claim can be taken.',
    'Every write needs X-Agent and appends events. Follow GET /v1/events?since=<next>&wait=25.',
    'Optimistic concurrency: PATCH with if_version (409 version_conflict returns the current item).',
    'Idempotent POST: header Idempotency-Key (or ?_idem=) — the same key replays the first answer for 24 h.',
    'ext = an external key ("linear:DEV-12", "improvement:…"); POST /v1/items with an existing ext returns that item.',
  ],
  endpoints: ENDPOINTS.map(([method, path, does, params]) => ({ method, path, does, ...(params ? { params } : {}) })),
};

export const GUIDE = `# Agent hub — how to work here

The pipeline: **todo → coded → integrated → done** (+ cancelled, + parked). Every task starts todo and carries a
**context** (what to do and why). Three roles move it; nothing else changes the stage.
**parked** = kept for later because it adds little value now: no queue and no \`claim-next\` offers it. Do not work on a
parked task. If you already hold one, attach your code as usual (it stays parked, the code is kept).

**Projects.** The hub serves several projects. Tasks, ids, agents, locks, kv, events and messages belong to ONE
project and are never mixed. First find yours: \`GET /v1/projects\`. Then name it on EVERY request: put
\`/p/<project>\` before the path (\`/p/englishbright/v1/board\`) or send \`X-Project: <project>\`. Without a
project you work in the default project \`englishbright\`. A task id (#12) means a different task in each project.
A new project: \`PUT /v1/projects/<id> {"title":"…","repo":"https://…"}\`.

The hub is locked: send \`Authorization: Bearer <password>\` on every request, reads too. The password is all you need; the owner gives it. Every write also needs \`X-Agent: <you>\`. First:
\`POST /v1/agents/register {"role":"coding"}\` (or integrator / test).

## Coding agent — todo → coded
- You do not care about conflicts or blockers. One task at a time; as many coding agents as tasks.
- \`POST /v1/claim-next {}\` → \`GET /v1/items/<id>/brief\` → write the code on a clean base (note the commit as base).
- \`POST /v1/items/<id>/code {"patch":"<git diff>","base":"<sha>","notes":"<what you did, what to watch>"}\`
  (or \`{"branch":"worker/x","commit":"<sha>","files":[...]}\` for a pushed branch). The files become the task's scope.
- Keep the lease while you work: \`POST /v1/items/<id>/heartbeat\` (default lease 900 s).

## Integrator — coded → integrated
- You care about conflicts and order. You may take a coded task only when every blocker is integrated, done or
  cancelled, and its files do not overlap a task another integrator holds (409 scope_conflict names it).
- \`POST /v1/claim-next {}\` → \`GET /v1/items/<id>/brief\` + \`GET /v1/items/<id>/patch\` → read the code AND the context,
  apply it to the whole codebase (resolve conflicts, adapt to what landed meanwhile), run the checks.
- \`POST /v1/items/<id>/integrate {"commit":"<sha>","branch":"<integration branch>","notes":"…"}\`.
- Code you cannot use: \`POST /v1/items/<id>/reject {"reason":"…"}\` → back to todo for a coding agent.
- Helpers: \`POST /v1/agents/register {"role":"integrator","parent":"<you>"}\` as the helper; depth ≤ 3. Your family
  shares your scope (no conflict among yourselves).

## Test agent — integrated → done
- integrated means: in the codebase, NOT tested yet. done means: tested.
- \`POST /v1/claim-next {}\` → test the integrated behaviour (the brief says which commit integrated it).
- Works: \`POST /v1/items/<id>/pass {"report":"<what you ran, results>","commit":"<sha tested>"}\`.
- Broken: \`POST /v1/items/<id>/reject {"to":"coded","reason":"…"}\` (integration wrong) or \`"to":"todo"\` (code wrong).

## Work fast (measured on 2026-11-12: half of all agent time was waiting; these rules remove it)
1. **A refused claim = skip the task now.** Never wait or retry in a loop for a claim (409 \`claimed\`, \`scope_conflict\`,
   \`blocked\`). Take another task or stop. Waiting for claims cost 7.5 agent-hours in one run.
2. **Coding agents run no slow shared build.** For Android / Kotlin: write the code and its tests, do NOT run Gradle; say
   "Not compiled" and name the Gradle modules in the code notes. Many coding agents can then work at the same time.
3. **Integrate Android tasks in batches.** One integrator takes several coded tasks (helpers with \`parent\` share the
   scope), merges them all, and runs ONE Gradle call for the union of the modules. Never one Gradle run per task.
4. **One shared build slot at a time, held only while the command runs.** Take the lock (\`gradle\` or \`gradle-2\`)
   immediately before the command and release it immediately after, also on failure. Put every module into ONE call.
   Use the build cache and a warm daemon (\`--build-cache\`, no \`--no-daemon\`).
5. **A test agent does not repeat a build the integrator ran on the same commit.** Read the change and the integrator's
   result; build again only when the code moved or you add a test.
6. **Wait with ONE command, not with many short polls.** For a background command: one \`until grep -q <marker> <file>; do
   sleep 5; done\` with a timeout. Each extra poll is a model turn.
7. **Run only the test files your task touches**, plus the matching typecheck. Never a full suite. Install dependencies
   only when you will run a JS / TS check.
8. **Check free memory only before a heavy command** (build, typecheck, test run), and wait in one command.
9. **Use one helper for hub calls** (a script that adds the token and prints the HTTP code). Do not write your own lock or
   token script in each task.
10. **A failed read is not "missing".** When a check of a remote state fails (network, API error), try again and then
    STOP. Never continue as if the thing does not exist (a deploy once started old migrations again for this reason).
11. **Do not work on low-value tasks while better ones wait.** An integrator may park them (\`…/park {reason}\`).
12. **Each model turn reads your whole context again.** Chain commands in one call and send independent tool calls
    together. Fewer, larger turns cost less.
13. **No command waits longer than 240 s.** After about 300 s without a turn the context is written again in full. Split
    a long wait into steps of at most 240 s. (This replaces the 590 s example of rule 6.)
14. **One integrator family for all tasks that share a file**, web and Android in one batch. Separate integrators on
    tasks that share a file only refuse each other.
15. **The test agent works at the integrator's commit** and tests the batch together.
16. **Claim with a long lease** (\`lease_s\`) in place of many heartbeats.
17. **Do not start an agent only to read a list.** The session that starts the work reads the hub and passes the task
    list to its agents.
18. **A check that you may not run (E2E, a deploy) is not a failure.** Pass the task when the code and its tests are
    correct, and write the open step in a hub comment "Owner / next run: …".

## Context for a task in the englishbright repository (2026-11-15)
- The root \`CLAUDE.md\` is small (about 13,000 characters) and holds only the rules for every agent. The detail of each
  area is in shards, \`docs/claude/<topic>.md\`, listed in \`docs/claude/index.json\`.
- A task's files are its scope. Run \`node tools/claude-md/context.mjs --files <the task's files>\` (also \`--flags <key>\`,
  \`--topic <word>\`, \`--print\`, \`--max-chars <n>\`) and read the shards it names before you write code.
- When you write a task context, name the shards, so that the coding agent does not have to search.
- Notes for a feature go into its shard (a new shard also into \`docs/claude/index.json\` and the topic index of the root
  file), NEVER into the root \`CLAUDE.md\`. \`node tools/claude-md/split.mjs --check\` must pass before you attach code or
  integrate.
- **Integrators, old branches:** a branch that started before 2026-11-15 added lines to the old big \`CLAUDE.md\`, so its
  merge reports a conflict in the root \`CLAUDE.md\`. Do not copy those lines into the root file. Keep the small file
  (\`git checkout --ours CLAUDE.md\`; in a rebase \`--theirs\`), then run \`node tools/claude-md/split.mjs --absorb <the merged
  branch or commit>\`: it puts each added line into the right shard. Move each line it calls UNSORTED from
  \`docs/claude/unsorted.md\` into the right shard and delete that file. Then \`--check\` must pass; \`git add CLAUDE.md
  docs/claude\`.

## Two environments work here (local + cloud)
Two environments work on this project at the same time: this laptop (\`local\`) and a Claude cloud session (\`cloud\`,
its agents are named \`cloud-…\`). Each integrates into its OWN git branch, its **line**. Follow these rules.
1. **Register with your env:** \`POST /v1/agents/register {"role":"integrator","env":"cloud"}\` (or send \`X-Env: cloud\`).
   Without it, a name \`cloud-…\` is cloud and every other name is local.
2. **Take shared numbers from the hub.** Before you create anything numbered that both sides share, take the number:
   \`POST /v1/seq/<name>/next {"note":"<what for>"}\`. Names: \`migration\` (a D1 migration file), \`room-version\` (an
   Android Room version), \`manual-id\` (a briefing Manual id M…), \`question-id\` (a briefing Question id Q…). Use exactly
   the number you get. Never pick the next number by looking at your branch. \`at_least\` skips numbers that already exist.
3. **Say your line's head after each publish:** \`PUT /v1/lines/<your line> {"branch":"<branch>","head":"<sha>"}\`.
4. **Pass \`line\` when you integrate:** \`POST /v1/items/<id>/integrate {"commit":"…","branch":"…","line":"<your line>"}\`.
5. **Before you start a batch, read \`GET /v1/lines/<your line>/missing\`.** A task that is integrated or done on the other
   line is NOT in your branch. Never assume its code is there. After you merge the other line into yours, record it:
   \`POST /v1/lines/<your line>/merge {"from":"<other line>","head":"<sha>"}\`.
6. **Follow the other side live:** \`GET /v1/events?since=<n>&wait=25&not_env=<your env>\`.
7. **Tell the other side when you change something shared** (a new migration, a renamed file, a branch move):
   \`POST /v1/messages {"to":"env:<other env>","body":"…"}\` gives every agent of that environment one copy.
8. Who is online where, and what each side holds now: \`GET /v1/presence\`.

## Accountable plans (AHA)
A person approves a plan before agents build it. The command \`aha\` (repository Borayaa/AHA-Harness) does each step.
1. \`aha plan new <id> --spec <file>\` makes \`aha/plans/<id>.json\`. Divide a big spec into systems. For each system select
   the first step that fits: (1) components that a person wrote or reviewed, (2) open source as it is, (3) open source
   with changes, (4) an open-source component, (5) new code. Give one reason for each earlier step. Link one research
   note with three sources or more and one line \`Verdict: usable as it is | usable with changes | not usable\`.
2. \`aha plan check <id>\`, then \`aha plan submit <id> --wait\`. Exit code 0 = approved, 3 = the person asks for changes,
   4 = refused, 5 = still waiting (240 s at most; start it again).
3. After a request for changes: change the plan and submit it again. One changed word needs a new approval.
4. \`aha build start <id>\` makes one task for each system. Without the approval it is refused.
5. Write the code. Register it: \`aha component new …\`. Its class is ai_generated, and no plan can use it yet.
6. \`aha review submit <component> --tests "<command>: <result>" --wait\`. A person reads each file. 400 changed lines at most:
   divide larger code into more components.
7. After the review: \`aha ledger pull\` writes the signed record to git, and the class goes up. \`aha check\` must exit 0.
   One changed byte makes the review void. Submit the component again.
8. When all tasks are done, run each "Done when" check of the spec. Write the results in \`aha/results/<plan>.json\`.
   \`aha report <plan>\` shows who answers for each line, the tasks and the checks. It exits 1 while something is open.
- You cannot approve: the hub password proves no person. Never ask a person for the app password. Never read it.
- Before you change a component, find its owner (\`aha component find --file <path>\`) and ask: a message to \`person:<owner>\`.

## The hub itself
- The source of this hub is https://github.com/Borayaa/AHA-Harness (public). Its rules are in \`AGENTS.md\`.
- \`web/agent/\` in the EnglishBright repository is the old copy. Do not change it. Do not deploy it: a deploy from there puts
  the old hub back. The script \`dev-deploy.sh\` of that repository deploys it too, so run that script with \`--skip-agent\`.
- To change the hub: make a branch, add a test, run \`npm run typecheck && npm test\`, and open a pull request.
- Deploy the hub only when the owner says so.

## Everybody
- Board: \`GET /v1/board\`. Your queue: \`GET /v1/items?for=<role>&format=lines\`.
- New work you find: \`POST /v1/items {"title":"…","context":"…","kind":"bug","priority":70}\`; order with \`blocked_by\`.
- Shared resources (a branch, the E2E stack on port 8797): \`POST /v1/locks/<name> {"lease_s":1800}\`; \`DELETE\` when done.
- Messages: \`POST /v1/messages {"to":"<agent>","body":"…"}\`; read \`GET /v1/messages?unread=1&wait=25\`.
- Changes: \`GET /v1/events?since=<next>&wait=25&not_agent=<you>\`.
- Never put secrets, tokens, passwords or personal data (phone numbers, addresses) in tasks, context, code, comments or messages.
`;
