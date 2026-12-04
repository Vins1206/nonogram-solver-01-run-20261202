// Nonogram solver: exact line solving by automaton propagation, plus
// deterministic backtracking search. Reads every instance under the input
// directory and writes a solution grid for each one under the output
// directory. Node standard library only; no clock reads and no randomness,
// so repeated runs on the same set write identical bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

// ---------------------------------------------------------------------------
// Line model
//
// A line of length n with a clue (block lengths) is modelled as a small
// automaton scanned left to right. States:
//   - gap states 0..k: k blocks are fully placed, we are between blocks.
//   - block states: inside block t having placed r of its cells so far.
// transF / transE hold the next state for a filled / empty cell, or -1 when
// that cell value is impossible in the state. accept marks states in which
// the line may legally end.
// ---------------------------------------------------------------------------

interface LineInfo {
  clue: number[];
  n: number;
  states: number;
  transF: Int16Array;
  transE: Int16Array;
  accept: Uint8Array;
}

function buildLine(clue: number[], n: number): LineInfo {
  const k = clue.length;
  let total = 0;
  for (const b of clue) total += b;
  const states = k + 1 + total;
  const transF = new Int16Array(states).fill(-1);
  const transE = new Int16Array(states).fill(-1);
  const accept = new Uint8Array(states);
  // Gap states: empty stays, filled starts the next block.
  for (let t = 0; t <= k; t++) {
    transE[t] = t;
    if (t < k) {
      let off = 0;
      for (let i = 0; i < t; i++) off += clue[i]!;
      transF[t] = k + 1 + off;
    }
  }
  // Block states.
  let off = 0;
  for (let t = 0; t < k; t++) {
    const len = clue[t]!;
    for (let r = 1; r <= len; r++) {
      const id = k + 1 + off + (r - 1);
      if (r < len) {
        transF[id] = id + 1;
      } else {
        transE[id] = t + 1;
      }
    }
    off += len;
  }
  accept[k] = 1;
  if (k > 0) {
    let last = 0;
    for (let i = 0; i < k - 1; i++) last += clue[i]!;
    accept[k + 1 + last + (clue[k - 1]! - 1)] = 1;
  }
  return { clue, n, states, transF, transE, accept };
}

// Scratch forward / backward reachability tables, reused across calls.
let scratchCap = 0;
let fwd = new Uint8Array(0);
let bwd = new Uint8Array(0);

function ensureScratch(need: number): void {
  if (need > scratchCap) {
    scratchCap = need;
    fwd = new Uint8Array(need);
    bwd = new Uint8Array(need);
  }
}

// Deduce every forced cell of one line. Mutates `line` in place.
// Returns -1 on contradiction, 0 when nothing changed, 1 when cells changed.
function solveLine(info: LineInfo, line: Int8Array): number {
  const n = info.n;
  // Fast path: a fully decided line only needs its runs checked against
  // the clue, which is far cheaper than the automaton passes below.
  let hasUnknown = false;
  for (let i = 0; i < n; i++) {
    if (line[i] === UNKNOWN) {
      hasUnknown = true;
      break;
    }
  }
  if (!hasUnknown) {
    let t = 0;
    let run = 0;
    for (let i = 0; i <= n; i++) {
      const v = i < n ? line[i]! : EMPTY;
      if (v === FILLED) {
        run++;
      } else if (run > 0) {
        if (t >= info.clue.length || info.clue[t] !== run) return -1;
        t++;
        run = 0;
      }
    }
    return t === info.clue.length ? 0 : -1;
  }
  const sCount = info.states;
  ensureScratch((n + 1) * sCount);
  const f = fwd;
  const b = bwd;
  f.fill(0, 0, (n + 1) * sCount);
  b.fill(0, 0, (n + 1) * sCount);
  f[0] = 1;
  for (let pos = 0; pos < n; pos++) {
    const base = pos * sCount;
    const next = (pos + 1) * sCount;
    const cell = line[pos]!;
    for (let s = 0; s < sCount; s++) {
      if (f[base + s] === 0) continue;
      if (cell !== FILLED) {
        const ns = info.transE[s]!;
        if (ns >= 0) f[next + ns] = 1;
      }
      if (cell !== EMPTY) {
        const ns = info.transF[s]!;
        if (ns >= 0) f[next + ns] = 1;
      }
    }
  }
  for (let s = 0; s < sCount; s++) {
    if (info.accept[s] === 1) b[n * sCount + s] = 1;
  }
  for (let pos = n - 1; pos >= 0; pos--) {
    const base = pos * sCount;
    const next = (pos + 1) * sCount;
    const cell = line[pos]!;
    for (let s = 0; s < sCount; s++) {
      let ok = 0;
      if (cell !== FILLED) {
        const ns = info.transE[s]!;
        if (ns >= 0 && b[next + ns] === 1) ok = 1;
      }
      if (ok === 0 && cell !== EMPTY) {
        const ns = info.transF[s]!;
        if (ns >= 0 && b[next + ns] === 1) ok = 1;
      }
      b[base + s] = ok;
    }
  }
  let changed = 0;
  for (let pos = 0; pos < n; pos++) {
    if (line[pos] !== UNKNOWN) continue;
    const base = pos * sCount;
    const next = (pos + 1) * sCount;
    let canFill = 0;
    let canEmpty = 0;
    for (let s = 0; s < sCount; s++) {
      if (f[base + s] === 0) continue;
      if (canFill === 0) {
        const ns = info.transF[s]!;
        if (ns >= 0 && b[next + ns] === 1) canFill = 1;
      }
      if (canEmpty === 0) {
        const ns = info.transE[s]!;
        if (ns >= 0 && b[next + ns] === 1) canEmpty = 1;
      }
      if (canFill === 1 && canEmpty === 1) break;
    }
    if (canFill === 0 && canEmpty === 0) return -1;
    if (canFill === 1 && canEmpty === 0) {
      line[pos] = FILLED;
      changed = 1;
    } else if (canEmpty === 1 && canFill === 0) {
      line[pos] = EMPTY;
      changed = 1;
    }
  }
  return changed;
}

// Count the completions of one line, capped, split by the value of one cell.
// Used only to order the two branches of a guess.
let cntF = new Float64Array(0);
let cntB = new Float64Array(0);

function branchCounts(
  info: LineInfo,
  line: Int8Array,
  cellPos: number,
): { fill: number; empty: number } {
  const n = info.n;
  const sCount = info.states;
  const need = (n + 1) * sCount;
  if (cntF.length < need) {
    cntF = new Float64Array(need);
    cntB = new Float64Array(need);
  }
  const CAP = 1e12;
  cntF.fill(0, 0, need);
  cntB.fill(0, 0, need);
  cntF[0] = 1;
  for (let pos = 0; pos < n; pos++) {
    const base = pos * sCount;
    const next = (pos + 1) * sCount;
    const cell = line[pos]!;
    for (let s = 0; s < sCount; s++) {
      const v = cntF[base + s]!;
      if (v === 0) continue;
      if (cell !== FILLED) {
        const ns = info.transE[s]!;
        if (ns >= 0) cntF[next + ns] = Math.min(CAP, cntF[next + ns]! + v);
      }
      if (cell !== EMPTY) {
        const ns = info.transF[s]!;
        if (ns >= 0) cntF[next + ns] = Math.min(CAP, cntF[next + ns]! + v);
      }
    }
  }
  for (let s = 0; s < sCount; s++) {
    if (info.accept[s] === 1) cntB[n * sCount + s] = 1;
  }
  for (let pos = n - 1; pos >= 0; pos--) {
    const base = pos * sCount;
    const next = (pos + 1) * sCount;
    const cell = line[pos]!;
    for (let s = 0; s < sCount; s++) {
      let sum = 0;
      if (cell !== FILLED) {
        const ns = info.transE[s]!;
        if (ns >= 0) sum += cntB[next + ns]!;
      }
      if (cell !== EMPTY) {
        const ns = info.transF[s]!;
        if (ns >= 0) sum += cntB[next + ns]!;
      }
      cntB[base + s] = Math.min(CAP, sum);
    }
  }
  const base = cellPos * sCount;
  const next = (cellPos + 1) * sCount;
  let fill = 0;
  let empty = 0;
  for (let s = 0; s < sCount; s++) {
    const v = cntF[base + s]!;
    if (v === 0) continue;
    const nf = info.transF[s]!;
    if (nf >= 0) fill = Math.min(CAP, fill + v * cntB[next + nf]!);
    const ne = info.transE[s]!;
    if (ne >= 0) empty = Math.min(CAP, empty + v * cntB[next + ne]!);
  }
  return { fill, empty };
}

// ---------------------------------------------------------------------------
// Whole-puzzle solving
// ---------------------------------------------------------------------------

interface Puzzle {
  width: number;
  height: number;
  rowInfo: LineInfo[];
  colInfo: LineInfo[];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const head = lines[0]!.trim().split(/\s+/).map(Number);
  const width = head[0]!;
  const height = head[1]!;
  const parseClue = (raw: string): number[] => {
    const t = raw.trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rowInfo: LineInfo[] = [];
  const colInfo: LineInfo[] = [];
  for (let r = 0; r < height; r++) {
    rowInfo.push(buildLine(parseClue(lines[1 + r] ?? '0'), width));
  }
  for (let c = 0; c < width; c++) {
    colInfo.push(buildLine(parseClue(lines[1 + height + c] ?? '0'), height));
  }
  return { width, height, rowInfo, colInfo };
}

// Propagate line deductions to a fixed point. With seedRow >= 0 only the
// seeded row and column start dirty (the rest of the grid is already at a
// fixed point); with seedRow < 0 every line starts dirty. Returns -1 on
// contradiction, 0 when stuck with unknowns left, 1 when fully decided.
function propagate(
  p: Puzzle,
  grid: Int8Array,
  seedRow: number,
  seedCol: number,
): number {
  const w = p.width;
  const h = p.height;
  const rowDirty = new Uint8Array(h);
  const colDirty = new Uint8Array(w);
  const queue: number[] = [];
  if (seedRow < 0) {
    rowDirty.fill(1);
    colDirty.fill(1);
    for (let r = 0; r < h; r++) queue.push(r);
    for (let c = 0; c < w; c++) queue.push(h + c);
  } else {
    rowDirty[seedRow] = 1;
    colDirty[seedCol] = 1;
    queue.push(seedRow);
    queue.push(h + seedCol);
  }
  const line = new Int8Array(Math.max(w, h));
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++]!;
    if (id < h) {
      const r = id;
      if (rowDirty[r] === 0) continue;
      rowDirty[r] = 0;
      for (let c = 0; c < w; c++) line[c] = grid[r * w + c]!;
      const res = solveLine(p.rowInfo[r]!, line);
      if (res < 0) return -1;
      if (res > 0) {
        for (let c = 0; c < w; c++) {
          const v = line[c]!;
          if (grid[r * w + c] !== v) {
            grid[r * w + c] = v;
            if (colDirty[c] === 0) {
              colDirty[c] = 1;
              queue.push(h + c);
            }
          }
        }
      }
    } else {
      const c = id - h;
      if (colDirty[c] === 0) continue;
      colDirty[c] = 0;
      for (let r = 0; r < h; r++) line[r] = grid[r * w + c]!;
      const res = solveLine(p.colInfo[c]!, line);
      if (res < 0) return -1;
      if (res > 0) {
        for (let r = 0; r < h; r++) {
          const v = line[r]!;
          if (grid[r * w + c] !== v) {
            grid[r * w + c] = v;
            if (rowDirty[r] === 0) {
              rowDirty[r] = 1;
              queue.push(r);
            }
          }
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return 0;
  }
  return 1;
}

interface Search {
  nodes: number;
  limit: number;
  depth: number;
}

function search(p: Puzzle, grid: Int8Array, st: Search): Int8Array | null {
  // The grid arrives already propagated to a fixed point by the caller, so
  // a search node only pays for the lines its own guess disturbs.
  let anyUnknown = false;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) {
      anyUnknown = true;
      break;
    }
  }
  if (!anyUnknown) return grid;
  if (st.nodes >= st.limit) return null;
  const w = p.width;
  const h = p.height;
  const rowUnknown = new Int32Array(h);
  const colUnknown = new Int32Array(w);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      if (grid[r * w + c] === UNKNOWN) {
        rowUnknown[r]!++;
        colUnknown[c]!++;
      }
    }
  }
  // Pick the line with the fewest unknowns; rows win ties.
  let bestIsRow = true;
  let bestLine = -1;
  let bestCount = Infinity;
  for (let r = 0; r < h; r++) {
    const u = rowUnknown[r]!;
    if (u > 0 && u < bestCount) {
      bestCount = u;
      bestLine = r;
      bestIsRow = true;
    }
  }
  for (let c = 0; c < w; c++) {
    const u = colUnknown[c]!;
    if (u > 0 && u < bestCount) {
      bestCount = u;
      bestLine = c;
      bestIsRow = false;
    }
  }
  if (bestLine < 0) return grid;
  // Probing, near the root only: tentatively set each unknown cell of the
  // tightest line and propagate. A value that contradicts itself proves
  // the other value, which is then forced for real; a probe that completes
  // the grid is a solution. Each probe costs one node of budget.
  if (st.depth <= 2 && bestCount <= 10) {
    const cells: number[] = [];
    if (bestIsRow) {
      const r = bestLine;
      for (let c = 0; c < w; c++) {
        if (grid[r * w + c] === UNKNOWN) cells.push(r * w + c);
      }
    } else {
      const c = bestLine;
      for (let r = 0; r < h; r++) {
        if (grid[r * w + c] === UNKNOWN) cells.push(r * w + c);
      }
    }
    for (const idx of cells) {
      let forced = UNKNOWN;
      let contradictions = 0;
      for (const value of [FILLED, EMPTY]) {
        if (st.nodes >= st.limit) return null;
        st.nodes++;
        const trial = new Int8Array(grid);
        trial[idx] = value;
        const tr = Math.floor(idx / w);
        const tc = idx - tr * w;
        const res = propagate(p, trial, tr, tc);
        if (res === 1) return trial;
        if (res < 0) {
          contradictions++;
          forced = value === FILLED ? EMPTY : FILLED;
        }
      }
      if (contradictions === 2) return null;
      if (forced !== UNKNOWN) {
        grid[idx] = forced;
        const fr = Math.floor(idx / w);
        const fc = idx - fr * w;
        const res = propagate(p, grid, fr, fc);
        if (res < 0) return null;
        if (res === 1) return grid;
        // Restart this node on the improved grid.
        return search(p, grid, st);
      }
    }
  }
  // Inside that line, pick the unknown cell whose crossing line is tightest.
  let cellIdx = -1;
  let cellPosInLine = -1;
  let bestCross = Infinity;
  if (bestIsRow) {
    const r = bestLine;
    for (let c = 0; c < w; c++) {
      if (grid[r * w + c] !== UNKNOWN) continue;
      const cross = colUnknown[c]!;
      if (cross < bestCross) {
        bestCross = cross;
        cellIdx = r * w + c;
        cellPosInLine = c;
      }
    }
  } else {
    const c = bestLine;
    for (let r = 0; r < h; r++) {
      if (grid[r * w + c] !== UNKNOWN) continue;
      const cross = rowUnknown[r]!;
      if (cross < bestCross) {
        bestCross = cross;
        cellIdx = r * w + c;
        cellPosInLine = r;
      }
    }
  }
  if (cellIdx < 0) return grid;
  // Order the two values by how many completions of the chosen line use
  // each of them; the likelier value goes first.
  const info = bestIsRow ? p.rowInfo[bestLine]! : p.colInfo[bestLine]!;
  const lineArr = new Int8Array(info.n);
  if (bestIsRow) {
    const r = bestLine;
    for (let c = 0; c < w; c++) lineArr[c] = grid[r * w + c]!;
  } else {
    const c = bestLine;
    for (let r = 0; r < h; r++) lineArr[r] = grid[r * w + c]!;
  }
  const counts = branchCounts(info, lineArr, cellPosInLine);
  const order =
    counts.fill >= counts.empty ? [FILLED, EMPTY] : [EMPTY, FILLED];
  for (const value of order) {
    if (st.nodes >= st.limit) return null;
    st.nodes++;
    const next = new Int8Array(grid);
    next[cellIdx] = value;
    const r = Math.floor(cellIdx / w);
    const c = cellIdx - r * w;
    const res = propagate(p, next, r, c);
    if (res < 0) continue;
    if (res === 1) return next;
    st.depth++;
    const found = search(p, next, st);
    st.depth--;
    if (found !== null) return found;
  }
  return null;
}

function nodeLimit(width: number, height: number): number {
  const area = width * height;
  if (area <= 625) return 20000;
  if (area <= 1600) return 3000;
  if (area <= 2500) return 1500;
  return 900;
}

function solvePuzzle(p: Puzzle): Int8Array {
  const grid = new Int8Array(p.width * p.height).fill(UNKNOWN);
  const st: Search = { nodes: 0, limit: nodeLimit(p.width, p.height), depth: 0 };
  const first = propagate(p, grid, -1, -1);
  if (first === 1) return grid;
  if (first === 0) {
    const found = search(p, grid, st);
    if (found !== null) return found;
  }
  // Search budget exhausted (or, defensively, an inconsistent puzzle):
  // fall back to the propagated partial grid so the instance is still
  // answered in format. Remaining unknowns are filled by satisfying each
  // row greedily against its clue, ignoring the columns.
  const partial =
    first === 0 ? grid : new Int8Array(p.width * p.height).fill(UNKNOWN);
  if (first !== 0) propagate(p, partial, -1, -1);
  const line = new Int8Array(p.width);
  for (let r = 0; r < p.height; r++) {
    for (let c = 0; c < p.width; c++) line[c] = partial[r * p.width + c]!;
    greedyLine(p.rowInfo[r]!, line);
    for (let c = 0; c < p.width; c++) partial[r * p.width + c] = line[c]!;
  }
  return partial;
}

// Fill a line's unknowns with one concrete placement consistent with the
// cells already known, walking the automaton and taking a filled step when
// one can still complete the line, else an empty step.
function greedyLine(info: LineInfo, line: Int8Array): void {
  const n = info.n;
  const sCount = info.states;
  ensureScratch((n + 1) * sCount);
  const b = bwd;
  b.fill(0, 0, (n + 1) * sCount);
  for (let s = 0; s < sCount; s++) {
    if (info.accept[s] === 1) b[n * sCount + s] = 1;
  }
  for (let pos = n - 1; pos >= 0; pos--) {
    const base = pos * sCount;
    const next = (pos + 1) * sCount;
    const cell = line[pos]!;
    for (let s = 0; s < sCount; s++) {
      let ok = 0;
      if (cell !== FILLED) {
        const ns = info.transE[s]!;
        if (ns >= 0 && b[next + ns] === 1) ok = 1;
      }
      if (ok === 0 && cell !== EMPTY) {
        const ns = info.transF[s]!;
        if (ns >= 0 && b[next + ns] === 1) ok = 1;
      }
      b[base + s] = ok;
    }
  }
  let state = 0;
  for (let pos = 0; pos < n; pos++) {
    const next = (pos + 1) * sCount;
    const cell = line[pos]!;
    if (cell !== EMPTY) {
      const ns = info.transF[state]!;
      if (ns >= 0 && b[next + ns] === 1) {
        line[pos] = FILLED;
        state = ns;
        continue;
      }
    }
    if (cell !== FILLED) {
      const ns = info.transE[state]!;
      if (ns >= 0 && b[next + ns] === 1) {
        line[pos] = EMPTY;
        state = ns;
        continue;
      }
    }
    if (line[pos] === UNKNOWN) line[pos] = EMPTY;
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(inputDir).sort();
for (const id of ids) {
  const text = readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8');
  const puzzle = parsePuzzle(text);
  const solved = solvePuzzle(puzzle);
  const rows: string[] = [];
  for (let r = 0; r < puzzle.height; r++) {
    let row = '';
    for (let c = 0; c < puzzle.width; c++) {
      row += solved[r * puzzle.width + c] === FILLED ? '#' : '.';
    }
    rows.push(row);
  }
  mkdirSync(join(outputDir, id), { recursive: true });
  writeFileSync(join(outputDir, id, 'solution.txt'), rows.join('\n') + '\n');
}
