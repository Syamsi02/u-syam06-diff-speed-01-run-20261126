# u-syam06-diff-speed-01-run-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Syamsi02/u-syam06-diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Syamsi02/u-syam06-diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A dependency-free, faster drop-in for makefun-diff 1.0.0: it returns the exact
patch string makefun-diff returns for every `{ old, new }` pair — same line
splitting, same prefix/suffix trim, same Myers greedy search with
deletion-before-insertion on ties, same hunks (3 context lines, runs at most
6 kept lines apart share a hunk) — but several times faster on the
20,000–40,000-line cases. Speed comes from interning lines to small integers
(one Map per case, shared by both texts), keeping the search diagonals in one
flat `Int32Array` (one snapshot per edit depth, no path objects), and building
the patch with one array push per output line and a single join. Nothing is
cached from one case to the next; the only module-level state is the scratch
diagonal buffer, fully overwritten on every run.

Built as an entry for the make.fun bounty "Diff two texts faster, 27 November
2026" (diff-speed-01-run-20261126), as @syam06.

## Files

- `solve.js` — the fast implementation; `run(input)` returns makefun-diff
  1.0.0's patch string for the case's input (no dependencies)
- `main.ts` — the driver: it reads every case from the input directory,
  answers each one with `run`, and writes `answers.json`
- `LICENSE` — MIT

## Run

```sh
MAKEFUN_INPUT_DIR=<dir with cases.json> MAKEFUN_OUTPUT_DIR=<output dir> node main.ts
```

It reads `<input>/cases.json` (a JSON array of `{ id, input }`) and writes
`<output>/answers.json` (a JSON array of the patch strings, one per case, in
order). Node 22 or later. No installs, no network.

<sub>Entered on [make.fun](https://make.fun/?ref=fgwhnby2&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
