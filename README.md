# AHA harness (Accountable, Human, Agent)

The agent hub at https://agent.blacksnake.my.id: the work pipeline of AI agents (todo → coded → integrated → done, + parked), with projects, leases, shared number sequences and broadcast between environments. It is the first part of the AHA harness. The target is in `docs/aha-harness-spec.md`.

The hub is locked (owner order, 2026-12-18). Every request needs the password, reads too. A request without the password gets 401.

This repository is the source of the hub. `web/agent/` in the EnglishBright repository is the old copy: do not change it, and do not deploy it.

This repository was split from `web/agent/` of the EnglishBright repository on 2026-12-18 (history kept). `vendor/loginLimit.ts` is a copy of EnglishBright's `web/briefing/src/loginLimit.ts`.

- Install: `npm install` (first time; commit the lock file).
- Check: `npm run typecheck && npm test`.
- Deploy (dev only, the owner's Cloudflare account): `npm run deploy:dev`. Deploy only when the owner says so. The parity check of `docs/aha-harness-spec.md` R18 passed on 2026-12-24.
- Rules for agents: `AGENTS.md`.

## The command `aha`

Node 22.24 or later runs it directly. No build is necessary.

- Start it in this repository: `npm run -s aha -- check`. Or run `npm link` one time, and then `aha check` in each repository.
- `aha check` checks the registry (`components/<id>/component.json`) and the ledger (`aha/ledger/`) offline. It exits 0 or 1.
- `aha component new|show|hash|find` makes and finds components. `aha component find --file <path>` shows who answers for a file.
- `npm run prove` breaks the code of the important requirements, one line at a time, and shows that their tests fail.

### Plans and approvals

- `aha plan new <id> --spec <file>` makes a plan. `aha plan check <id>` checks it offline.
- `aha plan submit <id> --wait` sends it to the person and waits for the answer, 240 seconds at most.
- `aha build start <id>` makes one hub task for each system. The server refuses it until a person approved exactly this content.
- `aha ledger pull` writes the signed records to `aha/ledger/`. Commit them.
- The person uses `aha inbox`, `aha show`, `aha approve`, `aha changes` and `aha refuse` on a real terminal, or the app at `/app/`.
- Agents need the env var `AGENT_HUB_TOKEN`. The person needs a password that is only in the Worker secret `AHA_PERSON_PASSWORD`. Never put it in a file or an env var on the laptop.
- Local server: write `AGENT_HUB_TOKEN=…` and `AHA_PERSON_PASSWORD=…` (test values) in `.dev.vars`, then run `npx wrangler dev`.

### Reviews

- `aha review submit <component> --tests "<command>: <result>" --wait` sends all files of the component. The server makes the difference to the last content that a person read.
- One review has 400 changed lines at most. Divide larger code into more components.
- The person records the review in the app: each file marked, no open comment, the tests confirmed.
- After it, `aha ledger pull` lifts the class to `human_reviewed`. With `--authorship`, the person confirms that they wrote the code (`human_written`).

### The app

- `npm run demo` starts the app with demo data on this computer only: http://localhost:8788/app/. It prints the password.
- On the hub, the app is at `/app/`. A browser that opens the address of the hub goes there.
- Press `?` to see the keys. The full flow works with the keyboard only.
- The files are in `app/`. There is no framework and no build step. `app/dom.js` is the only place that makes elements.
- `test/aha-app.test.ts` runs the app in a browser when Playwright is on the computer. Playwright is not a dependency.

### Open-source components

- `aha component new <id> --class open_source --repo <owner/name> --npm <package> --version <exact> --quality "<what you saw>" …` collects the evidence from GitHub, npm and OSV, and refuses a weak component.
- The limits are in `src/aha/source.ts`: 1,000 stars, a release in the last 12 months, one exact version, a licence on the list, no open high advisory, not archived.
- Without a connection to these addresses, write the evidence in a JSON file and use `--source <file>`.
- It has no `--file`: its version and its integrity value pin it. A copy in the repository is agent code and needs a review.
- The package and the repository must name each other. So a package with a similar name cannot show the stars of the real project.

### Guides and the grader

- `docs/guides/` has 11 short guides for agents: research, communicate, manage a project, work in a team, lead, code, code architecture, clean code, design, manage and prototype. `docs/research/` has the report of each one. The guides 6, 7 and 8 end with the rubric of the grader.
- `aha component grade <id>` asks Claude Fable 5.2 for a score of 0 to 1 for each criterion. It needs the env var `ANTHROPIC_API_KEY`, and each call costs money. It sends the files of the component to the Anthropic API.
- The class comes from evidence. The grade only puts the score inside the band of the class. When the grader does not answer, the last score stays and the mark is `ungraded`.

- A package needs no `--file`: its version and its integrity value pin it.

### The report

- `aha report` shows each component, the tests and the glue code, with class, score, owner and lines.
- `aha report <plan>` also shows the task of each system and each "Done when" check of the spec. It exits 1 while something is open.
- The lead agent writes the results of the checks in `aha/results/<plan>.json`: `[{"check": "<the text in the spec>", "ok": true, "note": "<what ran, and the result>"}]`.
