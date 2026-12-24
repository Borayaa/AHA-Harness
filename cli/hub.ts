// The connection of `aha` to the server.
import { UserError } from './repo.ts';
import type { Ctx } from './types.ts';

export const HOST = 'https://agent.blacksnake.my.id';
type Json = Record<string, unknown>;
export interface Answer { status: number; json: Json }

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Only https, or this computer. */
export function checkUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UserError(`"${raw}" is not an address.`);
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) throw new UserError('The address must start with https://.');
  return u.origin;
}

async function send(c: Ctx, url: string, method: string, headers: Record<string, string>, body: unknown): Promise<Response> {
  try {
    return await c.io.fetch(url, { method, redirect: 'error', headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new UserError(`No connection to ${new URL(url).origin}.`);
  }
}
const answer = async (r: Response): Promise<Answer> => ({ status: r.status, json: ((await r.json().catch(() => ({ message: `The server answered ${r.status}.` }))) ?? {}) as Json });

export function projectOf(c: Ctx): string {
  const p = str(c.opt.project) ?? c.repo.config().project;
  if (!p) throw new UserError('Which project? Add {"project": "<name>"} to aha.json, or use --project.');
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(p)) throw new UserError('project = a-z 0-9 -, 40 characters at most.');
  return p;
}

/** A request of an agent, with the hub password from AGENT_HUB_TOKEN. The address is --url, else AHA_URL, else HOST. */
export async function hub(c: Ctx, method: string, path: string, body?: unknown, api = '/v1/aha'): Promise<Answer> {
  const base = checkUrl(str(c.opt.url) ?? str(c.io.env.AHA_URL) ?? HOST);
  const token = str(c.io.env.AGENT_HUB_TOKEN);
  if (!token) throw new UserError('The env var AGENT_HUB_TOKEN is not set. Ask the owner for the hub password.');
  const agent = str(c.opt.agent) ?? str(c.io.env.AHA_AGENT) ?? 'aha-agent';
  const r = await answer(await send(c, `${base}/p/${projectOf(c)}${api}${path}`, method, { authorization: `Bearer ${token}`, 'x-agent': agent }, body));
  if (r.status === 401) throw new UserError('The hub password is wrong.');
  if (r.status === 429) throw new UserError('Too many wrong passwords. Wait, then try again.');
  if (r.status >= 500) throw new UserError(`The server has a fault: ${String(r.json.message ?? r.status)}`);
  return r;
}

export interface PersonDoor { (method: string, path: string, body?: unknown): Promise<Answer> }

/**
 * R29: a decision from the command line. The person types the password on a real terminal each time. The address
 * comes only from this program or from --url: a file or an env var could send the password to another server.
 */
export async function asPerson<T>(c: Ctx, what: string, act: (call: PersonDoor) => Promise<T>): Promise<T> {
  if (c.io.env.CLAUDECODE !== undefined) throw new UserError('This is an agent session (CLAUDECODE is set). Only a person can decide. Use your own terminal, or the app.');
  if (!c.io.askPassword) throw new UserError('A decision needs a real terminal. Use your own terminal, or the app.');
  const base = checkUrl(str(c.opt.url) ?? HOST);
  const password = await c.io.askPassword(`${what}\nServer: ${base}\nYour password: `);
  const headers: Record<string, string> = { origin: base };
  const signIn = await send(c, `${base}/app/signin`, 'POST', headers, { password });
  const first = await answer(signIn);
  if (first.status !== 200) throw new UserError(String(first.json.message ?? 'The sign-in failed.'));
  headers.cookie = (signIn.headers.get('set-cookie') ?? '').split(';')[0]!;
  const call: PersonDoor = async (method, path, body) => answer(await send(c, `${base}/app/api${path}`, method, headers, body ?? (method === 'GET' ? undefined : {})));
  try {
    const key = await call('POST', '/key', { password });
    if (key.status !== 200) throw new UserError(String(key.json.message));
    headers['x-aha-key'] = String(key.json.key);
    return await act(call);
  } finally {
    await send(c, `${base}/app/api/signout`, 'POST', headers, {}).catch(() => undefined);
  }
}
