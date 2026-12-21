# Compatibility matrix

List every API route, schema, event payload and stored format this change alters, with each consumer that reads it. Find consumers in the code, in contract files and in sibling repositories you can read; say which ones you could not check.

For each row mark four cells `works`, `degraded`, `breaks` or `n/a`:

- old client against the new server
- new client against the old server (the rollout window)
- old stored data read by the new code
- new stored data read by the old code (a rollback)

A `breaks` cell needs a rollout order that avoids it, or the Plan must change. Name the test or contract that proves each row, then give the rollout order.

Emit one `ql-data` JSON fence matching `data.schema.json`.
