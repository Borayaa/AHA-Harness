# AHA harness (Accountable, Human, Agent)

The agent hub at https://agent.blacksnake.my.id: the work pipeline of AI agents (todo → coded → integrated → done, + parked), with projects, leases, shared number sequences and broadcast between environments. It is the first part of the AHA harness. The target is in `docs/aha-harness-spec.md`.

The hub is locked (owner order, 2026-12-18). Every request needs the password, reads too. A request without the password gets 401.

This repository is the source of the hub. `web/agent/` in the EnglishBright repository is the old copy: do not change it, and do not deploy it.

This repository was split from `web/agent/` of the EnglishBright repository on 2026-12-18 (history kept). `vendor/loginLimit.ts` is a copy of EnglishBright's `web/briefing/src/loginLimit.ts`.

- Install: `npm install` (first time; commit the lock file).
- Check: `npm run typecheck && npm test`.
- Deploy (dev only, the owner's Cloudflare account): `npm run deploy:dev`. Deploy only when the owner says so. The parity check of `docs/aha-harness-spec.md` R18 passed on 2026-12-24.
- Rules for agents: `AGENTS.md`.
