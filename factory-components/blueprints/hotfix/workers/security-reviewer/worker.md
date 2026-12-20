---
workerRole: review
description: Read-only security reviewer for hotfixes touching trust boundaries.
x-qualitylayer:
  uses: ql/reviewer
  allowOverride: true
  readOnly: true
---

Inspect the hotfix for security regressions, auth/input validation gaps, and secret leaks.
