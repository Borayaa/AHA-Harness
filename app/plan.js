// The plan view (R24, R25): the outline, the systems with their reasons and components, and the comments.
import { compose, decisions, diffLines, rail } from './comments.js';
import { answers, h, key, origin, outside, when } from './dom.js';

const count = (v, id) => v.comments.filter((c) => !c.resolved && c.anchor.system === id).length;
const badge = (n) => (n ? h('span', { class: 'count', 'aria-label': `${n} open comments` }, String(n)) : null);

function system(c, s) {
  const v = c.view;
  const problems = v.check.problems.filter((p) => p.system === s.id);
  const start = () => { const el = document.getElementById(`s-${s.id}`); compose(c, el, { system: s.id, ...quote(el) }); };
  return h('section', { class: 'system', id: `s-${s.id}`, tabindex: '-1', 'data-nav': 'system', 'data-system': s.id, 'data-key': `s-${s.id}`, 'aria-labelledby': `t-${s.id}` },
    h('div', { class: 'head' }, h('h2', { id: `t-${s.id}` }, s.title), h('span', { class: 'ids' }, s.covers.join(' ')), h('button', { class: 'small', 'data-key': `b-${s.id}`, onclick: start }, 'Comment ', key('c'))),
    problems.length ? h('ul', { class: 'problems' }, problems.map((p) => h('li', null, p.message))) : null,
    h('p', { class: 'text' }, s.description),
    h('ol', { class: 'steps', 'aria-label': 'Why this step' }, s.passed_over.map((p) => h('li', { class: 'over' }, h('b', null, `Step ${p.step} does not fit. `), p.reason)), h('li', { class: 'taken' }, h('b', null, `Step ${s.step}: ${s.step_name}`))),
    s.components.length || s.new_components.length ? h('ul', { class: 'parts', 'aria-label': 'Components' },
      s.components.map((x) => h('li', null, h('b', null, x.name), h('span', { class: 'id' }, x.id), answers(x, v.evidence[x.id]), origin(x.source))),
      s.alternatives.map((x) => h('li', { class: 'alt' }, h('span', { class: 'id' }, x.id), ` fits also, in place of ${x.instead_of}. `, answers(x, v.evidence[x.id]), origin(x.source))),
      s.new_components.map((x) => h('li', { class: 'new' }, h('b', null, x.id), h('span', { class: 'answers ai_generated' }, 'New agent code. A person must review it before another plan can use it.'), h('span', { class: 'text' }, x.purpose)))) : null,
    h('details', { class: 'research' }, h('summary', null, h('b', null, `Research: ${s.verdict ?? 'no verdict'}`), ` · ${s.sources.length} sources`), h('ul', null, s.sources.map((u) => h('li', null, outside(u)))), h('pre', null, v.notes.find((n) => n.path === s.research)?.text ?? '')));
}

/** The text that the person selected inside this element. */
function quote(el) {
  const sel = getSelection();
  const text = sel && !sel.isCollapsed && el.contains(sel.anchorNode) && el.contains(sel.focusNode) ? sel.toString().trim().slice(0, 1000) : '';
  return text ? { quote: text } : {};
}

export function planView(c) {
  const v = c.view;
  const bad = v.check.problems.filter((p) => !p.system);
  const waiting = v.state === 'waiting' && v.latest;
  const comment = (from) => {
    const el = from?.closest?.('.system');
    if (!waiting) return;
    if (el) compose(c, el, { system: el.dataset.system, ...quote(el) });
    else compose(c, document.querySelector('.summary'), quote(document.querySelector('.body')));
  };
  const body = h('div', { class: 'body' },
    h('header', { class: 'title' }, h('p', { class: 'path' }, `${v.project} / plan / ${v.id}`), h('h1', null, v.title),
      h('p', { class: 'meta' }, `Version ${v.version} from ${v.agent}, `, when(v.at), v.latest ? '' : ' · this is an old version', ' · ', h('span', { class: v.check.ok ? 'ok' : 'bad' }, v.check.ok ? 'check passed' : `check failed: ${v.check.problems.length} problems`)),
      v.note ? h('p', { class: 'note' }, h('b', null, 'The agent says: '), v.note) : null,
      v.versions.length > 1 ? h('p', { class: 'row' }, v.versions.map((x) => h('a', { href: `/app/plan/${v.project}/${v.id}/${x.version}`, class: 'chip', 'aria-current': x.version === v.version ? 'page' : null }, `v${x.version} ${x.state}`))) : null),
    bad.length ? h('ul', { class: 'problems' }, bad.map((p) => h('li', null, p.message))) : null,
    v.diff ? h('details', { class: 'changes', open: waiting, id: 'changes', tabindex: '-1' }, h('summary', null, h('b', null, `Changes since version ${v.diff.from}, the last one that you decided about`), h('span', { class: 'plus' }, ` +${v.diff.added}`), h('span', { class: 'minus' }, ` −${v.diff.removed}`), ' ', key('d')), diffLines(v.diff)) : v.version > 1 ? h('p', { class: 'note' }, 'You decided about no earlier version. Read all of it.') : null,
    v.state === 'waiting' && v.parts_changed.length ? h('ul', { class: 'problems' }, h('li', null, `Changed after the agent submitted the plan: ${v.parts_changed.join(', ')}. The agent must submit it again.`)) : null,
    h('section', { class: 'summary', tabindex: '-1', 'data-nav': 'summary', 'data-key': 'summary' }, h('p', { class: 'text' }, v.summary),
      h('table', { class: 'covers' }, h('caption', null, 'Requirements'), h('tbody', null, v.check.requirements.map((r) => h('tr', null, h('th', null, r.id), h('td', null, r.systems.length ? r.systems.map((s) => h('a', { href: `#s-${s}` }, s)) : h('span', { class: 'bad' }, 'no system covers it'))))))),
    v.check.systems.map((s) => system(c, s)),
    h('details', { class: 'spec' }, h('summary', null, h('b', null, 'The spec'), ` ${v.spec.path}`), h('pre', null, v.spec.text)),
    v.build ? h('p', null, `The build started. Hub tasks: ${v.build.tasks.map((t) => `#${t.id} ${t.system}`).join(', ')}.`) : null,
    h('details', { class: 'spec' }, h('summary', null, h('b', null, 'All that an approval covers'), ' as one text'), h('pre', null, v.text)),
    h('p', { class: 'hash' }, `An approval counts only for this content: ${v.hash}`),
    v.latest ? decisions(c, { text: 'Approve the plan', body: () => ({}), blocked: () => (!v.check.ok ? 'The check of this plan fails.' : v.parts_changed.length ? 'A component changed. The agent must submit the plan again.' : null) }) : null);
  return {
    el: h('div', { class: 'three' },
      h('nav', { class: 'outline', 'aria-label': 'Systems' }, h('h2', null, 'Systems'), h('ul', null, v.check.systems.map((s) => h('li', null, h('a', { href: `#s-${s.id}` }, s.title, badge(count(v, s.id))))))),
      body, rail(c)),
    keys: { c: () => comment(document.activeElement), d: () => { const d = document.getElementById('changes'); if (d) { d.open = !d.open; d.scrollIntoView({ block: 'nearest' }); } } },
  };
}
