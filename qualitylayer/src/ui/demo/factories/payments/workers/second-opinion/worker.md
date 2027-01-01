---
description: Another model family reads the Plan or the built change for what would break.
workerRole: review
x-qualitylayer:
  uses: ql/reviewer       # which CLI and model reads whose work is the machine's pairing, never this file's
  readOnly: true
---
Read for bugs, regressions, claims the code does not support and tests that would pass without the
change. Change nothing.
