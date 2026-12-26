# Build

Turn the agreed rows into tests and see them fail on today's code. Then change the logic.

Write `compare.json` at the root of the repository: what both versions run on, and which rows will move and why. It is part of the change. Work out these rows from the input and the rule, with a query or script of their own. Copied from the new output, they would prove nothing.

```json
{
  "setup": "python3 bill.py --out out",
  "cases": [
    {
      "name": "Invoices", "run": "cat out/invoices.csv", "output": "rows", "key": ["customer", "month"],
      "reasons": [
        { "why": "The discount comes off before tax.", "columns": ["tax", "total"], "keys": [["C-17", "2026-05"], ["C-20", "2026-05"]] },
        { "why": "Cancelled contracts are no longer billed.", "rows": "missing", "keys": [["C-31", "2026-05"]] }
      ],
      "totals": { "net": 0, "total": -112.40 }
    }
  ]
}
```

The old and the new code each get a fresh checkout. `setup` prepares it once, and `run` prints the rows as CSV or JSON lines. Code that writes to a database gets a scratch one for each side, never a shared or production one; `$(basename "$PWD")` is `old` or `new`. Give every output that someone reads a case of its own, also one that is built from the changed table. `rows` is `added`, `missing` or, unless set, `changed`. Each row a reason names has to move in each of its columns. `"keys": "all"` stands for every row; list the rows that stay as they are under `"except"`. A row that moves for two reasons stands under both. `totals` is how much the sum of a column changes, 0 where nothing may move. Add `"tolerance": 0.01` for rounding, `"ignore": ["loaded_at"]` for columns that differ on every run, and top-level `"files": ["data/sample.csv"]` for input that Git ignores.
