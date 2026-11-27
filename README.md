# diff-speed-01-run-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/nelsenwiliam/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/nelsenwiliam/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: it returns exactly the same patch for every input, in about half the CPU time. It interns every distinct line to a small integer so the search compares integers instead of strings, runs Myers's greedy search with make.fun's own tie-break (a deletion wins when deletion and insertion reach the same point) on flat Int32Array rows with no object allocated per diagonal, and backtracks through the stored rows to rebuild the identical edit script. Pure Node.js standard library, no dependencies.

## Run it

```sh
MAKEFUN_INPUT_DIR=./input MAKEFUN_OUTPUT_DIR=./output node main.ts
```

It reads every case from `$MAKEFUN_INPUT_DIR/cases.json` (a JSON array of `{id, input}`) and writes `$MAKEFUN_OUTPUT_DIR/answers.json`, one answer per case in order. Without those variables it reads `/input/cases.json` and writes `/output/answers.json`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=jec6kmxh&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
