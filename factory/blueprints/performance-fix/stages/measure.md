# Measure & Try

Find out where the time goes and what each possible fix really brings. The repository stays untouched in this stage.

1. Build one workload outside the repository: a command that runs the slow path on a realistic amount of local data, never against production, and prints the same result every time. Aim for seconds a run, because it is repeated many times. If it is unclear what to run or how fast is fast enough, ask before you try anything.
2. Run it several times and profile it. Record the baseline, its spread and where the time goes.
3. Try up to three fixes, each in a throwaway copy outside the repository, on the same workload. A fix counts only if the result stays identical. One is enough when the profile leaves only one sensible fix. Delete the copies afterwards.

The page shows the workload and where its time goes now, then one chart with the baseline, the target and every tried fix with its spread. Beside each fix stands what it costs, such as an extra index, memory, stale data or slower writes, and the page names the one you recommend. Approving takes that one; if the person names another, recommend it with the numbers you have.

The Plan holds the workload's command and the target as how many times faster. Build writes both into `compare.json` in the repository, where the later comparison reads them, so the Plan names that file as part of the change.

If the slowness does not show on this machine, ask for what would show it, such as more data. If nothing does, the page says so with your numbers and recommends closing the task. Do not guess a fix.
