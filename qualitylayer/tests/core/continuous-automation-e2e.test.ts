import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { join } from "node:path"
import {
  type HeadlessRunner,
  maySuggest,
  readAutomationRuns,
  readReportPage,
} from "../../src/core/factory-runtime/automation-runs.ts"
import {
  fetchForgePrDelta,
  setLocalAutomationRecord,
  tickAutomationOnce,
} from "../../src/core/factory-runtime/index.ts"
import { projectRuntimeDir, resolveRepo } from "../../src/core/paths.ts"
import { listTasks } from "../../src/core/task/store-identity.ts"
import { realCtx } from "../../src/ctx.ts"
import type { FactoryAutomationDef } from "../../src/factory-contracts.ts"
import { factoryRoute } from "../../src/server/factory-routes.ts"
import { fakeClock } from "../helpers/memCtx.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("cron + two forges use one isolated worker, show PRs and decisions in Runs, never create tasks", async () => {
  const f = await tmpRepo()
  try {
    const clock = fakeClock(Date.UTC(2026, 1, 1))
    const ctx = { ...realCtx({ env: f.env, cwd: f.repo }), clock }
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw Error(repo.error.message)
    const ref = { projectId: repo.data.id, checkoutId: "default", factoryId: "local/watch" }
    const dir = projectRuntimeDir(ctx, ref.projectId)
    await ctx.fs.mkdir(dir)
    await ctx.fs.writeFile(
      join(dir, "project.json"),
      JSON.stringify({ name: "watch", paths: [f.repo] }),
    )
    const automation: FactoryAutomationDef = {
      id: "watch",
      dispatchMode: "run-log",
      enabledInDefinition: true,
      target: { kind: "stage", stage: "triage" },
      triggers: [
        { provider: "schedule", event: "tick", schedule: { cronUtc: "* * * * *" } },
        { provider: "github", event: "updated" },
      ],
      missed: "coalesce",
      overlap: "skip",
      pullRequests: "all-open",
      repositories: ["team/backend", "team/panel"],
      taskMode: "create",
      grants: [],
      automationFile: "automation.md",
      minPlanLeftPercent: 10,
      prPolicy: { ownPrs: { reply: "confirm" }, teammatePrs: { push: "never", merge: "never" } },
      escalations: { mode: "runs-inbox" },
    }
    const definitionDigest = "a".repeat(64)
    await setLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id, {
      enabledLocally: true,
      consentedDefinitionDigest: definitionDigest,
    })
    let changed = false,
      calls = 0,
      tasks = 0,
      worktree = "",
      scans = 0
    const fetchDelta: typeof fetchForgePrDelta = async (root, forge, opts) => {
      scans++
      const backend = opts?.repository === "team/backend"
      return fetchForgePrDelta(root, forge, opts, async (_, args) => ({
        code: 0,
        stderr: "",
        stdout: JSON.stringify(
          args[1] === "api"
            ? []
            : changed
              ? [
                  {
                    number: 42,
                    headRefOid: "abc",
                    author: { login: "dev", isViewer: backend },
                    comments: backend ? [{ id: 1, body: "Please review the migration" }] : [],
                    reviewDecision: "CHANGES_REQUESTED",
                    statusCheckRollup: [{ conclusion: backend ? "SUCCESS" : "FAILURE" }],
                  },
                ]
              : [],
        ),
      }))
    }
    const runner: HeadlessRunner = async ({ cwd, items, prompt }) => {
      calls++
      worktree = cwd
      expect(cwd).not.toBe(f.repo)
      expect(existsSync(join(cwd, ".git"))).toBe(true)
      expect(prompt).toContain("qualitylayer-untrusted-event")
      expect(prompt).toContain("Please review the migration")
      expect(items).toHaveLength(2)
      expect((await tick()).outcome).toBe("suppressed-overlap")
      return {
        summary: "One new comment and one failing build",
        actions: [{ repository: "team/panel", number: 42, action: "merge" }],
        escalations: [
          { repository: "team/backend", number: 42, question: "Include the migration?" },
        ],
      }
    }
    const tick = (planLeftPercent = 50) =>
      tickAutomationOnce(ctx, {
        ref,
        automation,
        definitionDigest,
        checkoutRoot: f.repo,
        fetchDelta,
        runner,
        planLeftPercent,
        onDispatch: async () => {
          tasks++
        },
      })
    expect((await tick()).outcome).toBe("no-op")
    clock.set(clock.now() + 60000)
    expect((await tick()).outcome).toBe("no-op")
    expect(scans).toBe(2)
    expect(calls).toBe(0)
    expect(await listTasks(ctx, repo.data)).toHaveLength(0)
    changed = true
    clock.set(clock.now() + 60000)
    expect((await tick(5)).outcome).toBe("paused")
    expect(calls).toBe(0)
    clock.set(clock.now() + 60000)
    expect(await tick()).toMatchObject({ outcome: "dispatched", dispatched: 1 })
    expect(existsSync(worktree)).toBe(false)
    clock.set(clock.now() + 60000)
    expect((await tick()).outcome).toBe("no-op")
    expect(calls).toBe(1)
    expect(tasks).toBe(0)
    expect(await listTasks(ctx, repo.data)).toHaveLength(0)
    const record = (await readAutomationRuns(ctx, ref.projectId)).at(-1)
    expect(record?.hasPage).toBeUndefined()
    expect(record?.denied).toEqual(["team/panel #42 merge"])
    expect(record?.prs.map((p) => p.build)).toEqual(["passed", "failed"])
    const url = new URL("http://localhost/api/factories/runs?factoryId=local/watch")
    const response = await factoryRoute(
      { ctx, mayChange: false, humanSessionId: null },
      new Request(url),
      url,
    )
    expect(response?.status).toBe(200)
    if (!response) throw Error("missing runs route")
    expect((await response.json()).runs[0]).toMatchObject({
      taskId: null,
      waitingOnHuman: true,
      automationRun: {
        escalations: [
          { question: "Include the migration?", repository: "team/backend", number: 42 },
        ],
      },
    })
    const cli = await f.run(["factory", "runs", "local/watch", "--json"])
    expect(cli.code).toBe(0)
    expect(cli.stdout).toContain("Include the migration?")
  } finally {
    await f.cleanup()
  }
})

test("head, comments, builds and approval each invalidate the same PR cursor", async () => {
  const row = {
    number: 1,
    headRefOid: "a",
    comments: 0,
    reviewDecision: "REVIEW_REQUIRED",
    buildStatus: "PENDING",
  }
  let knownHeads = {}
  for (const patch of [
    {},
    { comments: 1 },
    { buildStatus: "FAILURE" },
    { reviewDecision: "APPROVED" },
    { headRefOid: "b" },
  ]) {
    Object.assign(row, patch)
    const delta = await fetchForgePrDelta(".", "github", { knownHeads }, async () => ({
      code: 0,
      stderr: "",
      stdout: JSON.stringify([row]),
    }))
    if (!delta.ok) throw Error(delta.message)
    expect(delta.items).toHaveLength(1)
    knownHeads = delta.heads
    const item = delta.items[0]
    if (!item) throw Error("missing delta")
    const def = { prPolicy: { ownPrs: { merge: "when-approved" } } } as FactoryAutomationDef
    expect(maySuggest(def, { ...item, own: false }, "merge")).toBe(false)
    expect(maySuggest(def, { ...item, own: true }, "merge")).toBe(true)
  }
})

test("the configured local CLI receives an isolated checkout and an enforced timeout", async () => {
  const { writeFile } = await import("node:fs/promises")
  const { executeRunLog } = await import("../../src/core/factory-runtime/automation-runs.ts")
  const f = await tmpRepo()
  try {
    const binary = join(f.home, "fixture-codex")
    await writeFile(
      binary,
      `#!/bin/sh
set -eu
[ "$1" = exec ]
[ -f .git ]
[ -z "${"$"}{GH_TOKEN:-}" ]
grep -q "Read this fixture" 
cat <<'REPORT'
\`\`\`json
{"summary":"Reviewed in detached worktree"}
\`\`\`
\`\`\`html
<style>p { color: red }</style><p>Needs review</p>
\`\`\`
REPORT
`,
      { mode: 0o700 },
    )
    const ctx = realCtx({
      env: { ...f.env, QUALITYLAYER_CODEX_BIN: binary, GH_TOKEN: "dummy" },
      cwd: f.repo,
    })
    const input = {
      ref: { projectId: "repo", checkoutId: "default", factoryId: "watch" },
      checkoutRoot: f.repo,
      automation: {
        id: "watch",
        enabledInDefinition: true,
        target: { kind: "stage", stage: "watch" },
        triggers: [],
        overlap: "skip",
        missed: "coalesce",
        taskMode: "none",
        grants: [],
        automationFile: "automation.md",
        timeoutSeconds: 1,
      } as const,
    }
    const result = await executeRunLog(ctx, input, [], "Read this fixture")
    expect(result.title).toBe("Reviewed in detached worktree")
    expect(result.hasPage).toBe(true)
    expect(await readReportPage(ctx, "repo", result.runId)).toBe(
      "<style>p { color: red }</style><p>Needs review</p>",
    )
    expect(JSON.stringify(await readAutomationRuns(ctx, "repo"))).not.toContain("Needs review")
    let dir = "",
      cancelled = false
    const timed = await executeRunLog(
      ctx,
      {
        ...input,
        runner: async ({ cwd, signal }) => {
          dir = cwd
          await new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => {
              cancelled = true
              resolve()
            }),
          )
          return { summary: "too late" }
        },
      },
      [],
      "Timeout",
    )
    expect(timed.status).toBe("failed")
    expect(timed.title).toContain("timed out")
    expect(cancelled).toBe(true)
    expect(existsSync(dir)).toBe(false)
  } finally {
    f.cleanup()
  }
})

test("the person's own pull requests are known by their login, read once", async () => {
  const asked: string[][] = []
  const delta = await fetchForgePrDelta(
    ".",
    "github",
    { delta: { comments: false } },
    async (_, args) => {
      asked.push([...args])
      if (args[1] === "api") return { code: 0, stderr: "", stdout: "max-dev\n" }
      const row = (number: number, login: string) => ({
        number,
        headRefOid: "a",
        author: { login },
      })
      return {
        code: 0,
        stderr: "",
        stdout: JSON.stringify([row(1, "max-dev"), row(2, "sam-b"), row(3, "max-dev")]),
      }
    },
  )
  if (!delta.ok) throw Error(delta.message)
  expect(delta.items.map((item) => item.own)).toEqual([true, false, true])
  expect(asked.filter((args) => args[1] === "api")).toHaveLength(1)
})

test("without Codex the tick runs on Claude Code with read-only tools", async () => {
  const { writeFile } = await import("node:fs/promises")
  const { localHeadlessRunner } = await import("../../src/core/factory-runtime/automation-runs.ts")
  const f = await tmpRepo()
  try {
    const binary = join(f.home, "fixture-claude")
    const report = '{"summary":"One red build"}'
    await writeFile(
      binary,
      `#!/bin/sh
case "$*" in *"--tools Read,Grep,Glob"*) ;; *) exit 3 ;; esac
cat > /dev/null
printf 'Here it is:\n\`\`\`json\n%s\n\`\`\`\n' '${report}'
`,
      { mode: 0o700 },
    )
    const ctx = realCtx({
      env: { ...f.env, PATH: "/usr/bin:/bin", QUALITYLAYER_CLAUDE_BIN: binary },
      cwd: f.repo,
    })
    const signal = new AbortController().signal
    const answer = await localHeadlessRunner(ctx)({ cwd: f.repo, signal, prompt: "x", items: [] })
    expect(answer.summary).toBe("One red build")
  } finally {
    await f.cleanup()
  }
})

test("a plan nobody can read does not hold a run back; one below the reserve does", async () => {
  const { executeRunLog } = await import("../../src/core/factory-runtime/automation-runs.ts")
  const f = await tmpRepo()
  // As long as a report on a few pull requests gets: it is kept whole.
  const summary = "acme/shop#9: the build is red. ".repeat(48).trim()
  try {
    const ctx = realCtx({ env: { ...f.env, PATH: "/usr/bin:/bin" }, cwd: f.repo })
    const tick = (planLeftPercent?: number) =>
      executeRunLog(
        ctx,
        {
          ref: { projectId: "repo", checkoutId: "default", factoryId: "watch" },
          checkoutRoot: f.repo,
          automation: { id: "watch", minPlanLeftPercent: 10 } as FactoryAutomationDef,
          runner: async () => ({ summary }),
          ...(planLeftPercent === undefined ? {} : { planLeftPercent }),
        },
        [],
        "",
      )
    expect(await tick()).toMatchObject({ status: "completed", title: summary })
    expect(await tick(9)).toMatchObject({ status: "paused", title: "Below the plan reserve" })
  } finally {
    await f.cleanup()
  }
})

test("report pages are optional, bounded, inert and expire with their run", async () => {
  const { executeRunLog } = await import("../../src/core/factory-runtime/automation-runs.ts")
  const { factoryRunsDir } = await import("../../src/core/factory-runtime/paths.ts")
  const f = await tmpRepo()
  try {
    const ctx = realCtx({ env: f.env, cwd: f.repo })
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw Error(repo.error.message)
    const projectId = repo.data.id
    const dir = projectRuntimeDir(ctx, projectId)
    await ctx.fs.mkdir(dir)
    await ctx.fs.writeFile(
      join(dir, "project.json"),
      JSON.stringify({ name: "report", paths: [f.repo] }),
    )
    const tick = (html: string) =>
      executeRunLog(
        ctx,
        {
          ref: { projectId, checkoutId: "default", factoryId: "local/report" },
          checkoutRoot: f.repo,
          automation: {
            id: "report",
            enabledInDefinition: true,
            target: { kind: "stage", stage: "triage" },
            triggers: [],
            overlap: "skip",
            missed: "coalesce",
            taskMode: "none",
            grants: [],
            automationFile: "automation.md",
          },
          runner: async () => ({ summary: "Short lines", html }),
        },
        [],
        "",
      )
    const report = await tick(
      '<p>Review</p><script>void 0</script><img src="https://example.invalid/a"><a href="https://example.invalid/">Link</a>',
    )
    expect(report.title).toBe("Short lines")
    const file = join(factoryRunsDir(ctx, projectId), "pages", `${report.runId}.html`)
    expect(existsSync(file)).toBe(true)
    const url = new URL("http://localhost/api/factories/runs/report")
    url.search = new URLSearchParams({ projectId, runId: report.runId }).toString()
    const get = () =>
      factoryRoute({ ctx, mayChange: false, humanSessionId: null }, new Request(url), url)
    const res = await get()
    expect(res?.status).toBe(200)
    if (!res) throw Error("missing report route")
    const page = (await res.json()).html
    expect(page).toContain("<p>Review</p>")
    expect(page).toContain("default-src 'none'")
    expect(page).not.toContain("<script")
    expect(page).not.toContain("example.invalid")
    const log = join(factoryRunsDir(ctx, projectId), "automation-runs.jsonl")
    const fill = Array.from({ length: 249 }, () =>
      JSON.stringify({ ...report, hasPage: undefined, runId: crypto.randomUUID() }),
    )
    await ctx.fs.writeFile(log, [JSON.stringify(report), ...fill].join("\n"))
    const oversized = await tick("🍏".repeat(132000))
    expect(oversized.title).toBe("Short lines")
    expect(oversized.hasPage).toBeUndefined()
    expect(existsSync(file)).toBe(false)
    expect((await get())?.status).toBe(404)
    expect(await readAutomationRuns(ctx, projectId)).toHaveLength(250)
  } finally {
    f.cleanup()
  }
})
