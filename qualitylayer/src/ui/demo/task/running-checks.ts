import type { CheckProgress } from "../../../core/check-progress.ts"

/** The project's tests under way: the third of its four commands, with 214 of 372 files done. */
export const runningChecks = (now: number): CheckProgress[] => [
  {
    check: "demo-checks",
    scope: "all",
    started: now - 4 * 60_000,
    command: "npm test",
    i: 3,
    of: 4,
    files: { done: 214, total: 372 },
    passed: 1_608,
    failed: 0,
    pid: 1,
    heartbeat: now,
    running: true,
  },
]
