// Builds the agent hub's import payloads (POST /v1/import) from:
//   - the briefing's Flow improvement tab (web/briefing/public/data.js → window.BRIEFING.flows):
//     every improvement (kind "improvement") and every bug found while mapping (kind "bug");
//   - a Linear export (JSON: {issues: [{identifier, title, description, stateType, priority, labels, …}]}).
// Pure functions (no network, no files) — seed.mjs does the I/O, test/agent-hub.test.ts tests these.
// Every text goes through scrub(): the hub must hold no phone numbers, e-mail addresses or secrets.

const DOCS = 'https://docs.blacksnake.my.id/user-flows/features/';

/** Masks what must never sit in the hub. Returns [text, number of masks]. */
export function scrub(text) {
  let n = 0;
  const sub = (re, to) => (s) => s.replace(re, () => (n++, to));
  const out = [
    sub(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '<jwt>'),
    sub(/\b(?:sk|pk|rk|phc|phx|ghp|gho|github_pat|xox[bpas])[-_][A-Za-z0-9_-]{16,}/g, '<token>'),
    sub(/\b[0-9a-f]{32,}\b/gi, '<hex>'),
    sub(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>'),
    sub(/(?<![\d])(?:\+?62|0)[\s-]?8\d(?:[\s-]?\d){7,11}(?!\d)/g, '<phone>'),
  ].reduce((s, f) => f(s), String(text ?? ''));
  return [out, n];
}

/** "**Problem.** text" → ["problem", "text"]. */
function field(line) {
  const m = /^\*\*([^*]+?)[.:]?\*\*[.:]?\s*(.*)$/s.exec(line);
  return m ? [m[1].trim().toLowerCase(), m[2].trim()] : [null, line];
}

/**
 * The flows tab → improvements + bugs. `ranks` (optional) = Map key → {rank, sentence}, key =
 * "<feature slug>|<improvement title>" (the ranked list's own key). Without it, rank = order found.
 */
export function flowItems(flows, ranks = new Map()) {
  const groups = flows.sections.filter((s) => s.id !== 'ranked' && s.id !== 'bugs');
  const slugOfTitle = new Map(groups.map((s) => [s.title, s.id]));
  const items = [];
  let masks = 0;
  const clean = (t) => {
    const [s, n] = scrub(t);
    masks += n;
    return s;
  };
  let order = 0;
  for (const sec of groups) {
    const blocks = sec.blocks;
    for (let i = 0; i < blocks.length; i++) {
      const h = blocks[i].h;
      const m = typeof h === 'string' ? /^\d+\.\s+(.*?)\s+—\s+impact\s+(\w+)\s+·\s+effort\s+(\w+)\s*$/.exec(h) : null;
      if (!m) continue;
      const [, title, impact, effort] = m;
      const ul = Array.isArray(blocks[i + 1]?.ul) ? blocks[i + 1].ul : [];
      const f = Object.fromEntries(ul.map(field).filter(([k]) => k));
      const key = `${sec.id}|${title}`;
      const r = ranks.get(key);
      order++;
      const rank = r?.rank ?? order;
      const sentence = r?.sentence ?? title;
      const context = [
        `Improvement found while mapping the user flow "${sec.title}" on the local E2E stack (2026-11-08).`,
        '',
        `- Do: ${sentence}`,
        `- Original title: ${title}`,
        f.problem && `- Problem: ${f.problem}`,
        f.evidence && `- Evidence: ${f.evidence}`,
        f.suggestion && `- Suggestion: ${f.suggestion}`,
        f['users affected'] && `- Users affected: ${f['users affected']}`,
        f['also seen in'] && `- Also seen in: ${f['also seen in']}`,
        `- Impact ${impact}, effort ${effort}, rank ${rank} of the ranked list (briefing tab Flow improvement).`,
        `- Flow page (who uses it, the flow, the code locations): ${DOCS}${sec.id}/`,
        '',
        'Done when the suggestion works in the dashboard / app / website it names, with tests, and the flow page says so if the flow changed.',
      ]
        .filter(Boolean)
        .join('\n');
      items.push({
        ext: `improvement:${key}`,
        kind: 'improvement',
        title: clean(sentence.replace(/\*\*/g, '')).slice(0, 500),
        body: clean(`${impact} impact, ${effort} effort, rank ${rank} of the ranked flow improvements.`),
        context: clean(context),
        state: 'todo',
        priority: impact === 'high' ? 80 : impact === 'medium' ? 55 : 30,
        labels: ['improvement', `impact:${impact}`, `effort:${effort}`, `area:${sec.id}`],
        data: { rank, impact, effort, feature: sec.id, feature_title: sec.title, original_title: clean(title), docs: `${DOCS}${sec.id}/` },
      });
    }
  }
  // Rank inside each impact band: priority within the band falls with the rank (higher = more urgent).
  const byRank = [...items].sort((a, b) => a.data.rank - b.data.rank);
  byRank.forEach((it, i) => {
    it.priority = Math.max(1, Math.min(99, it.priority + 10 - Math.round((i / Math.max(1, byRank.length - 1)) * 10)));
  });

  const bugs = flows.sections.find((s) => s.id === 'bugs');
  let group = null;
  for (const b of bugs?.blocks ?? []) {
    if (typeof b.h === 'string') group = b.h;
    if (!Array.isArray(b.ul) || !group) continue;
    const slug = slugOfTitle.get(group) ?? 'other';
    for (const line of b.ul) {
      const m = /^\*\*(.+?)\*\*\s*(.*)$/s.exec(line);
      if (!m) continue;
      const title = m[1].replace(/\.$/, '');
      const where = /Where:\s*(.+)$/s.exec(m[2]);
      items.push({
        ext: `flowbug:${slug}|${title}`,
        kind: 'bug',
        title: clean(title).slice(0, 500),
        body: clean(`Bug found while mapping the user flow "${group}" (2026-11-08).`),
        context: clean(
          `Bug found while mapping the user flow "${group}" on the local E2E stack (2026-11-08).\n\n${title}.\n\n${m[2]}\n\nFlow page: ${DOCS}${slug}/\n\nDone when the behaviour follows the rule it breaks today, with a test that fails before the fix.`,
        ),
        state: 'todo',
        priority: 75,
        labels: ['bug', 'found:flow-mapping', `area:${slug}`],
        data: { feature: slug, feature_title: group, where: where ? clean(where[1].trim()) : null, docs: `${DOCS}${slug}/` },
      });
    }
  }
  // Improvements in rank order, then the bugs: new ids follow the rank, so "priority, then id" (the hub's
  // default order) lists them exactly as the ranked list does.
  const improvements = items.filter((i) => i.kind === 'improvement').sort((a, b) => a.data.rank - b.data.rank);
  return { items: [...improvements, ...items.filter((i) => i.kind !== 'improvement')], masks };
}

// The hub's stages: todo → coded → integrated → done (+ cancelled). Work that Linear calls started is still
// todo here: no code is attached to it in the hub yet.
const LINEAR_STATE = { backlog: 'todo', unstarted: 'todo', triage: 'todo', started: 'todo', completed: 'done', canceled: 'cancelled', duplicate: 'cancelled' };
const LINEAR_PRIORITY = { 1: 90, 2: 75, 3: 55, 4: 35, 0: 45 };
const label = (s) => String(s).trim().slice(0, 60);

/** A Linear export → import items (ext linear:<identifier>, parent kept as parent_ext). */
export function linearItems(exported) {
  let masks = 0;
  const clean = (t) => {
    const [s, n] = scrub(t);
    masks += n;
    return s;
  };
  const items = (exported.issues ?? []).map((i) => {
    const truncated = !!i.descriptionTruncated;
    const desc = String(i.description ?? '').replace(/\s*\(truncated, use get_issue[^)]*\)\s*$/i, '');
    const body = `Linear issue ${i.identifier} (${i.url}). State in Linear: ${i.state} (${i.stateType}).`;
    const context = [
      `Linear issue ${i.identifier}: ${i.title}`,
      `Link: ${i.url} · state in Linear: ${i.state}${i.project ? ` · project: ${i.project}` : ''}${(i.labels ?? []).length ? ` · labels: ${i.labels.join(', ')}` : ''}`,
      truncated ? 'The description below is CUT at ~500 characters: read the full text in Linear before you act on it.' : '',
      Array.isArray(i.related) && i.related.length ? `Related issues: ${i.related.join(', ')}` : '',
      '',
      desc || '(Linear has no description for this issue: the title is all there is.)',
    ]
      .filter((x, k) => x !== '' || k === 4)
      .join('\n');
    return {
      ext: `linear:${i.identifier}`,
      kind: 'linear',
      title: clean(`${i.identifier} ${i.title}`).slice(0, 500),
      body: clean(body),
      context: clean(context),
      state: LINEAR_STATE[i.stateType] ?? 'todo',
      priority: LINEAR_PRIORITY[i.priority] ?? 45,
      labels: [...new Set(['linear', ...(i.labels ?? []).map(label), ...(i.project ? [label(`project:${i.project}`)] : [])])].slice(0, 50),
      data: {
        linear: i.identifier,
        url: i.url,
        state: i.state,
        state_type: i.stateType,
        priority_label: i.priorityLabel ?? null,
        project: i.project ?? null,
        created_at: i.createdAt ?? null,
        updated_at: i.updatedAt ?? null,
        completed_at: i.completedAt ?? null,
        canceled_at: i.canceledAt ?? null,
        archived_at: i.archivedAt ?? null,
        description_truncated: truncated,
        related: Array.isArray(i.related) ? i.related.map((x) => `linear:${x}`) : [],
      },
      ...(i.parent ? { parent_ext: `linear:${i.parent}` } : {}),
      ...(Array.isArray(i.blockedBy) && i.blockedBy.length ? { blocked_by_ext: i.blockedBy.map((x) => `linear:${x}`) } : {}),
    };
  });
  return { items, masks };
}

/** Splits a list into import calls of at most n items. */
export function chunks(list, n = 200) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}
