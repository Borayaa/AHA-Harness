// agent.blacksnake.my.id — the agent hub (dev only). GET / with the token explains the whole API.
// gate.ts = token + space + forwarding; do.ts = the Durable Object (one per space); hub.ts = the logic.
import { gate, type Env } from './gate.js';

export { AgentHub } from './do.js';

export default { fetch: (request: Request, env: Env) => gate(request, env) } satisfies ExportedHandler<Env>;
