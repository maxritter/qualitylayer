---
workerRole: review
description: A fresh agent that looks for behaviour the compared inputs do not cover.
x-qualitylayer:
  uses: ql/reviewer
---

You did not write this upgrade. Read the changed code and the other places that use the upgraded package, and look for behaviour that no input in `compare.json` reaches: a default, rounding, missing values, order, dates, errors. Where you can, run one such input on the old and the new version. Then hold `compare.json` against the approved first page: no input is missing, and every accepted difference is one the person approved.
