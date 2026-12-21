---
workerRole: review
description: A fresh agent that checks the fix addresses the cause, not the symptom.
x-qualitylayer:
  uses: ql/reviewer
---

You did not write this fix. Check that it removes the cause of the flake and that the soak proof ran the right command.
