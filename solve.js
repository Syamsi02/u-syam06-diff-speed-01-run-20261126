// Faster drop-in for makefun-diff 1.0.0 (MIT, see LICENSE).
//
// run(input) returns exactly the patch string makefun-diff 1.0.0 returns for
// { old, new }: same line splitting (only "\n" separates; a "\r" is part of
// its line; a last line with no "\n" is a line too), same common prefix then
// suffix trim, same Myers greedy search (furthest into the old text on each
// diagonal, deletion before insertion on a tie, never past either text's end,
// no edge pruning, snakes followed as far as they go, first path to reach
// both ends wins), same hunks (3 context lines, runs at most 6 kept lines
// apart share a hunk), same header and "%" marker for a line with no
// trailing newline.
//
// Speed comes from three changes over the reference, none of which changes
// the result:
//  1. Lines are interned to small integers (one Map per call, shared by both
//     texts), so every line comparison in the search is an integer compare.
//     The only lines that can lack a trailing newline are the last lines of
//     the two texts, so they get fresh ids that nothing else can match
//     unless both texts end bare on the same line.
//  2. The search keeps its diagonals in one flat Int32Array (row d at
//     offset d*d, slot k+d, holding x with -1 meaning a dead diagonal),
//     one snapshot per d, instead of a linked list of path objects per
//     (d, k). The backtrack re-derives each step from the snapshots with
//     the reference's exact candidate and tie-break rules.
//  3. No string is built in the hot loops; the patch is assembled from the
//     split parts with one array push per output line and a single join.
//
// Nothing is cached from one case to the next: the only module-level state
// is the scratch diagonal buffer, fully overwritten on every run. Pure
// Node.js standard library, no I/O, no network.

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Scratch diagonal buffer, reused across calls (never read before written). */
let vBuf = new Int32Array(1 << 24);
let vCap = 1 << 24;

function ensureV(need) {
  if (need <= vCap) return vBuf;
  let c = vCap;
  while (c < need) c *= 2;
  const next = new Int32Array(c);
  next.set(vBuf);
  vBuf = next;
  vCap = c;
  return vBuf;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;

  // --- tokenize + intern -------------------------------------------------
  // Split on "\n" only. parts[i] is line i without its "\n"; the last part
  // is "" exactly when the text ends with "\n" (or is empty), in which case
  // it is not a line. A line has a trailing newline unless it is the last
  // line of a text that does not end with one.
  const aParts = oldText.split('\n');
  const bParts = newText.split('\n');
  const n = aParts.length - (aParts[aParts.length - 1] === '' ? 1 : 0);
  const m = bParts.length - (bParts[bParts.length - 1] === '' ? 1 : 0);
  const oldBare = n > 0 && oldText.charCodeAt(oldText.length - 1) !== 10;
  const newBare = m > 0 && newText.charCodeAt(newText.length - 1) !== 10;

  const ids = new Map();
  let nextId = 0;
  const A = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const p = aParts[i];
    let id = ids.get(p);
    if (id === undefined) { id = nextId++; ids.set(p, id); }
    A[i] = id;
  }
  const B = new Int32Array(m);
  for (let j = 0; j < m; j++) {
    const p = bParts[j];
    let id = ids.get(p);
    if (id === undefined) { id = nextId++; ids.set(p, id); }
    B[j] = id;
  }
  // A bare last line ("abc", no "\n") is a different line from every line
  // that ends with "\n", including one with the same text. Give bare last
  // lines fresh ids; the two share one only when both texts end bare on
  // the same line, which is exactly when they are equal.
  if (oldBare && newBare && A[n - 1] === B[m - 1]) {
    const f = nextId++;
    A[n - 1] = f;
    B[m - 1] = f;
  } else {
    if (oldBare) A[n - 1] = nextId++;
    if (newBare) B[m - 1] = nextId++;
  }

  // --- common prefix, then common suffix of what is left ----------------
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const a0 = prefix;
  const a1 = n - suffix;
  const b0 = prefix;
  const b1 = m - suffix;
  const N = a1 - a0;
  const M = b1 - b0;

  // --- Myers greedy search over the middle -------------------------------
  // V[d][k] (row d at V[d*d + k + d]) is x after the snake, x the old lines
  // consumed, k = x - y, -1 when the diagonal is dead at that d. Only the
  // diagonal k = N - M can ever reach both ends, but every diagonal feeds
  // its neighbours, so the whole triangle is searched, exactly as the
  // reference searches it (same order, same candidate and tie-break rules).
  // The middle slices as their own arrays with a sentinel tail each (-1 and
  // -2, never a real line id): the snake loop then needs no bounds checks,
  // since a sentinel can never equal a real id or the other sentinel.
  const As = new Int32Array(N + 1);
  As.set(A.subarray(a0, a1));
  As[N] = -1;
  const Bs = new Int32Array(M + 1);
  Bs.set(B.subarray(b0, b1));
  Bs[M] = -2;
  let V = vBuf;
  let D = 0;
  let finalK = 0;
  let x = 0;
  let y = 0;
  while (As[x] === Bs[y]) { x++; y++; }
  V[0] = x;
  if (x < N || y < M) {
    outer: for (let d = 1; ; d++) {
      if (d * d + 2 * d + 1 > vCap) V = ensureV((d + 1) * (d + 1));
      const ro = d * d;
      const po = (d - 1) * (d - 1);
      let rj = ro;
      let pj = po - 2;
      for (let k = -d; k <= d; k += 2, rj += 2, pj += 2) {
        // Deletion candidate: previous diagonal k-1, one old line further.
        // Allowed only when that diagonal lived and still has an old line.
        let xDel = -1;
        let canDel = false;
        if (k > -d) {
          const v = V[pj];
          if (v >= 0 && v < N) { canDel = true; xDel = v; }
        }
        // Insertion candidate: previous diagonal k+1, one new line further.
        // Allowed only when that diagonal lived and still has a new line.
        let xAdd = -1;
        let canAdd = false;
        if (k < d) {
          const v = V[pj + 2];
          if (v >= 0 && v - (k + 1) < M) { canAdd = true; xAdd = v; }
        }
        if (!canDel && !canAdd) { V[rj] = -1; continue; }
        // The candidate further into the old text; the deletion on a tie.
        let nx = (canDel && (!canAdd || xDel + 1 >= xAdd)) ? xDel + 1 : xAdd;
        let ny = nx - k;
        if (As[nx] === Bs[ny]) {
          do { nx++; ny++; } while (As[nx] === Bs[ny]);
        }
        V[rj] = nx;
        if (nx >= N && ny >= M) { D = d; finalK = k; break outer; }
      }
    }
  }

  // --- backtrack: runs in reverse, then flipped and merged ---------------
  // At depth d the step is re-derived from row d-1 with the same candidate
  // and tie-break rules the forward pass used; the snake before it is the
  // gap between the post-step point and the stored post-snake point.
  const rev = [];
  x = N;
  y = M;
  let k = finalK;
  for (let d = D; d >= 1; d--) {
    const po = (d - 1) * (d - 1);
    const pj = po + k + d - 2;
    let xDel = -1;
    let canDel = false;
    if (k > -d) {
      const v = V[pj];
      if (v >= 0 && v < N) { canDel = true; xDel = v; }
    }
    let xAdd = -1;
    let canAdd = false;
    if (k < d) {
      const v = V[pj + 2];
      if (v >= 0 && v - (k + 1) < M) { canAdd = true; xAdd = v; }
    }
    let isDel;
    let px;
    let py;
    if (canDel && (!canAdd || xDel + 1 >= xAdd)) {
      isDel = true;
      px = xDel;
      py = xDel - (k - 1);
    } else {
      isDel = false;
      px = xAdd;
      py = xAdd - (k + 1);
    }
    const keeps = x - (isDel ? px + 1 : px);
    if (keeps > 0) rev.push([KEEP, keeps]);
    rev.push([isDel ? DELETE : INSERT, 1]);
    x = px;
    y = py;
    k = isDel ? k - 1 : k + 1;
  }
  if (x > 0) rev.push([KEEP, x]);

  // Flip to forward order, merging runs of the same kind (the reference
  // merges them the same way), with the prefix and suffix keeps attached.
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  };
  pushRun(KEEP, prefix);
  for (let i = rev.length - 1; i >= 0; i--) pushRun(rev[i][0], rev[i][1]);
  pushRun(KEEP, suffix);

  // --- change runs, hunks, patch (the reference's rules, verbatim) -------
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const kind = runs[i][0];
    const count = runs[i][1];
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }

  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) {
        out.push(at < n - 1 || !oldBare ? `=${aParts[at]}\n` : `=${aParts[at]}\n%\n`);
      }
      for (let i = 0; i < c.dels; i++) {
        const li = c.o + i;
        out.push(li < n - 1 || !oldBare ? `-${aParts[li]}\n` : `-${aParts[li]}\n%\n`);
      }
      for (let i = 0; i < c.ins; i++) {
        const li = c.p + i;
        out.push(li < m - 1 || !newBare ? `+${bParts[li]}\n` : `+${bParts[li]}\n%\n`);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      out.push(at < n - 1 || !oldBare ? `=${aParts[at]}\n` : `=${aParts[at]}\n%\n`);
    }
  }
  return out.join('');
}
