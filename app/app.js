// The app: the addresses, the inbox, the registry, and the keys.
//   /app/  ·  /app/plan/<project>/<id>[/<version>]  ·  /app/review/<project>/<id>[/<version>]  ·  /app/registry/<project>
import { api, attempt, signOut } from './api.js';
import { toggle } from './comments.js';
import { answers, dialog, fill, h, key, when } from './dom.js';
import { planView } from './plan.js';
import { reviewView } from './review.js';

const main = document.getElementById('main');
let session = null;
let keys = {};
let current = null;
let timer = 0;

function top(place) {
  const link = (href, text, name) => h('a', { href, 'aria-current': place === name ? 'page' : null }, text);
  fill(document.getElementById('top'), h('b', { class: 'word' }, 'AHA'), h('nav', { 'aria-label': 'Main' }, link('/app/', 'Inbox', 'inbox'), link(`/app/registry/${session.projects[0]}`, 'Who answers', 'registry')),
    h('span', { class: 'grow' }), h('button', { class: 'small', onclick: help, 'aria-label': 'Show the keys' }, key('?')), h('button', { class: 'small', onclick: signOut }, 'Sign out'));
}

async function inbox() {
  const only = new URLSearchParams(location.search).get('project');
  const box = await api('GET', `/inbox${only && /^[a-z0-9-]+$/.test(only) ? `?project=${only}` : ''}`);
  const missing = [...box.more.map((m) => `${m.count} more ${m.kind}s of ${m.project} are not in this list.`), ...box.more_messages.map((p) => `${p} has more than 500 messages. Mark some as read to see the others.`), ...box.failed.map((p) => `The messages of ${p} did not load. Load the page again.`)];
  document.title = box.waiting.length ? `(${box.waiting.length}) AHA` : 'AHA';
  const row = (w) => h('li', null, h('a', { href: `/app/${w.kind}/${w.project}/${w.id}`, 'data-nav': 'row', 'data-key': `${w.kind}/${w.project}/${w.id}` },
    h('span', { class: `kind ${w.kind}` }, w.kind), h('b', null, w.title), h('span', { class: 'meta' }, `${w.project} / ${w.id} · version ${w.version} from ${w.agent} · `, when(w.at))));
  const message = (m) => h('li', { tabindex: '-1', 'data-nav': 'row', 'data-key': `m${m.project}${m.id}`, class: 'message' }, h('p', { class: 'meta' }, `${m.project} · from ${m.sender ?? 'unknown'} · `, when(m.at)), h('p', { class: 'text' }, m.body),
    h('button', { class: 'small', onclick: async () => { if (await attempt(() => api('POST', `/p/${m.project}/messages/read`, { ids: [m.id] }))) await load(); } }, 'Mark as read'));
  return { place: 'inbox', el: h('div', { class: 'one' }, h('h1', null, 'Inbox'),
    box.waiting.length ? h('ul', { class: 'list' }, box.waiting.map(row)) : h('p', { class: 'empty' }, 'No plan and no review waits for you. An agent sends one with "aha plan submit" or "aha review submit".'),
    missing.length ? h('ul', { class: 'problems' }, missing.map((t) => h('li', null, t))) : null,
    h('h2', null, `Messages (${box.messages.length})`), box.messages.length ? h('ul', { class: 'list' }, box.messages.map(message)) : h('p', { class: 'quiet' }, 'No new messages.')), refresh: true };
}

async function registry(project) {
  const [{ components }, ledger] = await Promise.all([api('GET', `/p/${project}/components`), api('GET', `/p/${project}/ledger`)]);
  const what = { plan_approved: 'approved the plan', plan_changes: 'asked for changes to the plan', plan_refused: 'refused the plan', review: 'reviewed', review_changes: 'asked for changes to', review_refused: 'refused', authorship: 'confirmed the authorship of' };
  return { place: 'registry', el: h('div', { class: 'one' }, h('h1', null, 'Who answers for what'),
    h('p', { class: 'row' }, session.projects.map((p) => h('a', { href: `/app/registry/${p}`, class: 'chip', 'aria-current': p === project ? 'page' : null }, p))),
    components.length ? h('ul', { class: 'parts list' }, components.map((c) => h('li', { tabindex: '-1', 'data-nav': 'row', 'data-key': c.id }, h('b', null, c.name), h('span', { class: 'id' }, c.id), answers(c, c.evidence), c.valid ? null : h('span', { class: 'bad' }, 'The record is not valid. An agent must run "aha check".'), h('span', { class: 'text' }, c.purpose), h('span', { class: 'id' }, c.files.join('  '))))) : h('p', { class: 'empty' }, 'The registry of this project is empty. "aha" sends it with each plan and review.'),
    h('h2', null, 'Ledger'), h('p', { class: 'quiet' }, `Key ${ledger.fingerprint}. "aha check" must print the same key.`),
    ledger.records.length ? h('ol', { class: 'ledger' }, [...ledger.records].reverse().map((r) => h('li', null, h('b', null, `${r.seq} `), `${r.person} ${what[r.type] ?? r.type} ${(r.subject.components ?? [r.subject]).map((x) => x.id).join(', ')} (version ${r.subject.version}) · `, when(r.at)))) : h('p', { class: 'quiet' }, 'No records yet.')) };
}

async function subject(kind, project, id, version) {
  const base = `/p/${project}`;
  const c = { kind, base, view: await api('GET', `${base}/${kind}s/${id}${version ? `?version=${version}` : ''}`), reload: (focus) => load(focus) };
  document.title = `${c.view.title} · AHA`;
  current = c;
  return { place: '', ...(kind === 'plan' ? planView(c) : reviewView(c)) };
}

/** Loads the page of the address and keeps the place of the reader. */
async function load(focus) {
  clearTimeout(timer);
  current = null;
  const [, , name, project, id, version] = location.pathname.split('/');
  const before = document.activeElement?.dataset?.key;
  const scroll = scrollY;
  const drafts = [...document.querySelectorAll('textarea[id], input[id][type=checkbox]')].map((e) => [e.id, e.type === 'checkbox' ? e.checked : e.value]);
  let page;
  try {
    if ((name === 'plan' || name === 'review') && project && id) page = await subject(name, project, id, version);
    else if (name === 'registry' && project) page = await registry(project);
    else page = await inbox();
  } catch (e) {
    page = { place: '', el: h('div', { class: 'one' }, h('h1', null, 'This page did not load'), h('p', null, e.message), h('p', null, h('a', { href: '/app/' }, 'Go to the inbox'))) };
    if (!e.status) console.error(e);
  }
  top(page.place);
  fill(main, page.el);
  keys = page.keys ?? {};
  for (const [i, v] of drafts) { const e = document.getElementById(i); if (e) { if (e.type === 'checkbox') { if (v) e.click(); } else e.value = v; } }
  const to = typeof focus === 'string' ? focus : before;
  scrollTo(0, scroll);
  if (to) { const el = main.querySelector(`[data-key="${CSS.escape(to)}"]`); el?.focus({ preventScroll: true }); if (typeof focus === 'string') el?.scrollIntoView({ block: 'start' }); }
  if (page.refresh) timer = setTimeout(function again() { if (document.hidden || document.querySelector('dialog')) timer = setTimeout(again, 5000); else load(); }, 20000);
}

function help() {
  if (document.querySelector('dialog')) return;
  const rows = [['j k', 'Next or previous part, line or row'], ['h l', 'Previous or next file'], ['Enter', 'Open'], ['c', 'Comment on the part, the line or the selected text'], ['v', 'Mark the file as viewed'], ['r', 'Resolve the comment'], ['d', 'Show the changes since the last version'], ['t', 'Confirm the tests or the authorship'], ['a', 'Approve, or record the review'], ['x', 'Ask for changes'], ['i', 'Go to the inbox'], ['?', 'Show the keys'], ['Esc', 'Close']];
  dialog((done) => h('form', { onsubmit: (e) => { e.preventDefault(); done(null); } }, h('h2', null, 'Keys'), h('table', { class: 'keys' }, h('tbody', null, rows.map(([k, t]) => h('tr', null, h('th', null, k.split(' ').map((x) => [key(x), ' '])), h('td', null, t))))), h('button', { class: 'main' }, 'Close')));
}

function step(d) {
  const all = [...main.querySelectorAll('[data-nav]')].filter((e) => e.checkVisibility());
  if (!all.length) return;
  const i = all.findIndex((e) => e === document.activeElement || e.contains(document.activeElement));
  // Without a focus, start at the first part on the screen.
  const first = Math.max(0, all.findIndex((e) => e.getBoundingClientRect().bottom > 60));
  const el = all[i < 0 ? first : Math.min(all.length - 1, Math.max(0, i + d))];
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: el.dataset.nav === 'line' ? 'center' : 'nearest' });
}

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog')) return;
  if (e.target instanceof HTMLElement && e.target.matches('input:not([type=checkbox]), textarea, select')) {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  const all = {
    j: () => step(1), k: () => step(-1), '?': help, i: () => location.assign('/app/'),
    a: () => document.querySelector('[data-act=approve]')?.click(), x: () => document.querySelector('[data-act=changes]')?.click(),
    r: () => { const id = Number(document.activeElement?.closest('[data-comment]')?.dataset.comment); const x = current?.view.comments.find((y) => y.id === id); if (x) toggle(current, x); },
    ...keys,
  };
  const f = Object.hasOwn(all, e.key) ? all[e.key] : undefined;
  if (!f) return;
  e.preventDefault();
  f();
});

session = await api('GET', '/session');
await load();
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
