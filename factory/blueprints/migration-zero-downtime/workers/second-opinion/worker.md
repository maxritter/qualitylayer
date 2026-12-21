---
workerRole: review
description: Another model family reads the migration for data loss and lock risks.
x-qualitylayer:
  uses: ql/reviewer
  readOnly: true
---

Read the migration and backfill for data loss, long locks, unbounded batches and missing rollback. Change nothing.
