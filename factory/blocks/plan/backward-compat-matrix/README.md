# Backward compatibility matrix

`ql/plan/backward-compat-matrix` adds a Plan section that answers one question per changed surface: does every client and stored record still work while old and new versions run side by side?

| Column | Meaning |
| --- | --- |
| Old client · new server | Deployed server, clients not yet updated |
| New client · old server | Clients shipped first, or a server rollback |
| Old data · new code | Rows and files written before the change |
| New data · old code | What a rollback must still read |

Cells are `works`, `degraded`, `breaks` or `n/a`. A `breaks` cell needs a rollout order that avoids it.

Pairs well with `ql/check/openapi-breaking-diff` (proves the API rows) and `ql/plan/migration-rollback`.
