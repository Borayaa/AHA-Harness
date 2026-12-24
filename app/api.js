// The connection to the server, and the decision key. The key is only in this variable: never in a cookie or in the
// storage of the browser, because an agent on the same computer can read those files.
import { dialog, h, say } from './dom.js';

let decisionKey = null;
let signing = null;

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message ?? `The server answered ${status}.`);
    this.status = status;
    this.code = body?.error;
    this.body = body;
  }
}

async function send(method, path, body) {
  try {
    return await fetch(`/app/api${path}`, { method, signal: AbortSignal.timeout(20000), headers: { ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...(decisionKey ? { 'x-aha-key': decisionKey } : {}) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  } catch {
    throw new ApiError(0, { message: 'No connection. Try again.' });
  }
}

export async function api(method, path, body) {
  for (;;) {
    const res = await send(method, path, body);
    const value = await res.json().catch(() => null);
    if (res.ok) return value;
    // The session ended: sign in here, so that nothing that the person wrote is lost. Then the same request again.
    if (res.status === 401 && value?.error === 'sign_in') {
      decisionKey = null;
      signing ??= askPassword('Your session ended. Sign in again.', null, '/signin').finally(() => { signing = null; });
      if (await signing) continue;
    }
    throw new ApiError(res.status, value);
  }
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

/** A dialog for the password. `path` = /key for a decision, /signin for a new session. */
function askPassword(what, note, path) {
  return dialog((done) => {
    const input = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true });
    const bad = h('p', { class: 'bad', role: 'alert' });
    return h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try {
        const res = await send('POST', path, { password: input.value });
        const value = await res.json().catch(() => null);
        if (!res.ok) throw new ApiError(res.status, value);
        if (value.key) decisionKey = value.key;
        done(true);
      } catch (err) {
        bad.textContent = err.message;
        input.value = '';
        input.focus();
      }
    } }, h('h2', null, what), note ? h('p', { class: 'quiet' }, note) : null,
    h('label', { for: 'pw' }, 'Your password'), input, bad,
    h('div', { class: 'row' }, h('button', { class: 'main' }, 'Continue'), h('button', { type: 'button', onclick: () => done(null) }, 'Cancel')));
  });
}
/** With the key in memory, one more question. "Cancel" has the focus: a key that was meant for a text does nothing. */
const confirm = (what) => dialog((done) => h('form', { onsubmit: (e) => { e.preventDefault(); done(true); } }, h('h2', null, `${what}?`), h('div', { class: 'row' }, h('button', { class: 'main' }, 'Yes'), h('button', { type: 'button', autofocus: true, onclick: () => done(null) }, 'Cancel'))));

/**
 * A decision. No single key decides: the person types the password, or answers one more question. Gives the answer of
 * the server, "cancelled", or "failed" (the page must load again, because something is different).
 */
export async function decide(what, path, body) {
  if (decisionKey && !(await confirm(what))) return 'cancelled';
  for (;;) {
    if (!decisionKey && !(await askPassword(what, 'This proves that a person decides. The page remembers it for 15 minutes.', '/key'))) return 'cancelled';
    try {
      return await api('POST', path, body);
    } catch (e) {
      if (e.code !== 'password_needed') {
        say(e.message, true);
        return e.status ? 'failed' : 'cancelled';
      }
      decisionKey = null;
    }
  }
}

export async function signOut() {
  decisionKey = null;
  await send('POST', '/signout').catch(() => undefined);
  location.assign('/app/');
}
