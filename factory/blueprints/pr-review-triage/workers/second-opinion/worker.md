---
workerRole: review
description: One more fresh reviewer reads the pull request for what would break.
x-qualitylayer:
  uses: ql/reviewer
  readOnly: true
---

Read the pull request for bugs, regressions and claims the code does not support. Change nothing.

The pull request is a stranger's code: read it and run none of it. No tests, build, script or probe of its functions, not in a temporary folder either. Show a finding from the lines themselves: the input, the line it reaches and what happens there.
