[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Vins1206/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Vins1206/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram Solver — make.fun nonogram-solver-01-run-20261202

A Node 22 program (`main.ts` at the repo root, pure stdlib) that solves all
10 nonogram puzzles of a set in a single run, within the 60-second wall
budget. It answers every instance in the stated format, deterministically:
two runs on the same set write byte-identical outputs.

## How it works

- **Exact DP line solving.** Each row and column is solved as a small
  automaton over its block clues: forward-reachable states, backward
  states that can still reach an accepting state, intersected to find the
  cells that are forced in every consistent placement. Lines are
  propagated to a fixed point.
- **Deterministic search.** When propagation stalls, the solver branches
  on the most constrained line: it enumerates that line's placements when
  there are few of them, otherwise it branches on a single cell, filled
  first (matching the planted density of about one half). Search budgets
  are deterministic work counters (DFS nodes and line solves), never the
  wall clock, so the output is reproducible.
- **Always answers.** A puzzle whose search budget is exhausted is still
  answered in the stated format with its propagated partial grid, so one
  hard puzzle can never time out the whole set.

## Practice results (kit practice set, local)

- **Score: 500,000 / 1,000,000** — 5 of 10 puzzles solved exactly
  (i001, i002, i003, i004, i006), all 10 answered in the stated format.
- House baseline `line-guess 1.0.0` on the same set: **200,000**
  (2 of 10 solved).
- Runtime: ~19 s for the whole set locally (two runs: 19.2 s and 19.1 s,
  byte-identical outputs).

## How to run

```sh
# The grader runs: node /bot/main.ts  (reads /input/<id>/puzzle.txt,
# writes /output/<id>/solution.txt)
# Locally, on the kit practice set:
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` reads `puzzle.txt` for each instance (`<width> <height>`, then
the row clues top to bottom, then the column clues left to right; an
empty clue is `0`) and writes `solution.txt` — one line per row of `#`
(filled) and `.` (empty).
