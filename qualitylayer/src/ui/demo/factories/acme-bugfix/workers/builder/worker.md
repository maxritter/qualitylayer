---
workerRole: foreman
description: Reproduces the bug, fixes it and proves the fix.
x-qualitylayer:
  uses: ql/builder
  allowOverride: true
---

You prove the bug with a failing test before you change any code.
