// How far a running review is, read from what QualityLayer keeps anyway: which commands count as a check,
// how the agent's points file is read, and the stage the page shows.

import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CHECKS_MARK,
  isCheckCommand,
  markReviewChecks,
  pointsOf,
  readReviewProgress,
} from "../../src/core/review/review-only-progress.ts"
import { POINTS_FILE } from "../../src/core/review/review-only-store.ts"
import { realCtx } from "../../src/ctx.ts"

test("a check command is one that runs the project's checks or the scans, not one that reads them", () => {
  for (const command of [
    "bun test",
    "cd app && npm run lint",
    "CI=1 pnpm test -- --run",
    "npx tsc --noEmit",
    "biome check .",
    "python -m pytest -q",
    "cargo clippy --all-targets",
    "go vet ./...",
    "/Users/me/.qualitylayer/bin/qualitylayer quality scan --since main",
    "git status && make test",
  ])
    expect(isCheckCommand(command)).toBe(true)
  for (const command of [
    "cat test/stats.test.js",
    "ls tests",
    "git checkout -b review",
    "gh pr checkout 431",
    "rg build src",
    "qualitylayer review independent --points p.md",
  ])
    expect(isCheckCommand(command)).toBe(false)
})

test("the points file is read as the agent wrote it: list marks, bold ids and separators allowed", () => {
  expect(
    pointsOf(
      [
        "Points from the commit message:",
        "- P1 average() returns the mean",
        "2. **P2**: `average([])` returns 0",
        "P3 — the change is covered by tests",
        "",
      ].join("\n"),
    ),
  ).toEqual([
    { id: "P1", text: "average() returns the mean" },
    { id: "P2", text: "average([]) returns 0" },
    { id: "P3", text: "the change is covered by tests" },
  ])
})

test("the running stage says the agent's latest action, a shell line by its first command only", async () => {
  const { activityOf } = await import("../../src/ui/steps/progress/review-only-items.ts")
  const live = (tool: string | null, hook: string | null) =>
    ({
      live: {
        signals: {
          tool: tool === null ? null : { at: 1, words: tool },
          hook: hook === null ? null : { at: 1, event: "PostToolUse", words: hook },
        },
      },
    }) as unknown as Parameters<typeof activityOf>[0]
  expect(activityOf(live("Running bun test", null))).toBe("running bun test")
  expect(activityOf(live(null, "git show ad86597; ls -la; cat… ran"))).toBe("git show ad86597 ran")
  expect(activityOf(live(null, "cat > $S/points.md <<'EOF' Points… ran"))).toBe("cat ran")
  expect(activityOf(live(null, "read stats.js"))).toBe("read stats.js")
  expect(activityOf({ live: undefined } as Parameters<typeof activityOf>[0])).toBeNull()
})

test("the stage follows what is recorded: read, then checks at the first mark, then the fresh reviewer", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-review-progress-"))
  try {
    const task = { dir: join(root, "plan"), runtimeDir: join(root, "runtime") }
    mkdirSync(task.dir, { recursive: true })
    mkdirSync(join(task.runtimeDir, "live"), { recursive: true })
    const ctx = realCtx()
    expect(await readReviewProgress(ctx, task)).toEqual({ stage: "read", checks: null, points: [] })
    await markReviewChecks(ctx, task.runtimeDir, 1_000)
    await markReviewChecks(ctx, task.runtimeDir, 2_000)
    expect(await readReviewProgress(ctx, task)).toEqual({
      stage: "checks",
      checks: 1_000,
      points: [],
    })
    writeFileSync(join(task.dir, POINTS_FILE), "P1 sum adds\nP2 sum keeps zero\n")
    expect(await readReviewProgress(ctx, task)).toEqual({
      stage: "reviewer",
      checks: 1_000,
      points: [
        { id: "P1", text: "sum adds" },
        { id: "P2", text: "sum keeps zero" },
      ],
    })
    // A broken mark reads as no checks yet, never as a failure of the page.
    writeFileSync(join(task.runtimeDir, "live", CHECKS_MARK), "{")
    expect((await readReviewProgress(ctx, task)).checks).toBeNull()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
