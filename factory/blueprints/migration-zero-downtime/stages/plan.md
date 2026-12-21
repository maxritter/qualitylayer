# Schema & Rollback Plan

Split the change into expand and contract steps so old and new code both run against every intermediate schema. For each step give the migration, the deploy order, the exact rollback, and how long locks are held. Plan the backfill: batch size, throttle, resumability, and the performance budget it must stay within. Say which parity test proves old and new columns agree. The person signs off this plan before any code is written.
