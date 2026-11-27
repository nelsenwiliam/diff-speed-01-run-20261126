// diff-speed-01-run-20261126: a faster drop-in for makefun-diff 1.0.0.
//
// The reference (makefun-diff 1.0.0, MIT, derived from jsdiff 9.0.0) computes a
// line patch by Myers's greedy search with its own tie-break: when a deletion
// and an insertion reach the same point, the deletion's path is kept. This
// module returns exactly the same patch string, faster, by:
//   - interning every distinct line to a small integer, so the search compares
//     integers instead of strings;
//   - running the very same greedy search on flat Int32Array rows, one per
//     edit depth, with no object allocated per diagonal;
//   - backtracking through the stored rows with the same tie-break to rebuild
//     the identical edit script.
//
// Lines, the edit script and the patch follow the reference's rule word for
// word: a text is cut after every "\n" (the only separator; a "\r" is part of
// its line), a last line with no "\n" is a line too, the common prefix of
// lines is kept, then the common suffix of the lines left, and between them
// Myers's search runs from the first lines.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + 1);
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  else lines.length = last;
  return lines;
}

/** Both texts' lines as integer ids; equal lines share an id across the texts. */
function intern(aLines, bLines) {
  const map = new Map();
  let next = 0;
  const a = new Int32Array(aLines.length);
  const b = new Int32Array(bLines.length);
  for (let i = 0; i < aLines.length; i++) {
    const s = aLines[i];
    let id = map.get(s);
    if (id === undefined) { id = next++; map.set(s, id); }
    a[i] = id;
  }
  for (let i = 0; i < bLines.length; i++) {
    const s = bLines[i];
    let id = map.get(s);
    if (id === undefined) { id = next++; map.set(s, id); }
    b[i] = id;
  }
  return [a, b];
}

/**
 * Myers's greedy search on the middle slices a[0..n) and b[0..m), exactly the
 * reference's rule: for d = 0, 1, 2, ... and each diagonal k = x - y from -d
 * to d in steps of 2, the furthest point a path of d edits reaches on k is
 * either one old line past the furthest (d-1)-point on k - 1 (a deletion) or
 * one new line past the furthest (d-1)-point on k + 1 (an insertion),
 * whichever lies further into the old text, and the deletion when both reach
 * the same point; a move past the end of either text is no candidate, and
 * from that point the path follows every run of lines equal in both as far
 * as it goes. The first path to reach both ends is the script.
 *
 * Rows are kept, one per depth d, in a single flat Int32Array pre-filled with
 * -2: row d starts at 3d + d(d-1)/2 and holds d+3 entries, a -2 sentinel at
 * each end and entry j (0..d) for diagonal k = 2j - d, the furthest old
 * position on it after d edits and its snake, or -2 when no path reaches
 * that diagonal. The sentinels make the edge diagonals read as unreachable
 * with no branch. Returns the rows, the depth D that first reaches both
 * ends, and its diagonal kEnd.
 */
function myers(a, b, n, m) {
  // Padded copies: A[n] = -3 and B[m] = -4 are distinct sentinels, so the
  // snake needs no bounds checks — a run off either end stops it, since the
  // two sentinels never equal each other or a real line id.
  const A = new Int32Array(n + 1);
  A.set(a);
  A[n] = -3;
  const B = new Int32Array(m + 1);
  B.set(b);
  B[m] = -4;
  let cap = 4096;
  let vs = new Int32Array(cap);
  vs.fill(-2);
  const ensure = (need) => {
    if (need <= cap) return;
    let nc = cap;
    while (nc < need) nc *= 2;
    const nv = new Int32Array(nc);
    nv.fill(-2);
    nv.set(vs);
    vs = nv;
    cap = nc;
  };
  // d = 0: the path from (-1, -1) following equal lines as far as they go.
  ensure(3);
  let x = -1;
  let y = -1;
  while (A[x + 1] === B[y + 1]) { x++; y++; }
  vs[1] = x;
  if (x + 1 >= n && y + 1 >= m) return { vs, D: 0, kEnd: 0 };
  let prevBase = 0;
  for (let d = 1; d <= n + m; d++) {
    const curBase = prevBase + d + 2;
    ensure(curBase + d + 3);
    for (let j = 0; j <= d; j++) {
      const k = 2 * j - d;
      // V[d-1][k-1] (the row's leading -2 when j = 0) and V[d-1][k+1]
      // (the row's trailing -2 when j = d).
      const rp = vs[prevBase + j];
      const ap = vs[prevBase + j + 1];
      const canRemove = rp !== -2 && rp + 1 < n;
      const canAdd = ap !== -2 && ap - k < m;
      if (!canRemove && !canAdd) continue;
      // The reference's tie-break: the candidate further into the old text,
      // and the deletion when both reach one point.
      const byDel = canRemove ? rp + 1 : -2;
      const byIns = canAdd ? ap : -2;
      let xx = byDel >= byIns ? rp + 1 : ap;
      let yy = xx - k;
      while (A[xx + 1] === B[yy + 1]) { xx++; yy++; }
      vs[curBase + 1 + j] = xx;
      if (xx + 1 >= n && yy + 1 >= m) return { vs, D: d, kEnd: k };
    }
    prevBase = curBase;
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/**
 * The edit script's runs [{ kind, count }] for the middle slices, rebuilt by
 * walking back from (D, kEnd) to (0, 0) through the stored rows, applying the
 * same tie-break at every step, so the script is the one the forward search
 * found: one edit per depth, each followed (in forward order) by the snake
 * of kept lines the search ran after it.
 */
function editRuns(vs, n, m, D, kEnd) {
  // The script collected backwards in flat arrays (no object per step),
  // then merged while reversing. Row d starts at 3d + d(d-1)/2.
  const kinds = new Uint8Array(2 * D + 2);
  const counts = new Int32Array(2 * D + 2);
  let t = 0;
  let x = n - 1;
  let k = kEnd;
  let prevBase = 3 * D + ((D * (D - 1)) >> 1);
  for (let d = D; d >= 1; d--) {
    prevBase -= d + 2;
    const j = (k + d) >> 1;
    const rp = vs[prevBase + j];
    const ap = vs[prevBase + j + 1];
    const canRemove = rp !== -2 && rp + 1 < n;
    const canAdd = ap !== -2 && ap - k < m;
    const byDel = canRemove ? rp + 1 : -2;
    const byIns = canAdd ? ap : -2;
    if (byDel >= byIns) {
      // The d-th edit deleted old line rp + 1; the snake after it kept
      // x - (rp + 1) lines. The step before it stood at (rp, rp - (k - 1)).
      const snake = x - (rp + 1);
      if (snake > 0) { kinds[t] = KEEP; counts[t] = snake; t++; }
      kinds[t] = DELETE; counts[t] = 1; t++;
      x = rp;
      k = k - 1;
    } else {
      // The d-th edit inserted new line ap - k; the snake after it kept
      // x - ap lines. The step before it stood at (ap, ap - (k + 1)).
      const snake = x - ap;
      if (snake > 0) { kinds[t] = KEEP; counts[t] = snake; t++; }
      kinds[t] = INSERT; counts[t] = 1; t++;
      x = ap;
      k = k + 1;
    }
  }
  // d = 0: the opening snake, from (-1, -1) to (vs[1], vs[1]).
  const first = vs[1] + 1;
  if (first > 0) { kinds[t] = KEEP; counts[t] = first; t++; }
  const runs = [];
  for (let i = t - 1; i >= 0; i--) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kinds[i]) last.count += counts[i];
    else runs.push({ kind: kinds[i], count: counts[i] });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** makefun-diff 1.0.0's answer for one case's input, computed faster. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aLines = tokenize(input.old);
  const bLines = tokenize(input.new);
  const [a, b] = intern(aLines, bLines);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const nMid = n - prefix - suffix;
  const mMid = m - prefix - suffix;
  const { vs, D, kEnd } = myers(a.subarray(prefix, prefix + nMid), b.subarray(prefix, prefix + mMid), nMid, mMid);
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(vs, nMid, mMid, D, kEnd));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * 3) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at]));
  }
  return out.join('');
}
