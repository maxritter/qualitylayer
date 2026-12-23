// A task under a repository's pages, from its start to its pull request text: the files, the brief,
// the gate, the readers. The same task on Standard stays as it was.

import { afterEach, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { readCmd } from "../../src/cli/commands/read.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { scaffoldComponentDraft } from "../../src/core/factory/authoring.ts"
import { pinnedRunOf, stageText } from "../../src/core/factory-runtime/stage-text.ts"
import { schemaForTask } from "../../src/core/factory-runtime/task-schema.ts"
import { PULL_REQUEST_BODY_RECORD, readRecord } from "../../src/core/interaction-docs/records.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { ensureDraftDescription } from "../../src/core/ship/closing-record.ts"
import { describeChange } from "../../src/core/ship/pr-body.ts"
import { planItems } from "../../src/core/task/items-plan.ts"
import { ensureBuildLog, ensureVerifyLog } from "../../src/core/task/reconcile.ts"
import { loadTask, registerProject } from "../../src/core/task/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { docSections } from "../../src/server/doc-sections.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
})

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.data
}

const PAGES = {
  "plan.md": `# Plan

## Goal (summary)

## Scope (columns: In, Out)

## Risks (table: Risk, What we do, only if needed)

## Threats (block: ql/plan/threat-matrix)

## Proof (done means)

# Operations

## Rollback (steps)
`,
  "implement.md": "# Implement\n\n## For support (bullets)\n",
  "verify.md":
    "# Verify\n\n## What a customer notices (note)\n\n## Reason (why)\n\n## Threats (block: ql/plan/threat-matrix, only if needed)\n",
}

async function started(pages: Record<string, string>, component?: string) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "factory-pages-")))
  roots.push(root)
  const cwd = join(root, "shop")
  const ctx = realCtx({
    cwd,
    env: {
      HOME: root,
      QUALITYLAYER_HOME: join(root, "home"),
      PATH: "/usr/bin:/bin",
      QUALITYLAYER_NO_COCKPIT: "1",
      QUALITYLAYER_NO_BROWSER: "1",
      CLAUDE_CODE_SESSION_ID: "s1",
    },
  })
  await ctx.fs.mkdir(cwd)
  for (const args of [
    ["init", "-q"],
    ["config", "user.email", "t@example.invalid"],
    ["config", "user.name", "Tester"],
    ["commit", "-qm", "init", "--allow-empty"],
  ])
    await ctx.git.run(cwd, args)
  for (const [name, text] of Object.entries(pages)) {
    const path = join(cwd, ".qualitylayer/pages", name)
    await ctx.fs.mkdir(dirname(path))
    await ctx.fs.writeFile(path, text)
  }
  const repo = unwrap(await resolveRepo(ctx))
  await registerProject(ctx, repo)
  if (component) {
    const draft = await scaffoldComponentDraft(ctx, cwd, {
      scope: { projectId: repo.id, checkoutId: "shop" },
      kind: "plan-block",
      name: component,
    })
    for (const file of draft.files) {
      const path = join(cwd, ".qualitylayer/components", component, file.relPath)
      await ctx.fs.mkdir(dirname(path))
      await ctx.fs.writeFile(path, file.content)
    }
  }
  const reply = unwrap(await startTaskCmd(ctx, ["Add a filter to the orders page"])) as Record<
    string,
    unknown
  >
  const task = await loadTask(ctx, repo, String(reply.task))
  if (task === null) throw new Error("no task")
  const read = (name: string) => ctx.fs.readFile(join(task.dir, name))
  const write = (name: string, text: string) => ctx.fs.writeFile(join(task.dir, name), text)
  return { ctx, repo, reply, task, read, write, id: `${repo.id}~${task.slug}` }
}

const headingsOf = (text: string) =>
  text.split("\n").flatMap((line) => (line.startsWith("## ") ? [line.slice(3)] : []))

/** The Plan as an agent writes it: one section of the page missing, one of its own added. */
const written = (front: string) => `${front}
# Filter orders

## Summary

People filter orders by state.

**Size:** about 1 slice and 1 task

**Trust boundary:** none

## Scope

### In

- The orders page

### Out

- Exports

## Threats

\`\`\`ql-data ql/plan/threat-matrix
{ "summary": "Nothing new crosses a boundary.", "threats": [] }
\`\`\`

## Screens

\`\`\`artifact
artifacts/orders-filter.html
\`\`\`

## Done means

Runs as: a script

### 1. The filter works.

| Step | Action | Expected |
|---|---|---|
| A1 | Filter by open | only open orders |

## Decided with you

<!-- ql:decided-by-you -->
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->
`

test("pinned outlines reach the right stop while the files keep the agreement and old blocks", async () => {
  const at = await started(PAGES)
  const { ctx, task } = at
  const plan = await at.read("01-plan.md")
  const run = await pinnedRunOf(ctx, task)
  if (!run) throw new Error("Missing pinned run")
  const brief = stageText(run, "plan")
  expect(brief).toContain("**Goal**")
  expect(brief).toContain("**Risks** (only if needed)")
  expect(brief).toContain("**Operations**")
  expect(brief).toContain("**Rollback**")
  expect(brief).not.toContain("table: Risk")
  expect(stageText(run, "implement")).not.toContain("**For support**")
  const result = stageText(run, "verify")
  expect(result).toContain("**For support**")
  expect(result).toContain("**What a customer notices**")
  expect(result).toContain("**Reason**")
  expect(headingsOf(plan)).toContain("Done means")
  expect(headingsOf(plan)).not.toContain("Rollback")
  expect(headingsOf(String(at.reply.template))).toContain("Summary")
  expect(headingsOf(await at.read("agents/01-plan.md"))).toContain("Checks")
  await at.write("01-plan.md", written(/^---\n[\s\S]*?\n---\n/.exec(plan)?.[0] ?? ""))
  unwrap(await planCmd(ctx, ["draft"]))
  // Rollback is not written: the gate opens all the same.
  expect((await gateCmd(ctx, ["open", "plan"])).ok).toBe(true)

  const cut = unwrap(await docSections(ctx, at.id, "01-plan.md")).sections.sections
  expect(Object.fromEntries(cut.map(({ title, show }) => [title, show]))).toMatchObject({
    Scope: "lead",
    Threats: "lead",
    Screens: "lead-folded",
  })
  const { printed } = unwrap(await readCmd(ctx, ["plan", "--structure"])) as { printed: string }
  expect(printed).toContain("Rollback: optional · lead · agent · missing")
  expect(printed).toContain("not in the schema: Screens")

  expect((await planItems(ctx, task)).filter(({ kind }) => kind === "mockup")).toHaveLength(1)
  const detail = unwrap(await taskDetail(ctx, at.id))
  expect(detail.pageBlocks?.filter(({ surface }) => surface === "plan")).toEqual([
    {
      surface: "plan",
      title: "Threats",
      view: expect.objectContaining({
        component: "ql/plan/threat-matrix",
        data: { summary: "Nothing new crosses a boundary.", threats: [] },
      }),
    },
  ])

  await ensureBuildLog(ctx, task)
  expect(headingsOf(await at.read("02-implement.md"))).not.toContain("For support")
  await ensureVerifyLog(ctx, task)
  const verify = await at.read("03-verify.md")
  expect(headingsOf(verify)).toContain("Done means")
  expect(headingsOf(await ensureDraftDescription(ctx, task))).toEqual(headingsOf(verify))
})

test("the pull request takes the Verify page's own sections, and Why once", async () => {
  const at = await started(PAGES)
  await ensureVerifyLog(at.ctx, at.task)
  const verify = await at.read("03-verify.md")
  const filled = [
    "## What a customer notices\n\nOrders load at once.",
    "## Why\n\nSupport asked for it.",
    '## Threats\n\n```ql-data ql/plan/threat-matrix\n{ "summary": "Only admins read it.", "threats": [] }\n```',
    verify.slice(verify.indexOf("## Code")),
  ].join("\n\n")
  await at.write("03-verify.md", filled)
  const body = await describeChange(at.ctx, at.task)
  expect(headingsOf(body)).toEqual(["What a customer notices", "Why", "Threats"])
  expect(body).toContain("Orders load at once.")
  expect(body).toContain("Only admins read it.")
  expect(body).not.toContain("ql-data")
})

test("a changed block cannot reinterpret a running task in the App or pull request", async () => {
  const at = await started(
    { "plan.md": "# Plan\n\n## Contracts (block: local/contracts)\n" },
    "contracts",
  )
  const { ctx, task } = at
  const folder = join(task.repoRoot, ".qualitylayer/components/contracts")
  const data = await ctx.fs.readFile(join(folder, "example.json"))
  const section = `## Contracts\n\n\`\`\`ql-data local/contracts\n${data}\`\`\`\n`
  await at.write("01-plan.md", `${await at.read("01-plan.md")}\n${section}`)
  await at.write("03-verify.md", section)
  const check = async (expected: string) => {
    const detail = unwrap(await taskDetail(ctx, at.id))
    expect(detail.pageBlocks?.[0]?.view.fallbackMarkdown).toContain(expected)
    expect(detail.prDescription).toContain(expected)
    expect(detail.prDescription).toBe(await readRecord(ctx, task, PULL_REQUEST_BODY_RECORD))
  }
  await check("| platform |")
  const file = join(folder, "component.yaml")
  await ctx.fs.writeFile(
    file,
    (await ctx.fs.readFile(file)).replace("field: owner", "field: status"),
  )
  await check(data.trim())
})

test("the unsent record includes the proposal's Plan summary and rendered Verify blocks", async () => {
  const at = await started(PAGES)
  await at.write("01-plan.md", written(""))
  await at.write(
    "03-verify.md",
    '## Threats\n\n```ql-data ql/plan/threat-matrix\n{"summary":"Only admins read it.","threats":[]}\n```\n',
  )
  const body = await describeChange(at.ctx, at.task)
  expect(body).toContain("People filter orders by state.")
  expect(body).toContain("Only admins read it.")
  expect(body).not.toContain("ql-data")
  expect(await readRecord(at.ctx, at.task, PULL_REQUEST_BODY_RECORD)).toBe(body.trim())
})

test("the start says which page an error kept from applying, and Standard's applies", async () => {
  const at = await started({ "plan.md": "# Plan\n\n## Risks (only when needed)\n" })
  const line =
    '.qualitylayer/pages/plan.md, line 3, has an error, so this page is not used: Write "only if needed" in place of "only when needed".'
  expect(at.reply.warnings).toEqual([line])
  expect(String(at.reply.instructions)).toStartWith(`Tell the person: ${line}`)
  expect(headingsOf(await at.read("01-plan.md"))).toContain("Done means")
})

test("on Standard a screen outside Interface is no design to compare, and no reader sees a page", async () => {
  const at = await started({})
  expect(at.reply).not.toHaveProperty("warnings")
  await at.write(
    "01-plan.md",
    written(/^---\n[\s\S]*?\n---\n/.exec(await at.read("01-plan.md"))?.[0] ?? ""),
  )
  expect((await planItems(at.ctx, at.task)).filter(({ kind }) => kind === "mockup")).toEqual([])
  expect(unwrap(await taskDetail(at.ctx, at.id))).not.toHaveProperty("pageBlocks")
  expect(
    (await schemaForTask(at.ctx, at.task, "01-plan.md"))?.sections.map((s) => s.heading),
  ).toContain("Scope")
})
