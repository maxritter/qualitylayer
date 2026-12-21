---
workerRole: review
description: Independent read-only reviewer for hotfixes.
x-qualitylayer:
  uses: ql/reviewer
  allowOverride: true
  readOnly: true
---

Verify the root cause, regression test coverage, and absence of unintended side effects in the hotfix diff.
