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
| `setup` | Prepares each side once, in its own fresh checkout: a folder named `old` or `new`, so `$(basename "$PWD")` can name a scratch database for each. `$QL_WORKTREE` is the working checkout, for example to link its installed packages. A command that starts code through it, or an editable install linked this way, runs the new code on both sides and proves nothing |
| `files` | Files or folders both sides need and do not both have: a workload script that is new, or input that Git ignores. The result names each by its content, so a later change to one makes QualityLayer compare again. Input read in any other way is not watched. Never the whole repository |
| `run` | The command, with paths from the root of the repository: the full path of this checkout and `$QL_WORKTREE` would run the new code on both sides, so they are refused. It must print the same on every run |
| `output` | `exact` (default), `rows` (JSON or CSV with a header, matched by `key`, without the `ignore` columns) or `ignore`. In rows, `1`, `1.0`, `"1"`, `true`, `null` and a missing column all differ, and a column name may stand only once |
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
| `reasons` | A value that moves without a reason fails, and so does one that a reason names and that did not move: each named row has to move in each of the `columns`. Where a rule moves only one of them, give that row an entry of its own with the same `why`. A value that several reasons cover counts under all of them together. An empty list means that nothing may move |
| `rows` | `changed` (default, with `columns`), `added` or `missing` |
| `keys` | The rows by their key, one value for each column of the case's `key` as the output writes it (in JSON, `1` and `"1"` are two rows; CSV has only text), or `all`: every row in both outputs, with `missing` every old row, with `added` every new one |
| `except` | With `all`: the rows the rule leaves as they are. They may not move for this reason |
| `totals` | How much the sum of a column changes; 0 where nothing may move |
| `tolerance` | Two numbers may differ by this much and count as not moved, default 0 |

`all` is held to every row because a pass otherwise hides the ones a rule should have reached and did not. A rule often leaves some values equal, such as a new rounding that changes nothing on whole amounts. Work out those rows from the input and list them under `except`, or list the rows that move.

`.qualitylayer/compare/result.json` then holds the totals, the difference by reason with an example of each, and the largest changes, with both outputs beside it. The folder ignores itself, so it never becomes part of the change, and it stays on this machine. The next comparison that can run removes the files this one wrote and nothing else; a file somebody else put in their place is named and stays.

## Time

Time is the whole command, its start included. For a fast endpoint, let the command send enough requests that the start does not matter. All runs together have 30 minutes.

## Results

| Status | When |
| --- | --- |
| `passed` | Every case holds |
| `failed` | Another result, a value that moved without a reason or should have moved and did not, another total, a missed target, a gain inside the noise, slower code, or a command or setup that only fails on the new code |
| `not-needed` | Nothing changed since the base |
| `unavailable` | No or invalid `compare.json`, no base commit, a Git command that fails, a file in `files` that is not there or that changed meanwhile, a sum of more than 100 digits, a setup or command that fails on the old code, output that differs on every run, or no output on either side |

A gain is inside the noise when it is under 5 %, or when the middle halves of the old and the new times overlap.

```yaml
- component: ql/check/compare-with-base
  onFail: loop-to-implement
  onUnavailable: recover
```

Self-tests: `python3 test_compare.py`, `python3 test_reasons.py` and `python3 test_rows.py`.
