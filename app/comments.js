// The comments beside a plan or a review, the box to write one, and the bar with the three decisions.
import { api, attempt, decide } from './api.js';
import { fill, h, key, say, when } from './dom.js';

const place = (a) => [a.system, a.path && `${a.path.startsWith('/') ? `${a.component}, about itself` : a.path}${a.line ? `:${a.line}${a.side === 'old' ? ' (old)' : ''}` : ''}`].filter(Boolean).join(' · ') || 'All of it';

/** @param {{kind: 'plan'|'review', view: any, base: string, reload: () => Promise<void>}} c */
export function rail(c) {
  const open = c.view.comments.filter((x) => !x.resolved);
  const done = c.view.comments.filter((x) => x.resolved);
  const card = (x) => h('li', { class: x.resolved ? 'comment done' : 'comment', tabindex: '-1', 'data-nav': 'comment', 'data-key': `c${x.id}`, 'data-comment': x.id },
    h('p', { class: 'place' }, place(x.anchor), x.version !== c.view.version ? ` · version ${x.version}` : '', ' · ', when(x.at)),
    x.anchor.quote ? h('blockquote', null, x.anchor.quote) : null,
    h('p', { class: 'text' }, x.body),
    c.view.state === 'waiting' ? h('button', { class: 'small', 'data-key': `r${x.id}`, onclick: () => toggle(c, x) }, x.resolved ? 'Open again' : 'Resolve') : null);
  return h('aside', { class: 'rail', 'aria-label': 'Comments' },
    h('h2', null, `Comments (${open.length} open)`),
    open.length ? h('ul', null, open.map(card)) : h('p', { class: 'quiet' }, c.view.state === 'waiting' ? ['Select a part and press ', key('c'), ' to comment.'] : 'No open comments.'),
    done.length ? h('details', null, h('summary', null, `${done.length} resolved`), h('ul', null, done.map(card))) : null);
}
export async function toggle(c, x) {
  if (await attempt(() => api('POST', `${c.base}/comments/${x.id}/resolve`, { resolved: !x.resolved }))) await c.reload();
}

/** The comment that the person writes now. It stays when the page loads again. */
let draft = null;
const subjectOf = (c) => `${c.kind}${c.base}/${c.view.id}`;
export function restoreDraft(c) {
  if (draft?.subject !== subjectOf(c)) return;
  const { anchor, after, text } = draft;
  compose(c, document.querySelector(`.body [data-key="${CSS.escape(after ?? '')}"]`) ?? document.querySelector('.title'), anchor, text);
}

/** Puts the box for a new comment after `el`. */
export function compose(c, el, anchor, text = '') {
  document.querySelector('.compose')?.remove();
  draft = { subject: subjectOf(c), anchor, after: el.dataset.key, text };
  const input = h('textarea', { rows: '3', maxlength: '4000', required: true, 'aria-label': `Comment on ${place(anchor)}`, oninput: () => { draft.text = input.value; } });
  input.value = text;
  let busy = false;
  const close = () => { draft = null; box.remove(); el.focus?.(); };
  const send = async (e) => {
    e?.preventDefault();
    if (busy || !input.value.trim()) return;
    busy = true;
    const ok = await attempt(() => api('POST', `${c.base}/comments`, { kind: c.kind, id: c.view.id, version: c.view.version, anchor, body: input.value }));
    busy = false;
    if (!ok) return;
    close();
    await c.reload();
    say('Comment saved. It goes to the agent when you ask for changes.');
  };
  const box = h('form', { class: 'compose', onsubmit: send, onkeydown: (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e);
  } }, h('p', { class: 'place' }, place(anchor)), anchor.quote ? h('blockquote', null, anchor.quote) : null, input,
  h('div', { class: 'row' }, h('button', { class: 'main' }, 'Comment ', key('Ctrl Enter')), h('button', { type: 'button', onclick: close }, 'Cancel ', key('Esc'))));
  el.after(box);
  input.focus();
  box.scrollIntoView({ block: 'nearest' });
}

const DONE = { approved: 'Approved', changes: 'Changes asked', refused: 'Refused', replaced: 'Replaced by a newer version' };

/**
 * The decisions. `approve` = { text, body, blocked }: `blocked` says what is still absent.
 * @param {any} c @param {{text: string, body: () => object, blocked: () => string|null, extra?: Node|null}} approve
 */
export function decisions(c, approve) {
  const v = c.view;
  if (v.state !== 'waiting') return h('section', { class: `decided ${v.state}`, 'aria-label': 'Decision' }, h('b', null, DONE[v.state] ?? v.state), v.person ? [` by ${v.person}, `, when(v.decided_at)] : null, v.message ? h('details', null, h('summary', null, 'The message to the agent'), h('pre', null, v.message)) : null);
  const open = v.comments.filter((x) => !x.resolved).length;
  const input = h('textarea', { id: 'say', rows: '1', maxlength: '4000', placeholder: 'A comment for the agent' });
  const why = h('p', { class: 'why', id: 'why' });
  let busy = false;
  const act = async (decision, what, extra) => {
    if (busy) return;
    if (decision !== 'approve' && !open && !input.value.trim()) { say('Write a comment first, so that the agent knows why.', true); input.focus(); return; }
    busy = true;
    const r = await decide(what, `${c.base}/${c.kind}s/${v.id}/decide`, { decision, version: v.version, hash: v.hash, comment: input.value.trim() || undefined, ...extra });
    busy = false;
    if (r === 'cancelled') return;
    if (r !== 'failed') say(`${DONE[r.state]}. Ledger record ${r.record}.`);
    await c.reload();
  };
  const yes = h('button', { class: 'main', 'data-act': 'approve', onclick: () => {
    const b = blocked();
    if (b) say(b, true);
    else act('approve', `${approve.text}: ${v.id}, version ${v.version}`, approve.body());
  } }, approve.text, ' ', key('a'));
  const blocked = () => (open ? `${open} open comment${open > 1 ? 's' : ''}: resolve, or ask for changes.` : approve.blocked());
  const refresh = () => { const b = blocked(); fill(why, b ?? ''); yes.setAttribute('aria-disabled', String(!!b)); };
  refresh();
  return h('section', { class: 'decide', 'aria-label': 'Decision', onchange: refresh },
    approve.extra ?? null,
    h('label', { for: 'say', class: 'hide' }, 'A comment for the agent'), input,
    h('div', { class: 'row' }, yes,
      h('button', { 'data-act': 'changes', onclick: () => act('changes', `Ask for changes: ${v.id}, version ${v.version}`) }, open ? `Ask for changes (send ${open})` : 'Ask for changes', ' ', key('x')),
      h('button', { class: 'danger', 'data-act': 'refuse', onclick: () => act('refuse', `Refuse: ${v.id}, version ${v.version}`) }, 'Refuse')),
    why);
}

/** The lines of a difference. `anchor(line)` gives the place of a comment. */
export function diffLines(d, nav) {
  const gap = (n) => (n ? h('p', { class: 'gap' }, `${n} lines without a change`) : null);
  return h('div', { class: 'diff', role: 'table', 'aria-label': 'Difference' }, d.hunks.map((k) => [gap(k.gap), k.lines.map((l) => h('div', {
    class: `line ${l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}`, role: 'row', ...(nav ? { tabindex: '-1', 'data-nav': 'line', 'data-line': l.b ?? l.a, 'data-side': l.b ? 'new' : 'old', 'data-key': `${nav}:${l.b ? 'n' : 'o'}${l.b ?? l.a}` } : {}),
  }, h('span', { class: 'num', role: 'cell' }, l.a ?? ''), h('span', { class: 'num', role: 'cell' }, l.b ?? ''), h('span', { class: 'sign', role: 'cell', 'aria-label': l.t === '+' ? 'added' : l.t === '-' ? 'removed' : 'same' }, l.t), h('code', { role: 'cell' }, l.s)))]), gap(d.tail));
}
