# Observability plan

Name the signals that will show this change working, or failing, in production. Reuse the project's existing metrics library, logger and dashboard folder; read them before naming anything new.

- **Metrics:** name, type and labels. Keep label values bounded (no user ids or free text).
- **Logs:** event name and fields of one structured line. Never log secrets, tokens or personal data.
- **Traces and dashboards:** only where the project already has them.
- **Alerts:** the exact condition, page or ticket, and the runbook it links to. A change with nothing worth paging for says so with an empty list.

Emit one `ql-data` JSON fence matching `data.schema.json`.
