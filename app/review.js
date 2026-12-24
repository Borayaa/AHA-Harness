// The review view (R26): the files with their counts, the difference, the viewed marks and the comments on lines.
import { api, attempt } from './api.js';
import { compose, decisions, diffLines, rail } from './comments.js';
import { answers, h, key, say, when } from './dom.js';

/** The text of the component about itself: the server gives it a name that no real path can have. The app gives it its own heading, so a file with a similar name is not the same. */
const isCard = (f) => f.path.startsWith('/');
const name = (f) => (isCard(f) ? `What "${f.component}" says about itself` : f.path);
const fid = (f, i) => `f-${i}`;

export function reviewView(c) {
  const v = c.view;
  const waiting = v.state === 'waiting' && v.latest;
  const open = (f) => v.comments.filter((x) => !x.resolved && x.anchor.path === f.path && x.anchor.component === f.component).length;
  const mark = async (f, on) => {
    const ok = await attempt(() => api('POST', `${c.base}/reviews/${v.id}/viewed`, { version: v.version, component: f.component, path: f.path, viewed: on }));
    if (!ok) return void c.reload();
    const next = on ? v.files.findIndex((x) => !x.viewed && x !== f) : -1;
    await c.reload(fid(null, next >= 0 ? next : v.files.indexOf(f)));
    say(on ? (next < 0 ? 'All files are viewed.' : 'Viewed. This is the next file.') : 'Not viewed.');
  };
  const file = (f, i) => h('section', { class: `file ${f.viewed ? 'viewed' : ''}`, id: fid(f, i), 'data-file': i, 'aria-label': name(f) },
    h('div', { class: 'head', tabindex: '-1', 'data-nav': 'file', 'data-key': fid(f, i) }, h('h2', { class: isCard(f) ? 'card' : 'filename' }, name(f)), isCard(f) ? null : h('span', { class: 'id' }, f.component), h('span', null, f.status, h('span', { class: 'plus' }, ` +${f.added}`), h('span', { class: 'minus' }, ` −${f.removed}`)),
      waiting ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.viewed, 'data-key': `v-${i}`, onchange: (e) => mark(f, e.currentTarget.checked) }), 'Viewed ', key('v')) : null),
    f.viewed ? h('details', null, h('summary', null, 'Show again'), diffLines(f, `${i}`)) : diffLines(f, `${i}`));
  const at = (el) => {
    const box = el?.closest?.('[data-file]');
    return box ? { f: v.files[Number(box.dataset.file)], i: Number(box.dataset.file), box } : null;
  };
  const comment = () => {
    if (!waiting) return;
    const here = at(document.activeElement);
    if (!here) return void compose(c, document.querySelector('.title'), {});
    const line = document.activeElement.closest('.line');
    compose(c, line ?? here.box.querySelector('.head'), { component: here.f.component, path: here.f.path, ...(line ? { line: Number(line.dataset.line), side: line.dataset.side } : {}) });
  };
  const jump = (d) => {
    const heads = [...document.querySelectorAll('.file > .head')];
    const i = at(document.activeElement)?.i ?? (d > 0 ? -1 : heads.length);
    const to = heads[Math.min(heads.length - 1, Math.max(0, i + d))];
    to?.focus();
    to?.scrollIntoView({ block: 'start' });
  };
  const confirm = h('input', { type: 'checkbox', id: 'confirm' });
  const left = v.files.length - v.viewed;
  const bar = h('progress', { 'aria-label': 'Viewed files', value: null });
  bar.max = v.files.length;
  bar.value = v.viewed;
  const body = h('div', { class: 'body' },
    h('header', { class: 'title', tabindex: '-1' }, h('p', { class: 'path' }, `${v.project} / review / ${v.id}`), h('h1', null, v.title),
      h('p', { class: 'meta' }, `Version ${v.version} from ${v.agent}, `, when(v.at), ` · ${v.lines} changed lines`, v.authorship ? '' : ` of ${v.max_lines} at most`, v.latest ? '' : ' · this is an old version'),
      v.note ? h('p', { class: 'note' }, h('b', null, 'The agent says: '), v.note) : null,
      v.authorship ? h('p', { class: 'note' }, h('b', null, 'Did you write this code? '), 'The agent asks you to confirm that a person wrote all of it. If an agent wrote a part, refuse.') : null,
      h('ul', { class: 'parts' }, v.components.map((x) => h('li', null, h('b', null, x.name), h('span', { class: 'id' }, x.id), answers(x, v.evidence[x.id])))),
      v.tests ? h('div', { class: 'tests' }, h('p', null, h('b', null, 'The agent says that it ran: '), h('code', null, v.tests.command)), h('pre', null, v.tests.result)) : null,
      h('p', { class: 'progress' }, bar, h('b', null, `${v.viewed} / ${v.files.length} viewed`))),
    v.files.map(file),
    h('p', { class: 'hash' }, `The record counts only for this content: ${v.hash}`),
    v.latest ? decisions(c, {
      text: v.authorship ? 'I wrote this code' : 'Record my review',
      body: () => (v.authorship ? { authorship_confirmed: true } : { tests_confirmed: true }),
      blocked: () => (left ? `${left} file${left > 1 ? 's are' : ' is'} not marked as viewed.` : confirm.checked ? null : v.authorship ? 'Confirm the authorship.' : 'Confirm the tests.'),
      extra: h('label', { class: 'check' }, confirm, v.authorship ? 'I wrote all of this code myself.' : 'I ran the tests, or I saw them pass.', ' ', key('t')),
    }) : null);
  return {
    el: h('div', { class: 'three' },
      h('nav', { class: 'outline', 'aria-label': 'Files' }, h('h2', null, `Files ${v.viewed} / ${v.files.length}`), h('ul', null, v.files.map((f, i) => h('li', { class: f.viewed ? 'viewed' : '' }, h('a', { href: `#${fid(f, i)}` }, f.viewed ? '✓ ' : '', name(f), open(f) ? h('span', { class: 'count' }, String(open(f))) : null, h('span', { class: 'plus' }, ` +${f.added}`), h('span', { class: 'minus' }, ` −${f.removed}`)))))),
      body, rail(c)),
    keys: {
      c: comment, h: () => jump(-1), l: () => jump(1),
      v: () => { const here = at(document.activeElement); if (here && waiting) mark(here.f, !here.f.viewed); },
      t: () => { if (waiting) confirm.click(); },
    },
  };
}
