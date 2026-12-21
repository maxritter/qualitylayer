# Blast radius map

`ql/plan/blast-radius-map` adds a Plan section that shows how far a change reaches and how each part rolls back.

| Shows | From |
| --- | --- |
| One-line summary | `/summary` |
| Reach diagram (Mermaid) | `/diagram` |
| Impacted services, consumers, jobs, data, UI | `/impacts` |
| Rollback trigger, steps, time, data loss | `/rollback` |

Use it for changes to shared enums, event payloads, database columns, or anything other teams consume.

```yaml
blueprint:
  stages:
    plan:
      x-qualitylayer:
        surface: plan
        blocks: [ql/plan/blast-radius-map]
```

`example.json` is a filled sample; `data.schema.json` is the contract the planner's `ql-data` fence must match.
