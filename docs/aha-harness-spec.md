# Spec: AHA harness (Accountable Human Agent)

Status: slice 1 is deployed (2026-12-24, the parity check of R18 passed); slices 2 to 7 are in review (one pull request for each step)    Last updated: 2026-12-24    Hub: #1100

Source: the owner notes of 2026-12-13 (spec `accountable-code-workflow.md` of 2026-12-16 in the owner's spec folder, R1 to R17 below come from it), and the owner draft of 2026-12-18 in chat: the harness combines HumanLayer, the Plane port to Cloudflare ([plane.md](plane.md)) and a new flow. The owner also said on 2026-12-18 that the code of agent.blacksnake.my.id moves into the folder `05.Code/AHA_harness`. AHA means Accountable, Human, Agent. A row with (proposed) is not in these sources. Approve it or delete it. Owner order of 2026-12-24: people approve plans and review code in our own app and with our own command `aha`, not in HumanLayer. This reverses Q158. HumanLayer gives ideas only. The rows R20 and R23 to R31 are proposed from this order. The merge of the pull request approves them.

## Problem

Agents write code faster than the owner can read it. Today no record says where a piece of code came from, who read it, and how far to trust it. Thus no person answers for code that only an agent wrote, and an agent can write new code where a proven part exists.

The tools for this work are in three places. The agent hub (agent.blacksnake.my.id, today `web/agent/` of this repository) moves tasks through stages and gives shared numbers. Plane (being ported to Cloudflare, [plane.md](plane.md)) gives projects, work items and cycles to people. HumanLayer lets people review plans and code, but it needs its own servers and it does not show who answers for a component. No single flow connects a person's spec and components to the agents' plan, the review and the parallel work.

## Goal and budget

- Outcome: a person writes a spec from the template and gives components. The agent plans with the most accountable parts first, a person approves the plan, and subagents build in parallel with one task each. Each part of the result has a source class and a score. Code from an agent is not a component until a person reviews it.
- Change budget: Plane is reference code. Each change to its source has a cost (same rule as [plane.md](plane.md) R25: a change ledger, the fewest changed files). HumanLayer gives ideas only: no code, name, logo or colour of it is in this repository. (proposed)
- Time budget: not set. The owner ordered slices 2 to 7 on 2026-12-24.

## Out of scope

- A model that reviews in place of the person. A model grades; only a person reviews.
- A package manager or a build system. The registry points to code and does not build it.
- A change to the spec template.
- Automatic merge, automatic deploy, and any production action.
- A score for a person.
- The start or the control of an agent session from the app. (proposed)
- User management. One person exists now, but each record holds a person ID. (proposed)
- Product features of EnglishBright. The harness is a separate project. It uses EnglishBright as its first real user.

## Behaviour

### Components and scores

| ID | Requirement | Check | Refs |
| --- | --- | --- | --- |
| R1 | When a component enters the registry, the registry shall record its name, purpose, interface, source class, score, content hash and owner (R22). The source classes are `human_written`, `human_reviewed`, `open_source` and `ai_generated`. | Check command: a fixture record with an absent field fails. | owner notes |
| R2 | The score of a component shall be inside the band of its class: `human_written` 500 to 1000, `human_reviewed` 300 to 499, `open_source` 100 to 299, `ai_generated` 0 to 99. | Check command: a fixture with `open_source` and a score of 450 fails. A fixture with `human_reviewed` and 500 fails. | owner notes, A1 |
| R3 | When a component is graded, a grader model (Fable 5.2, Astra or Neon) shall set the score inside the band. The registry shall record the model, the rubric version and the hash of the graded content. | Test with a fake grader: quality 0 gives the band minimum, quality 1 gives the band maximum. | owner notes, A2 |
| R4 | If no grader model answers, the system shall keep the last score and mark the component `ungraded`. It shall not invent a score. (proposed) | Test: the fake grader fails. The score stays, and the mark is set. | |
| R5 | An agent shall not use an `ai_generated` component in a system. After a person reviews it, the registry shall store it as `human_reviewed` for future use. | Plan check: a plan that names an `ai_generated` component fails. After a review record, the same plan passes. | owner notes |
| R6 | Only a person shall record a review. The record has the reviewer, the date and the content hash. The hash covers the files and the text that a component says about itself. | Test: a review record from an agent session is refused. | Q160 |
| R7 | If the content of a reviewed component changes, the system shall void the review until a person reviews the new content. (proposed) | Check command: change one byte of a reviewed fixture. The command reports a void review. | |
| R8 | When an agent proposes an open-source component, the system shall record its quality evidence, GitHub stars, popularity, last update, licence and exact version. If a value is below its threshold, the system shall refuse the component. The time limits count from the time of the measurement, which is in the record. | Test: one fixture passes. One fixture fails for each threshold. | A3 |

### Specification, plan and systems

| ID | Requirement | Check | Refs |
| --- | --- | --- | --- |
| R9 | When an agent reads a spec made from the template, the agent shall write a draft plan. For a big project, the plan shall divide the project into smaller problems, each named a system. | Plan check: the plan of a big fixture spec lists two or more systems, each with the requirement IDs that it covers. Each ID is covered. | owner notes |
| R10 | For each system, the plan shall select the first step that fits, in the order that the owner sets (Q159). Default order: (1) registry components that a person wrote or reviewed, linked together; (2) an open-source system as it is; (3) an open-source system with changes; (4) an open-source component for an absent part; (5) a new component from the agent, which waits for R5. The plan shall give the evidence for each step that it passed over. | Plan check: each system has a step number and one reason for each earlier step. | Q159 |
| R11 | The plan shall link one research note with sources for each system. The note says if the open-source option is usable as it is, usable with changes, or not usable. | Plan check: each note file exists, has three sources or more, and has one of the three verdicts. | owner notes |
| R12 | When two options fit at the same step, the agent shall select the one with the higher score. | Plan check: a fixture with two fit components selects the higher score. | |
| R13 | The agent shall not start the build before a person approves the plan. | Test: a build start without an approval record is refused. | owner notes |
| R14 | After the approval, the lead agent shall start subagents that work in parallel. Each subagent has one task in the project management tool for agents and keeps its state current. | Manual check on one run: each subagent has exactly one task, and each closed task links its check result. | R19 |
| R15 | When all systems are complete, the lead agent shall link them into one project and run the "Done when" checks of the spec. | Manual check on one run: the report shows each check and its result. | |
| R16 | The system shall report the class and the score of each component and of the glue code in a project. (proposed) | Test: the report of a fixture project lists each part, and its line counts add up to the total. | |
| R17 | The project shall give one research report and one short guide for each of the 11 topics in Constraints. | Check: 11 reports and 11 guides exist. Each guide has 200 lines at most and links its report. | owner notes |

### The three parts together (new, 2026-12-18)

| ID | Requirement | Check | Refs |
| --- | --- | --- | --- |
| R18 | The agent hub code shall live in the AHA harness repository. agent.blacksnake.my.id shall keep the same URL, API, projects, tokens and data after the move. | Test: the hub test suite passes in the new repository. A request to `GET /v1/guide` and `GET /p/englishbright/v1/items` gives the same result before and after the move. | owner 2026-12-18 |
| R19 | The project management tool for agents shall be the Plane port ([plane.md](plane.md)) together with the hub. Each system of a plan is a Plane module, and each subagent task is a Plane work item that links its hub task. The hub keeps the stages, the leases and the shared numbers. (proposed) | Manual check on one run: each hub task has one Plane work item, and the states agree. | plane.md |
| R20 | People shall approve plans and record reviews in one place: the AHA app at `/app/` or the command `aha`. An approval or a review writes the record of R6 and R13. (proposed) | Test: an approval in the app creates the approval record. A review from an agent session is refused (R6). | owner 2026-12-24 |
| R21 | The harness shall run on Cloudflare (Workers, D1, Durable Objects, Queues, R2) where it keeps state. A part that needs a server that is always on needs an owner decision first. (proposed) | Design review: the deploy configuration has no always-on server unless an owner decision names it. | Q158 |
| R22 | Each accountable component (`human_written` or `human_reviewed`) shall have an owner: the person who wrote or reviewed it. An agent shall find the owner by component, file or domain; message the owner through the hub; and notify the owner of each change to the component. When a task needs domain knowledge of a component, the agent shall ask its owner before it changes the component. | Check command: a fixture of an accountable component without an owner fails. Test: a change to a component sends one hub message to its owner. A search by file and by domain finds the owner. | Q159 |

### The app and the command for people (new, 2026-12-24)

| ID | Requirement | Check | Refs |
| --- | --- | --- | --- |
| R23 | The app shall show one inbox for all projects: the plans and reviews that wait for a decision, and the hub messages for the person. `aha inbox` shows the same list. (proposed) | Test: a submitted plan, a submitted review and one message to the person are in the inbox. A decided plan is not. | owner 2026-12-24 |
| R24 | The plan view shall show the requirement IDs, each system with its step and reasons, each component with its class, score and owner, the research verdict and the check result. The person can comment on a system or on selected text. The person can approve, ask for changes or refuse. The last two need a comment. (proposed) | Test: each part is in the view. A request for changes without a comment is refused. | owner 2026-12-24 |
| R25 | An approval shall be bound to one content hash. The hash covers the plan, the spec, the research notes, and the class, score, owner and content of each component. A change of one of them needs a new approval. The app shows the difference to the last version that the person decided about. (proposed) | Test: an approved plan with one changed word cannot start a build. The difference shows the changed line. | R13 |
| R26 | The review view shall show the files, the difference, a viewed mark for each file, the progress and the line comments. The system shall record a review only when each file is marked, no comment is open and the person confirmed the tests. One review has 400 changed lines at most. The server makes the difference from the full files, against the last content that a person read. (proposed) | Test: each absent condition refuses the review. 401 changed lines are refused. | Q160 |
| R27 | When the person asks for changes, the system shall send all open comments to the agent as one hub message. (proposed) | Test: three comments make one message with three parts. | owner 2026-12-24 |
| R28 | Only a signed-in person shall decide. The system shall refuse a decision with the hub password, in a batch or from an agent session. Text from an agent shall never run as code. (proposed) | Test: each of these requests is refused. A plan full of HTML and script shows as text in a browser. | R6 |
| R29 | The command `aha` shall do each step of the flow, with `--json`, and with `--wait` for 240 seconds at most. It has one exit code for each result. A decision asks for the person's password on a real terminal each time. It is refused without a terminal, and when `CLAUDECODE` is set. (proposed) | Test: one run for each exit code. Both refusals. | R20 |
| R30 | The app shall work at a width of 360 pixels, and with the keyboard only. The key `?` shows the keys. (proposed) | Browser test: no horizontal scroll at 360 pixels. The full flow runs with keys only. | owner 2026-12-24 |
| R31 | A component shall be `human_written` only when the ledger has a record in which a person confirms the authorship of this content. (proposed) | Check command: a `human_written` component without the record fails. | R1, R6 |

Exit codes of `aha`: 0 = approved, or the check passed. 1 = a check failed, or the server refused the step. 2 = wrong use, or no connection. 3 = changes asked. 4 = refused by the person. 5 = still waiting.

## Must not change

- `project-spec-template.md` stays the form of a spec.
- The rules of a project (for example its `CLAUDE.md`) stay above this harness. The harness never makes a production action.
- The hub API and its stages (todo, coded, integrated, done, parked), the one-task rule and the shared sequences. EnglishBright agents use them every day.
- Licences: no HumanLayer code is in this repository. Plane is AGPL-3.0: its changed source is published, and the harness talks to it only as a separate program ([plane.md](plane.md) Q146).

## Constraints

- The input is a spec made from `project-spec-template.md`.
- Research topics 1 to 5: how to research, communicate, manage a project, work in a team and lead. Research topics 6 to 11: how to code, design code architecture, write clean code, design, manage and prototype.
- Components come from three sources: code that a person writes, open-source code that an agent finds and records (R8), and agent code that a person reads (R5, R6).
- The grader models are Fable 5.2 (`claude-fable-5-2`), Astra or Neon (A2).
- The registry does not depend on one programming language. The owner's projects use TypeScript, Kotlin, Python and soon GDScript.
- The licence of an open-source component must permit commercial use.
- A guide has 200 lines at most, so an agent can load all of it.
- The app and the hub are one Worker on one host. No new Worker, route, Durable Object class or migration: a migration blocks a rollback. (proposed)
- The app uses no framework, no bundler and no new dependency. (proposed)
- The data of plans, reviews and the ledger is in one separate space, `_aha`, with a project column. The tables of the projects do not change. (proposed)
- The checks are pure modules that the Worker and the command share. The server runs each check again. It reads the class and the score from the registry, never from the plan. (proposed)
- The Worker cannot read git. `aha` sends the registry records to the server. (proposed)

## Done when

- Command: the check command of the registry exits 0 on the registry. It exits 1 on each bad fixture: absent field, score outside its band, void review, review from an agent, open-source component below a threshold. The command is `npm run aha -- check` (or `aha check` after `npm link`).
- The hub runs from the AHA harness repository with no change for its users (R18).
- Manual check: run the flow one time on a small real spec. The plan lists the systems and the step for each. The owner approves in the app. Subagents work on tasks in the hub. The report shows the class and the score of each part.
- Every requirement ID above has a passing check.

## Open questions and risks

Blocking: none. The owner answered Q158, Q159 and Q160 on 2026-12-19 (`docs/owner-decisions/2026-12-19.md` of the EnglishBright repository): the Recommended answers, and Q159 adds an owner for each accountable component (R22).

- [x] Q158 (reversed by the owner on 2026-12-24: our own app and command, see R20 and R23 to R31. The old text stays as history.) (blocks slices 6 and 7): how does HumanLayer join the harness? Default (Recommended): use the HumanLayer daemon and its Claude Code plugin as they are on each host. A spike checks if its API (Hono) can run on Workers with D1 in place of PostgreSQL and Electric. Until then, the plan and review views run against the hub.
- [x] Q159 (blocks slice 6): the notes say "always use open source first", and also "prioritize accountable code", which gives code from a person the highest score. Which comes first? Default (Recommended): accountable code first (R10 default order): components that a person wrote or reviewed, then open source, then new agent code with a review. Each accountable code is assigned an owner that can be search, message, and notify for any change or require that code domain specific knowledge.
- [x] Q160 (blocks slice 2): how does the system prove that a person made a review? Default (Recommended): a review ledger that only the owner's account can change. An agent has no write permission to it, and a hook refuses the attempt. The person reads each line and runs the tests. One review has 400 changed lines at most.

Not blocking:

- [x] The code of agent.blacksnake.my.id is still in `web/agent/` of the EnglishBright repository on 2026-12-18. The folder `05.Code/AHA_harness` does not exist on the laptop yet. Slice 1 does the move (R18). Owner, 2026-12-19: create the folder and the public GitHub repository `Borayaa/AHA-Harness`, and push. Done the same day: https://github.com/Borayaa/AHA-Harness.

- [ ] OQ1: the first decision in each page load asks for the password, because a browser can write a cookie to a file that an agent can read. Is this too much work for the person? Default: keep it.
- [ ] OQ2: when does the Plane part (R19) start? Default: after the port of Plane runs. Until then, the hub alone holds the tasks.

### Assumptions

| ID | Assumption | If wrong |
| --- | --- | --- |
| A1 | The bands in the notes touch at 500, 300 and 100. The higher class gets the boundary value. | Change R2. |
| A2 | Fable 5.2 grades until the owner gives the model IDs of Astra and Neon. | Add the models to R3. |
| A3 | Open-source thresholds: 1,000 GitHub stars or more, a release in the last 12 months, a pinned version, a licence on an allow-list (MIT, Apache-2.0, BSD, ISC, MPL-2.0), no open advisory of high severity. Tune after the first ten components. | Change R8. |
| A4 | The registry is a git repository `components/` in the AHA harness, with one folder and one record file for each component. | Change R1. |
| A5 | A component is code with a written interface and its own tests. The smallest is one module. The largest is one service. | Change R1 and R9. |
| A6 | Glue code needs no review. It counts as `ai_generated`, and the report of R16 shows its share. | Add a review gate for glue code. |
| A7 | A big project is a spec with more than one slice. | Change R9. |
| A8 | The person's password (`AHA_PERSON_PASSWORD`) is only in the person's head or password manager. It has 12 characters or more and is not the hub password. It is never in a file, an env var on the laptop or a CLI config. | An agent can decide. Change R28. |
| A9 | One person, with the ID `owner`, makes all decisions now. | Add user management. |

### Risks

- A model gives a different grade on each run. Record the model and the rubric version, and grade again only after a change.
- The review load on one person stops the flow. The 400-line limit (Q160) and the open-source steps of R10 reduce it.
- A package with a good name can be malicious. R8 pins the version, and Security adds a hash and an advisory check.
- An agent can write code to please the grader. The class comes from evidence (the ledger, the repository data), not from the grader.
- An agent on the laptop can change the `aha` program and catch a password that the person types into it. The app in the browser is the safer way. (proposed)
- An agent can put back an old ledger with its old signed end. Then a later refusal is not visible offline. The server uses its own ledger, and `aha ledger pull` repairs git. (proposed)
- The evidence of an open-source component in git is not signed. An agent could write false stars. The person sees the evidence in the plan and can open the project. (proposed)
- The grade of a component in git is not signed. A person sees the grade in the plan view and can doubt it. (proposed)
- An agent can replace the ledger key and the ledger files in git together. `aha check` prints the fingerprint of the key. The app shows the same fingerprint. Compare them when the key file changes. (proposed)
- A fault in the app that runs agent text as code would let an agent approve its own plan. R28 has its own tests, a strict content policy and Trusted Types. (proposed)
- The Plane port is not started ([plane.md](plane.md) spike 1 only). R19 waits for it; the hub alone does the work until then.

## Slices

1. Move the hub into the AHA harness repository with no change for its users (R18).
2. The record format of the registry with the owner of each component, the check command, the score bands, the review ledger and void reviews (R1, R2, R5, R6, R7, R22).
3. The credibility check for open-source components (R8).
4. The research reports and guides for the 11 topics (R17). Topics 6, 7 and 8 come first, because the grader's rubric uses them.
5. The grader (R3, R4).
6. The plan format, the order of steps, the research notes and the approval gate, with our own app and command (R9 to R13, R20, R23 to R31). (proposed)
7. The parallel run with tasks in the hub and Plane, the link of the systems and the project report (R14, R15, R16, R19, R21).

## Instructions for the agent

- Ask about blocking open questions before writing code.
- The person writes or approves the Behaviour table before building.
- Stop and ask before: a new dependency, a change to a review record, a change of a threshold or a band.
- Never install an open-source component that R8 did not pass.
- Never copy Plane code into a program that is not published under the AGPL.
- If the code and this spec disagree, report it. Do not guess.

---

## Design (real trade-offs only)

- Approach: the class is a fact from evidence: who wrote the code, who reviewed it, where it came from. The grader only puts the score inside the band: score = band minimum + quality × band width, with quality from 0 to 1. The rubric comes from the guides for topics 6, 7 and 8.
- Approach: the registry is files in git. Each change has an author, a date and a diff.
- Approach: a component gets the highest class that applies. An open-source component that the owner reviews in full becomes `human_reviewed`. (proposed)
- Approach: three parts with one job each. The hub = stages, leases and shared numbers. Plane = projects, modules and work items that people can read. The AHA app = plans, reviews and records of the person. (proposed)
- Approach: the server makes the difference that the person reads. It compares the new files with the last content that a person reviewed. The agent sends the files, not a patch. So an agent cannot hide a line. (proposed)
- Approach: the server signs each ledger record with an Ed25519 key. The key pair is made at first use, and the private key never leaves the server. `aha ledger pull` writes the records to git, and `aha check` verifies them offline. (proposed)
- Rejected: HumanLayer as the review tool. It needs PostgreSQL, Electric and AWS, and it does not show who answers for a component. (proposed)
- Rejected: a score from the grader only. A model could then rate agent code above human code.
- Rejected: an agent that marks its own code as reviewed.

## Security and privacy

- Supply chain: an agent does not install or run an open-source component before R8 passes. Each record pins the exact version and a hash.
- Integrity: the review ledger (Q160) and the content hash (R7).
- Secrets: the registry, the plans and the reports hold no secret, token or personal data. The hub token stays out of committed files.
- Person: a second Worker secret, `AHA_PERSON_PASSWORD`. If it is not set, nobody can sign in or decide. The hub password proves no person, because agents have it. (proposed)
- Session: a `__Host-` cookie, HttpOnly, Secure, SameSite=Strict, 12 hours at most, with sign-out on the server. The cookie only reads and comments. A decision also needs a decision key: the server gives it for 15 minutes after the password, and only the memory of the page holds it. (proposed)
- Each write checks the Origin header. The app ignores the Basic password that the browser sends. (proposed)
- The repository is public. A ledger record holds a person ID, hashes and counts. It holds no name and no comment text. (proposed)

## Release

- No production. The harness runs on the owner's dev account (`*.blacksnake.my.id`).
- The hub move (slice 1) keeps agent.blacksnake.my.id running. Deploy the moved hub only after its tests pass, and keep the old Worker until the new one answers the same.

[Future work](README.md) · [Master specification](../README.md)
