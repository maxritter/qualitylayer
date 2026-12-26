# Upgrade

Change the version and the lockfile, then the code that breaks on it, and nothing else. Where the person keeps an old result, the code produces it on the new version too, with a test that fails without that code. If the upgrade needs much more than the trial showed, that is a Plan change for the person.

Write `compare.json` at the root of the repository with the inputs from the trial. It is part of the change:

```json
{
  "setup": "npm ci",
  "cases": [
    { "name": "Order mail", "run": "node cli.js mail 1042" },
    {
      "name": "Price list", "run": "node cli.js prices --csv", "output": "rows", "key": ["sku"],
      "reasons": [{ "why": "Accepted: version 5 leaves out trailing zeros.", "columns": ["price"], "keys": ["A-17", "A-20"] }]
    }
  ]
}
```

The old and the new code each get a fresh checkout, and `setup` installs what that side's own lockfile names. Each command gets a shell of its own, so for a new runtime every command has to start that side's version, as `uv run --frozen` does. What `run` prints must stay the same. Only rows can hold an accepted difference, so print such a result as CSV or JSON lines. `reasons` lists the differences the person accepted and no others. Each row it names has to differ in each of the columns. `"keys": "all"` stands for every row, without those under `"except"`; for rows that come or go, write `"rows": "added"` or `"missing"` in place of `columns`.
