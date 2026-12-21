# Compatibility Review

Read-only reviewers check every deploy order: old code on the new schema, new code on the old schema, and a rollback mid-backfill. A second model family looks for data loss, long locks and unbounded batches. Settle each blocking finding before Verify.
