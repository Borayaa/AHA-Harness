// The only place that makes elements. Every text goes through visible() into a text node, so the text of an agent can
// never become an element or code. The server also blocks it (Content-Security-Policy with Trusted Types).
import { visible } from './text.js';

/** Attributes that the app may set. A name that is not here is a fault of the app, never input of an agent. */
const ATTRS = new Set(['class', 'id', 'type', 'name', 'for', 'href', 'target', 'rel', 'title', 'role', 'tabindex', 'value', 'placeholder', 'autocomplete', 'rows', 'maxlength', 'disabled', 'checked', 'required', 'open', 'colspan', 'method', 'lang', 'hidden', 'autofocus']);

/**
 * h('p', { class: 'x', onclick: f }, 'text', element, …)
 * @param {string} tag @param {Record<string, any>|null} [props] @param {...any} children
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'href') el.setAttribute('href', safeHref(v));
    else if (ATTRS.has(k) || k.startsWith('aria-') || k.startsWith('data-')) el.setAttribute(k, v === true ? '' : visible(v));
    else throw new Error(`attribute ${k}`);
  }
  add(el, children);
  return el;
}
function add(el, children) {
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : visible(c));
}
export function fill(el, ...children) {
  el.replaceChildren();
  add(el, children);
  return el;
}

/** Only pages of this app and https pages. `javascript:` and all others become "#". */
export function safeHref(v) {
  const s = String(v);
  if (/^\/app\/[A-Za-z0-9/_-]*$/.test(s) || /^#[a-z0-9-]*$/.test(s)) return s;
  try {
    return new URL(s).protocol === 'https:' ? new URL(s).href : '#';
  } catch {
    return '#';
  }
}
/** A link to a source outside. The text is the address that the browser really opens: letters of other alphabets in the name of a host show as xn--…. */
export const outside = (url) => { const real = safeHref(url); return h('a', { href: real, target: '_blank', rel: 'noopener noreferrer' }, real === '#' ? url : real); };

export const key = (k) => h('kbd', null, k);
export function say(text, bad = false) {
  const el = document.getElementById('status');
  fill(el, text);
  el.className = text ? (bad ? 'on bad' : 'on') : '';
  clearTimeout(say.timer);
  if (text) say.timer = setTimeout(() => say(''), bad ? 9000 : 4000);
}
export const when = (iso) => {
  const d = new Date(iso);
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  const text = min < 1 ? 'now' : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.round(min / 60)} h ago` : d.toISOString().slice(0, 10);
  return h('time', { title: d.toISOString() }, text);
};

const CLASS_NAME = { human_written: 'written by a person', human_reviewed: 'reviewed by a person', open_source: 'open source', ai_generated: 'agent code' };
/**
 * Who answers for a component: the scale from 0 to 1000 with its four bands, a mark at the score, and the owner. The
 * class in a record is only what the agent says. Without a valid ledger record, the app does not repeat it as a fact.
 * @param {{class: string|null, score: number|null, owner: string|null, grade: any}} c
 * @param {{type: string, seq: number, person: string, valid: boolean}|null|undefined} evidence
 */
export function answers(c, evidence) {
  if (!c.class) return h('span', { class: 'answers bad' }, 'not in the registry');
  const type = { human_written: 'authorship', human_reviewed: 'review' }[c.class];
  const proved = !type || (evidence?.valid && evidence.type === type);
  const ledger = evidence ? h('span', { class: evidence.valid ? 'ok' : 'bad' }, evidence.valid ? `${evidence.type} valid (record ${evidence.seq})` : `${evidence.type} void since the content changed`) : null;
  if (!proved) return h('span', { class: 'answers bad' }, `The agent says "${CLASS_NAME[c.class]}", score ${c.score}. No valid record of a person proves it.`, ledger);
  const mark = h('i', { class: 'mark' });
  mark.style.setProperty('--at', `${c.score / 10}%`);
  const g = c.grade;
  return h('span', { class: `answers ${c.class}` },
    h('span', { class: 'scale', 'aria-hidden': 'true' }, h('i', { class: 'b0' }), h('i', { class: 'b1' }), h('i', { class: 'b2' }), h('i', { class: 'b3' }), mark),
    h('b', null, String(c.score)), h('span', null, CLASS_NAME[c.class] ?? c.class),
    h('span', { class: 'who' }, c.owner ? `${c.owner} answers for it` : 'nobody answers for it'), ledger,
    h('span', { class: 'quiet' }, g?.status === 'graded' ? `quality ${g.quality}, graded by ${g.model}, rubric ${g.rubric} (not signed)` : typeof g?.quality === 'number' ? `last quality ${g.quality}, not graded for this content` : 'no grade'));
}

/** The evidence of an open-source component (R8), as the agent collected it. */
export const origin = (s) => (s ? h('span', { class: 'text' }, `The agent measured: ${s.npm ?? s.repo} ${s.version} · ${s.licence} · ${s.stars} stars${s.downloads === null ? '' : ` · ${s.downloads} downloads a week`} · newest release ${String(s.released_at).slice(0, 10)} · ${Number(s.advisories?.high)} high and ${Number(s.advisories?.other)} other advisories · measured ${String(s.checked_at).slice(0, 10)}. `, s.quality, ' ', outside(`https://github.com/${s.repo}`)) : null);

/** One dialog at a time; resolves with the value of `done(value)`, or null when the person closes it. */
export function dialog(build) {
  return new Promise((resolve) => {
    const back = document.activeElement;
    let result = null;
    const el = h('dialog', { onclose: () => { el.remove(); if (document.activeElement === document.body && back instanceof HTMLElement && back.isConnected) back.focus(); resolve(result); } });
    fill(el, build((v) => { result = v; el.close(); }));
    const title = el.querySelector('h2');
    if (title) { title.id = 'dialog-title'; el.setAttribute('aria-labelledby', 'dialog-title'); }
    document.body.append(el);
    el.showModal();
  });
}
