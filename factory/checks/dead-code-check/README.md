# Dead code

`ql/check/dead-code-check` catches code a change adds and then forgets: a new public function, class or export, or a new module, that nothing in the repository references. Existing dead code never fails a change, because only symbols new since the base are reported.

| Engine | Reads | Needs |
| --- | --- | --- |
| `builtin` (default) | Python top-level `def`/`class` (via `ast`), JS/TS named `export` lines | Nothing: Python 3 standard library |
| `vulture` | vulture's findings, kept on changed `.py` files | `vulture` on PATH, else `unavailable` |

Skipped on purpose: tests, private names (`_x`), decorated Python functions and classes (routes, fixtures, Celery tasks register themselves), entry files (`__init__`, `main`, `conftest`, `index`, …), migrations, scripts with a shebang or `__main__`, and file-system routes under `pages/`, `app/` or `routes/` in JS/TS.

| Status | When |
| --- | --- |
| `passed` | Every new public symbol and file is referenced |
| `failed` | At least one unreferenced new symbol or file (severity low, ambiguous) |
| `not-needed` | No Python, JavaScript or TypeScript file changed |
| `unavailable` | The base revision is missing, the changed file has a syntax error, or vulture is not installed |

Findings are a hint, not proof (a name can be referenced by string). Run it as advisory:

```yaml
- component: ql/check/dead-code-check
  required: false
  onFail: evidence-only
```

Self-test: `python3 test_dead_code.py`.
