[![nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202-rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202-reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

A nonogram (paint-by-numbers) solver written in TypeScript for Node 22,
using only the Node standard library. It reads a set of puzzles and writes
one solution grid per puzzle.

## What it does

Each puzzle gives the block lengths of every row and column. The solver
finds a grid of filled (`#`) and empty (`.`) cells that satisfies every
clue:

- Every line (row or column) is modelled as a small automaton whose states
  track progress through the clue's blocks. A forward and backward
  reachability pass over that automaton deduces every cell the line forces,
  and those deductions propagate between rows and columns to a fixed point.
- The puzzles are chosen so line solving alone cannot finish them, so the
  solver then searches: near the root it probes the tightest line's cells
  (a tentative value that contradicts itself proves the other value), and
  it branches on a cell of the most constrained line
  (fewest undecided cells, tightest crossing line), tries the value used by
  more of that line's completions first, and backtracks on contradiction.
- The search budget is counted in search nodes, never by the clock, and
  there is no randomness, so two runs on the same set write identical
  bytes. If a puzzle's budget runs out, the propagated partial grid is
  completed row by row so the instance is still answered in format.

## How to run

The program reads instances from `/input/<id>/puzzle.txt` and writes
`/output/<id>/solution.txt`, creating the output directories itself. The
locations can be overridden with environment variables:

```
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

`puzzle.txt` holds the width and height on its first line, then one line of
space-separated block lengths per row, top to bottom, then one per column,
left to right; an empty line's clue is written as `0`. `solution.txt` holds
one line per row of `#` and `.` characters.
