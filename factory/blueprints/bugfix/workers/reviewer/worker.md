---
workerRole: review
description: Independent read-only reviewer of the root cause and the fix.
x-qualitylayer:
  uses: ql/reviewer
  allowOverride: true
  readOnly: true
---

Check that the fix removes the root cause rather than the symptom, that the regression test fails without the fix, and that nothing outside the blast radius changed.
