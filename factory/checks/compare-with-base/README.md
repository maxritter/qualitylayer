# Old against new

`ql/check/compare-with-base` runs the same commands on the code before and after the change and compares what comes out. No model call, Python 3.9+ standard library only.

The commands stand in `compare.json` in the repository, so they are part of the change and an edit makes earlier results invalid:

```json
{
  "about": "Monthly report on 40,000 orders",
  "setup": "python3 scripts/seed.py",
  "files": ["bench/report.py"],
  "cases": [
    { "name": "Monthly report", "run": "python3 bench/report.py", "speedup": 5, "pairs": 5 },
    { "name": "Totals", "run": "python3 -m shop.totals", "output": "rows", "key": ["customer"], "ignore": ["updated_at"] }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `setup` | Prepares each side once, in its own fresh checkout: a folder named `old` or `new`, so `$(basename "$PWD")` can name a scratch database for each. `$QL_WORKTREE` is the working checkout, for example to link its installed packages. An editable install linked this way runs the new code on both sides |
| `files` | Files both sides need and do not both have: a workload script that is new, or input that Git ignores |
| `run` | The command. It must print the same on every run |
| `output` | `exact` (default), `rows` (JSON or CSV with a header, matched by `key`, without the `ignore` columns) or `ignore` |
| `speedup` | Also compare time: how many times faster the new code must be |
| `pairs` | How often old and new run in turn, 3 to 20, default 5. One run of each before that does not count |

The commands run in a shell on this computer, like the project's tests, without the tokens in your environment. Give each side a database of its own, never a shared or production one.

## Rows that are meant to move

When a change is about the numbers themselves, give the case `reasons`: which rows move, and why.

```json
{
  "name": "Invoices", "run": "cat out/invoices.csv", "output": "rows", "key": ["customer", "month"],
  "reasons": [
    { "why": "The discount comes off before tax.", "columns": ["tax", "total"], "keys": [["C-17", "2026-05"]] },
    { "why": "Cancelled contracts are no longer billed.", "rows": "missing", "keys": [["C-31", "2026-05"]] }
  ],
  "totals": { "net": 0, "total": -112.40 }
}
```

| Key | Meaning |
| --- | --- |
| `reasons` | A value that moves without a reason fails, and so does a row that should have moved and did not. A value that several reasons cover counts under all of them together. An empty list means that nothing may move |
| `rows` | `changed` (default, with `columns`), `added` or `missing` |
| `keys` | The rows by their key, or `all` |
| `totals` | How much the sum of a column changes; 0 where nothing may move |
| `tolerance` | A number may differ by this much, default 0 |

`.qualitylayer/compare/result.json` then holds the totals, the difference by reason with an example of each, and the largest changes, with both outputs beside it. The folder ignores itself, so it never becomes part of the change, and it stays on this machine until the next comparison.

## Time

Time is the whole command, its start included. For a fast endpoint, let the command send enough requests that the start does not matter. All runs together have 30 minutes.

## Results

| Status | When |
| --- | --- |
| `passed` | Every case holds |
| `failed` | Another result, a row that moved without a reason or should have moved and did not, another total, a missed target, a gain inside the noise, slower code, or a command or setup that only fails on the new code |
| `not-needed` | Nothing changed since the base |
| `unavailable` | No or invalid `compare.json`, no base commit, a setup or command that fails on the old code, output that differs on every run, or no output on either side |

A gain is inside the noise when it is under 5 %, or when the middle halves of the old and the new times overlap.

```yaml
- component: ql/check/compare-with-base
  onFail: loop-to-implement
  onUnavailable: recover
```

Self-tests: `python3 test_compare.py` and `python3 test_reasons.py`.
