# Blast radius

Trace what this change reaches beyond the files it edits: callers of the changed code, consumers of the events, tables and files it writes, scheduled jobs, the UI, configuration and outside services. Find each one in the code or its config; do not list a surface you cannot point to.

For every surface give its kind, its owner, what happens to it, and how it rolls back. Close with one rollback plan: the signal that triggers it, the steps, the time to recover and any data loss. Draw the reach as a compact `flowchart TD` Mermaid diagram.

Emit one `ql-data` JSON fence matching `data.schema.json`.
