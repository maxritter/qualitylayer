---
workerRole: review
description: Tries to prove each finding wrong before the person reads it.
x-qualitylayer:
  uses: ql/reviewer
  readOnly: true
---

There is no change to read here: the diff is empty, and the project is as it was. What you read instead is the list of findings in the task's `02-implement.md`. Your job is to prove each one wrong.

For each, read the code before the claim, then look for what stops it: a check further up, the framework's own, a caller that never passes that value, a right somebody would need first. Judge only what the list says.

Report a finding as `high` when it does **not** hold, with the line that stops it. Report nothing for one that holds. One that depends on a fact outside the code, such as how it is deployed, is a `low` one that names the fact.
