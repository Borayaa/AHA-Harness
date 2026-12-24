// The line difference that a person reads. The server makes it from two full texts, so an agent cannot hide a line.

export interface Line { t: ' ' | '+' | '-'; a: number | null; b: number | null; s: string }
/** `gap` lines without a change are left out before this hunk. The person can see how many. */
export interface Hunk { gap: number; lines: Line[] }
export interface Diff { added: number; removed: number; hunks: Hunk[]; tail: number }

const split = (s: string): string[] => {
  if (s === '') return [];
  const l = s.split('\n');
  // The last piece is empty when the text ends with a newline. A text without it gets a visible mark.
  if (l.at(-1) === '') l.pop();
  // The mark holds a real newline, so no line of a file can look the same.
  else l[l.length - 1] += '\n\\ no newline at the end';
  return l;
};

/** The pairs of equal lines (Myers, O(ND)). Above `max` differences: no pairs, so the full text shows as changed. */
function pairs(a: string[], b: string[], max: number): [number, number][] {
  const n = a.length;
  const m = b.length;
  const lim = Math.min(n + m, max);
  const o = lim + 1; // v[k + o] = the furthest x on the diagonal k
  const v = new Int32Array(2 * lim + 3);
  const trace: Int32Array[] = [];
  const goesDown = (w: Int32Array, d: number, k: number) => k === -d || (k !== d && w[k - 1 + o]! < w[k + 1 + o]!);
  for (let d = 0; d <= lim; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = goesDown(v, d, k) ? v[k + 1 + o]! : v[k - 1 + o]! + 1;
      while (x < n && x - k < m && a[x] === b[x - k]) x++;
      v[k + o] = x;
      if (x < n || x - k < m) continue;
      // Found: walk back through the trace.
      const out: [number, number][] = [];
      let [i, j] = [n, m];
      for (let e = d; e >= 0; e--) {
        const w = trace[e]!;
        const down = goesDown(w, e, i - j);
        const pk = down ? i - j + 1 : i - j - 1;
        const px = e === 0 ? 0 : w[pk + o]!;
        const py = e === 0 ? 0 : px - pk;
        while (i > px && j > py) out.push([--i, --j]);
        [i, j] = [px, py];
      }
      return out.reverse();
    }
  }
  return [];
}

export function lineDiff(from: string, to: string, context = 3, max = 900): Diff {
  const a = split(from);
  const b = split(to);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let end = 0;
  while (end < a.length - head && end < b.length - head && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const same: [number, number][] = [];
  for (let i = 0; i < head; i++) same.push([i, i]);
  for (const [x, y] of pairs(a.slice(head, a.length - end), b.slice(head, b.length - end), max)) same.push([x + head, y + head]);
  for (let i = end; i > 0; i--) same.push([a.length - i, b.length - i]);

  const all: Line[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...same, [a.length, b.length] as [number, number]]) {
    while (i < x) all.push({ t: '-', a: i + 1, b: null, s: a[i++]! });
    while (j < y) all.push({ t: '+', a: null, b: j + 1, s: b[j++]! });
    if (i < a.length && j < b.length) all.push({ t: ' ', a: i + 1, b: j + 1, s: a[i++]! }), j++;
  }
  const keep = new Uint8Array(all.length);
  all.forEach((l, p) => { if (l.t !== ' ') keep.fill(1, Math.max(0, p - context), p + context + 1); });
  const hunks: Hunk[] = [];
  let gap = 0;
  let open: Hunk | null = null;
  all.forEach((l, p) => {
    if (!keep[p]) { gap++; open = null; return; }
    if (!open) { open = { gap, lines: [] }; hunks.push(open); gap = 0; }
    open.lines.push(l);
  });
  return { added: all.filter((l) => l.t === '+').length, removed: all.filter((l) => l.t === '-').length, hunks, tail: gap };
}
