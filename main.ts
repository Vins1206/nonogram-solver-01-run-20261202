// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// Exact DP line solving (every placement consistent with the known cells,
// intersected to find forced cells), propagation to a fixed point, then
// deterministic depth-first search branching on the most constrained line:
// enumerate that line's placements when there are few of them, otherwise
// branch on a single cell (filled first, matching the ~0.5 planted density).
// No clock, no randomness, no network, no environment variation: the only
// budgets are deterministic work counters (DFS nodes and line solves), so
// two runs on the same set write byte-identical outputs. A puzzle whose
// search budget is exhausted is still answered in the stated format with
// its propagated partial grid, so the run never times out the whole set.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Grid cell values.
const UNKNOWN = 0;
const EMPTY = 1;
const FILLED = 2;

// Deterministic work budgets (per puzzle). Chosen so the whole set stays
// far inside the 60 s wall on a 1-CPU grader while still giving hard
// puzzles a real search.
const MAX_NODES = 3000;
const MAX_LINE_SOLVES = 80000;
const MAX_PLACEMENTS = 400;
const COUNT_CAP = 1000000;

type LineInfo = {
  clue: number[];
  n: number;
  states: number;
  transEmpty: Int32Array;
  transFilled: Int32Array;
  accept: Uint8Array;
  revEmpty: number[][];
  revFilled: number[][];
};

function buildLine(clue: number[], n: number): LineInfo {
  const m = clue.length;
  // Gap states: 0..m (k blocks placed, between blocks).
  // In-block states follow: block k, run r (1..clue[k]).
  const prefix: number[] = new Array(m + 1).fill(0);
  for (let k = 0; k < m; k++) prefix[k + 1] = prefix[k] + clue[k];
  const states = (m + 1) + prefix[m];
  const transEmpty = new Int32Array(states).fill(-1);
  const transFilled = new Int32Array(states).fill(-1);
  const accept = new Uint8Array(states);
  const inState = (k: number, r: number): number => (m + 1) + prefix[k] + (r - 1);
  for (let k = 0; k <= m; k++) {
    transEmpty[k] = k; // an empty cell leaves the gap state unchanged
    if (k < m) transFilled[k] = inState(k, 1);
  }
  for (let k = 0; k < m; k++) {
    for (let r = 1; r <= clue[k]; r++) {
      const s = inState(k, r);
      if (r === clue[k]) transEmpty[s] = k + 1;
      if (r < clue[k]) transFilled[s] = inState(k, r + 1);
    }
  }
  accept[m] = 1;
  if (m > 0) accept[inState(m - 1, clue[m - 1])] = 1;
  const revEmpty: number[][] = Array.from({ length: states }, () => []);
  const revFilled: number[][] = Array.from({ length: states }, () => []);
  for (let s = 0; s < states; s++) {
    if (transEmpty[s] >= 0) revEmpty[transEmpty[s]].push(s);
    if (transFilled[s] >= 0) revFilled[transFilled[s]].push(s);
  }
  return { clue, n, states, transEmpty, transFilled, accept, revEmpty, revFilled };
}

type LineResult = {
  contradiction: boolean;
  forced: Int8Array; // UNKNOWN / EMPTY / FILLED per cell
};

type LineScratch = {
  fwd: Uint8Array;
  bwd: Uint8Array;
  fwdList: Int32Array;
  fwdCnt: Int32Array;
  bwdList: Int32Array;
  bwdCnt: Int32Array;
};

// Exact line solve: forward reachable states, backward states that can
// reach an accepting state, then per cell which values occur in some
// placement consistent with the known cells.
function solveLine(info: LineInfo, known: Int8Array, sc: LineScratch): LineResult {
  const { n, states, transEmpty, transFilled, accept } = info;
  const forced = new Int8Array(n);
  const { fwd, bwd } = sc;
  fwd.fill(0, 0, (n + 1) * states);
  fwd[0] = 1;
  for (let i = 0; i < n; i++) {
    const base = i * states;
    const next = (i + 1) * states;
    const k = known[i];
    for (let s = 0; s < states; s++) {
      if (!fwd[base + s]) continue;
      if (k !== FILLED) {
        const e = transEmpty[s];
        if (e >= 0) fwd[next + e] = 1;
      }
      if (k !== EMPTY) {
        const f = transFilled[s];
        if (f >= 0) fwd[next + f] = 1;
      }
    }
  }
  bwd.fill(0, 0, (n + 1) * states);
  for (let s = 0; s < states; s++) bwd[n * states + s] = accept[s];
  for (let i = n - 1; i >= 0; i--) {
    const base = i * states;
    const next = (i + 1) * states;
    const k = known[i];
    for (let s = 0; s < states; s++) {
      let ok = 0;
      if (k !== FILLED) {
        const e = transEmpty[s];
        if (e >= 0 && bwd[next + e]) ok = 1;
      }
      if (!ok && k !== EMPTY) {
        const f = transFilled[s];
        if (f >= 0 && bwd[next + f]) ok = 1;
      }
      bwd[base + s] = ok;
    }
  }
  if (!bwd[0]) return { contradiction: true, forced };
  for (let i = 0; i < n; i++) {
    const base = i * states;
    const next = (i + 1) * states;
    const k = known[i];
    let canEmpty = false;
    let canFilled = false;
    for (let s = 0; s < states; s++) {
      if (!fwd[base + s]) continue;
      if (k !== FILLED) {
        const e = transEmpty[s];
        if (e >= 0 && bwd[next + e]) canEmpty = true;
      }
      if (k !== EMPTY) {
        const f = transFilled[s];
        if (f >= 0 && bwd[next + f]) canFilled = true;
      }
      if (canEmpty && canFilled) break;
    }
    if (!canEmpty && !canFilled) return { contradiction: true, forced };
    forced[i] = canEmpty && !canFilled ? EMPTY : !canEmpty && canFilled ? FILLED : UNKNOWN;
  }
  return { contradiction: false, forced };
}

// Number of placements of a line consistent with `known`, capped.
// Only used when choosing a branch line, never inside propagation.
function countPlacements(info: LineInfo, known: Int8Array, cnt: Float64Array): number {
  const { n, states, transEmpty, transFilled, accept } = info;
  cnt.fill(0, 0, (n + 1) * states);
  cnt[0] = 1;
  for (let i = 0; i < n; i++) {
    const base = i * states;
    const next = (i + 1) * states;
    const k = known[i];
    for (let s = 0; s < states; s++) {
      const c = cnt[base + s];
      if (!c) continue;
      if (k !== FILLED) {
        const e = transEmpty[s];
        if (e >= 0) cnt[next + e] = Math.min(COUNT_CAP, cnt[next + e] + c);
      }
      if (k !== EMPTY) {
        const f = transFilled[s];
        if (f >= 0) cnt[next + f] = Math.min(COUNT_CAP, cnt[next + f] + c);
      }
    }
  }
  let count = 0;
  for (let s = 0; s < states; s++) {
    if (accept[s]) count = Math.min(COUNT_CAP, count + cnt[n * states + s]);
  }
  return count;
}

// Enumerate every placement of a line consistent with `known`, filled
// transitions first (dense-first, matching the planted density), up to
// `limit` placements. Caller only calls this when the count is small.
function enumeratePlacements(info: LineInfo, known: Int8Array, limit: number, bwd: Uint8Array): Int8Array[] {
  const { n, states, transEmpty, transFilled, accept } = info;
  bwd.fill(0, 0, (n + 1) * states);
  for (let s = 0; s < states; s++) bwd[n * states + s] = accept[s];
  for (let i = n - 1; i >= 0; i--) {
    const base = i * states;
    const next = (i + 1) * states;
    const k = known[i];
    for (let s = 0; s < states; s++) {
      let ok = 0;
      if (k !== FILLED) {
        const e = transEmpty[s];
        if (e >= 0 && bwd[next + e]) ok = 1;
      }
      if (!ok && k !== EMPTY) {
        const f = transFilled[s];
        if (f >= 0 && bwd[next + f]) ok = 1;
      }
      bwd[base + s] = ok;
    }
  }
  const out: Int8Array[] = [];
  const cur = new Int8Array(n);
  const walk = (i: number, s: number): void => {
    if (out.length >= limit) return;
    if (i === n) {
      if (accept[s]) out.push(cur.slice());
      return;
    }
    const k = known[i];
    const next = (i + 1) * states;
    if (k !== EMPTY) {
      const f = transFilled[s];
      if (f >= 0 && bwd[next + f]) {
        cur[i] = FILLED;
        walk(i + 1, f);
      }
    }
    if (out.length >= limit) return;
    if (k !== FILLED) {
      const e = transEmpty[s];
      if (e >= 0 && bwd[next + e]) {
        cur[i] = EMPTY;
        walk(i + 1, e);
      }
    }
  };
  walk(0, 0);
  return out;
}

type Puzzle = { width: number; height: number; rows: number[][]; cols: number[][] };

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

class Solver {
  width: number;
  height: number;
  rowInfos: LineInfo[];
  colInfos: LineInfo[];
  lineSolves = 0;
  nodes = 0;
  aborted = false;
  rowKnown: Int8Array;
  colKnown: Int8Array;
  lineScratch: LineScratch;
  scratchCnt: Float64Array;

  constructor(p: Puzzle) {
    this.width = p.width;
    this.height = p.height;
    this.rowInfos = p.rows.map((c) => buildLine(c, p.width));
    this.colInfos = p.cols.map((c) => buildLine(c, p.height));
    this.rowKnown = new Int8Array(p.width);
    this.colKnown = new Int8Array(p.height);
    let maxScratch = 0;
    let maxN = 0;
    for (const info of [...this.rowInfos, ...this.colInfos]) {
      maxScratch = Math.max(maxScratch, (info.n + 1) * info.states);
      maxN = Math.max(maxN, info.n);
    }
    this.lineScratch = {
      fwd: new Uint8Array(maxScratch),
      bwd: new Uint8Array(maxScratch),
      fwdList: new Int32Array(maxScratch),
      fwdCnt: new Int32Array(maxN + 1),
      bwdList: new Int32Array(maxScratch),
      bwdCnt: new Int32Array(maxN + 1),
    };
    this.scratchCnt = new Float64Array(maxScratch);
  }

  // Propagate line solving to a fixed point on `grid` (mutated in place).
  // Returns 'solved' | 'stuck' | 'contradiction'.
  propagate(grid: Int8Array): string {
    const W = this.width;
    const H = this.height;
    const queue: number[] = [];
    const inQueue = new Uint8Array(H + W);
    const enqueueRow = (y: number): void => {
      if (!inQueue[y]) { inQueue[y] = 1; queue.push(y); }
    };
    const enqueueCol = (x: number): void => {
      if (!inQueue[H + x]) { inQueue[H + x] = 1; queue.push(H + x); }
    };
    for (let y = 0; y < H; y++) enqueueRow(y);
    for (let x = 0; x < W; x++) enqueueCol(x);
    let head = 0;
    while (head < queue.length) {
      const id = queue[head++];
      if (id < H) {
        const y = id;
        inQueue[y] = 0;
        for (let x = 0; x < W; x++) this.rowKnown[x] = grid[y * W + x];
        if (this.lineSolves >= MAX_LINE_SOLVES) { this.aborted = true; return 'stuck'; }
        this.lineSolves++;
        const r = solveLine(this.rowInfos[y], this.rowKnown, this.lineScratch);
        if (r.contradiction) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (r.forced[x] !== UNKNOWN && grid[y * W + x] !== r.forced[x]) {
            grid[y * W + x] = r.forced[x];
            enqueueCol(x);
          }
        }
      } else {
        const x = id - H;
        inQueue[H + x] = 0;
        for (let y = 0; y < H; y++) this.colKnown[y] = grid[y * W + x];
        if (this.lineSolves >= MAX_LINE_SOLVES) { this.aborted = true; return 'stuck'; }
        this.lineSolves++;
        const r = solveLine(this.colInfos[x], this.colKnown, this.lineScratch);
        if (r.contradiction) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (r.forced[y] !== UNKNOWN && grid[y * W + x] !== r.forced[y]) {
            grid[y * W + x] = r.forced[y];
            enqueueRow(y);
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return 'solved';
  }

  // Most constrained line: fewest unknown cells (rows first on a tie).
  pickLine(grid: Int8Array): { isRow: boolean; index: number; unknowns: number[] } | null {
    const W = this.width;
    const H = this.height;
    let best: { isRow: boolean; index: number; unknowns: number[] } | null = null;
    for (let y = 0; y < H; y++) {
      const unknowns: number[] = [];
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) unknowns.push(x);
      if (unknowns.length > 0 && (!best || unknowns.length < best.unknowns.length)) {
        best = { isRow: true, index: y, unknowns };
      }
    }
    for (let x = 0; x < W; x++) {
      const unknowns: number[] = [];
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) unknowns.push(y);
      if (unknowns.length > 0 && (!best || unknowns.length < best.unknowns.length)) {
        best = { isRow: false, index: x, unknowns };
      }
    }
    return best;
  }

  dfs(grid: Int8Array): Int8Array | null {
    this.nodes++;
    if (this.nodes > MAX_NODES || this.aborted) { this.aborted = true; return null; }
    const status = this.propagate(grid);
    if (status === 'solved') return grid;
    if (status === 'contradiction' || this.aborted) return null;
    const pick = this.pickLine(grid);
    if (!pick) return grid;
    const W = this.width;
    if (pick.isRow) {
      const y = pick.index;
      for (let x = 0; x < W; x++) this.rowKnown[x] = grid[y * W + x];
      const info = this.rowInfos[y];
      const count = countPlacements(info, this.rowKnown, this.scratchCnt);
      if (count <= MAX_PLACEMENTS) {
        const placements = enumeratePlacements(info, this.rowKnown, count + 1, this.lineScratch.bwd);
        for (const pl of placements) {
          const child = grid.slice();
          for (let x = 0; x < W; x++) child[y * W + x] = pl[x];
          const solved = this.dfs(child);
          if (solved) return solved;
          if (this.aborted) return null;
        }
        return null;
      }
    } else {
      const x = pick.index;
      for (let y = 0; y < this.height; y++) this.colKnown[y] = grid[y * W + x];
      const info = this.colInfos[x];
      const count = countPlacements(info, this.colKnown, this.scratchCnt);
      if (count <= MAX_PLACEMENTS) {
        const placements = enumeratePlacements(info, this.colKnown, count + 1, this.lineScratch.bwd);
        for (const pl of placements) {
          const child = grid.slice();
          for (let y = 0; y < this.height; y++) child[y * W + x] = pl[y];
          const solved = this.dfs(child);
          if (solved) return solved;
          if (this.aborted) return null;
        }
        return null;
      }
    }
    // Wide line: branch on its first unknown cell, filled first.
    const cell = pick.unknowns[0];
    const idx = pick.isRow ? pick.index * W + cell : cell * W + pick.index;
    for (const v of [FILLED, EMPTY]) {
      const child = grid.slice();
      child[idx] = v;
      const solved = this.dfs(child);
      if (solved) return solved;
      if (this.aborted) return null;
    }
    return null;
  }

  solve(): Int8Array {
    const grid = new Int8Array(this.width * this.height);
    const solved = this.dfs(grid);
    return solved ?? grid;
  }
}

function gridText(p: Puzzle, grid: Int8Array): string {
  const lines: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

for (const id of readdirSync(INPUT_DIR).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
  const grid = new Solver(puzzle).solve();
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridText(puzzle, grid));
}
