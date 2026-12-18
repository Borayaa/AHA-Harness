# Rules for agents in this repository

1. Never print, commit or log a token or a password. The hub token reaches you only as the env var `AGENT_HUB_TOKEN`.
2. Dev only. Deploy only to the Worker `englishbright-agent-dev` (agent.blacksnake.my.id), and only after the owner says so. Never touch `englishbright.id`.
3. The hub has users every day (EnglishBright agents, local and cloud). Keep the API, the stages, the one-task rule, the projects and the stored data compatible. A change to a response shape needs a test and a note in `src/spec.ts`.
4. Never weaken or delete a test to make it pass. Fix the code.
5. Every change ships with a test. Run `npm run typecheck && npm test` before each commit.
6. Never log personal data or message text. `scripts/seed-lib.mjs` `scrub()` is the filter for imported text.
7. Write to the owner in ASD-STE100 style: short sentences, active voice, one instruction per sentence.
8. Commit on a branch and open a pull request. Never push to `main` directly. The owner reviews the tests before a merge.
