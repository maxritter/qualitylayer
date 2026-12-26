---
workerRole: review
description: A fresh agent that recalculates sample rows from the input, without the new code.
x-qualitylayer:
  uses: ql/reviewer
---

You did not write this change. Take a row or two from each group of differences in `.qualitylayer/compare/result.json` and work out their new value from the input yourself, without the new code or its tests. Then hold `compare.json` against the approved Plan: each reason is one the person agreed to, and no output that someone reads is missing from it.
