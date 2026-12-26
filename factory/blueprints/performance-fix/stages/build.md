# Build

Apply only the picked fix, with a test that its result equals the old one.

Then write the workload and the target from the approved Plan into `compare.json` at the root of the repository. It is part of the change:

```json
{
  "setup": "python3 scripts/seed.py",
  "cases": [
    { "name": "Monthly report", "run": "python3 -m shop.report --month 2026-05", "speedup": 5 }
  ]
}
```

The old and the new code each get a fresh checkout. `setup` prepares it once; `run` is timed, and its output must stay the same. `speedup` is how many times faster the new code must be. List a workload script that the old code does not have in `"files": ["bench/report.py"]`.

Give each side a database of its own, never a shared or production one: on a shared one, a new index would speed up the old code too. `$(basename "$PWD")` is `old` or `new`.

Another fix or a lower target than the approved one is a Plan change for the person.
