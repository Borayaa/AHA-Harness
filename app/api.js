// The connection to the server, and the decision key. The key is only in this variable: never in a cookie or in the
// storage of the browser, because an agent on the same computer can read those files.
import { dialog, h, say } from './dom.js';

let decisionKey = null;

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message ?? `The server answered ${status}.`);
    this.status = status;
    this.code = body?.error;
    this.body = body;
  }
}

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/app/api${path}`, { method, headers: { ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...(decisionKey ? { 'x-aha-key': decisionKey } : {}) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  } catch {
    throw new ApiError(0, { message: 'No connection. Try again.' });
  }
  const value = await res.json().catch(() => null);
  if (res.status === 401 && value?.error === 'sign_in') location.reload();
  if (!res.ok) throw new ApiError(res.status, value);
  return value;
}

/** Runs a write and shows its fault. Gives undefined after a fault. */
export async function attempt(fn) {
  try {
    return await fn();
  } catch (e) {
    say(e instanceof ApiError ? e.message : 'The app has a fault. Load the page again.', true);
    if (!(e instanceof ApiError)) console.error(e);
    return undefined;
  }
}

function askPassword(what) {
  return dialog((done) => {
    const input = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true });
    const bad = h('p', { class: 'bad', role: 'alert' });
    return h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try {
        const k = await api('POST', '/key', { password: input.value });
        decisionKey = k.key;
        done(true);
      } catch (err) {
        bad.textContent = err.message;
        input.value = '';
        input.focus();
      }
    } }, h('h2', null, what), h('p', { class: 'quiet' }, 'This proves that a person decides. The page remembers it for 15 minutes.'),
    h('label', { for: 'pw' }, 'Your password'), input, bad,
    h('div', { class: 'row' }, h('button', { class: 'main' }, 'Continue'), h('button', { type: 'button', onclick: () => done(null) }, 'Cancel')));
  });
}

/** A decision: asks for the password when the key is absent or too old. Gives undefined when nothing happened. */
export async function decide(what, path, body) {
  for (let i = 0; i < 3; i++) {
    if (!decisionKey && !(await askPassword(what))) return undefined;
    try {
      return await api('POST', path, body);
    } catch (e) {
      if (e.code !== 'password_needed') {
        say(e.message, true);
        return undefined;
      }
      decisionKey = null;
    }
  }
  return undefined;
}

export async function signOut() {
  decisionKey = null;
  await fetch('/app/api/signout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => undefined);
  location.assign('/app/');
}
