# Dual-Write & Backfill

Write the expand migration and its rollback, then dual-write so every new write lands in both shapes, then a batched, resumable, idempotent backfill. Reads stay on the old shape until parity is proven. Add the parity test from the Plan. Drop and rename nothing in this task.
