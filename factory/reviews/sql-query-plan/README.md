# SQL and query plans

`ql/review/sql-query-plan` is a read-only review lens for ORM code, raw SQL and migrations.

| Looks for | Typical fix |
| --- | --- |
| N+1 queries | Join, `selectinload` / `prefetch_related`, one `IN (...)` |
| Missing indexes on new filters, joins, sorts | Index with the right column order |
| Unbounded scans | `LIMIT`, keyset pagination, streaming |
| Lock-heavy DDL | `CREATE INDEX CONCURRENTLY`, add nullable then backfill in batches |
| String-built SQL | Bound parameters |

With a reachable read-only database it quotes `EXPLAIN` output as evidence. Blocks on **critical** and **high**.

```yaml
x-qualitylayer:
  reviews:
    sql:
      component: ql/review/sql-query-plan
      when: { changed: ["**/*.sql", "**/migrations/**", "**/alembic/**", "**/models/**", "**/repositories/**"] }
      required: true
blueprint:
  stages:
    reviews:
      x-qualitylayer: { parallel: [code, security, sql] }   # the stage that runs it
```
