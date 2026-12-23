# Observability plan

`ql/plan/observability-plan` adds a Plan section listing the metrics, logs, traces, dashboards and alerts that prove a change works in production.

| Shows | From |
| --- | --- |
| Summary | `/summary` |
| Signals table (kind, name, where, what it shows) | `/signals` |
| Alerts table (condition, page or ticket, runbook) | `/alerts` |

Good fit for new background jobs, queues, external calls and anything on call will be asked about.

```yaml
blueprint:
  stages:
    plan:
      x-qualitylayer:
        surface: plan
        blocks: [ql/plan/observability-plan]
```
