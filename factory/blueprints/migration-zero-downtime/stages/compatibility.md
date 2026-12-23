# Compatibility Review

Fresh read-only reviewers check every deploy order: old code on the new schema, new code on the old schema, and a rollback mid-backfill. One of them looks for data loss, long locks and unbounded batches. Settle each blocking finding before Verify.
