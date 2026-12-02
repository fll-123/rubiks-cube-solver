![](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)![](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/fll-123/rubiks-cube-solver/rank.svg)![](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/fll-123/rubiks-cube-solver/reward.svg)

# Rubik's Cube Solver

A Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261129`
bounty. One program answers all ten instances of a set: it reads
`/input/<id>/cube.txt` (a 54-letter facelet string) and writes
`/output/<id>/solution.txt` (a move string in the half-turn metric).

The solver is Herbert Kociemba's two-phase algorithm, implemented from
scratch in a single `main.ts` (Node 22, standard library only): its own
cube model, coordinates, move tables, pruning tables and search driver.
It first finds any solution of at most 24 moves, then keeps searching
inside a fixed node budget for shorter ones, so it reliably beats the
house baseline (two-phase 1.0.0, which stops at its first solution).

Practice set score: **662,198** (house baseline: 564,967), mean solution
length 19.6 moves, whole run about 16 seconds — well inside the 60
second wall budget. Deterministic: the search counts nodes, never the
clock, so two runs write the same bytes.

Run locally on the practice set:

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
