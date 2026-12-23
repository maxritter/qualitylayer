import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { PHASES, phaseText } from "#workflow"
import { researchHelpers } from "../../src/core/briefs.ts"
import { parseDoc, patchFrontmatter, withFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { fillNames } from "../../src/core/docs/names.ts"
import { type DocSchema, schemas, templateFrom } from "../../src/core/docs/schema.ts"
import { writeBaseline } from "../../src/core/gate/baseline.ts"
import { approvalFields, documentRevision } from "../../src/core/gate/revision.ts"
import { brief, buildStartVerb, taskStart } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { advance } from "../../src/core/task/machine.ts"
import { createTask, loadTask, patchReadme } from "../../src/core/task/store.ts"
import { everyText } from "../../src/workflow/assets.ts"
import { writeCardsIn } from "../helpers/cardFiles.ts"
import { memCtx } from "../helpers/memCtx.ts"
import {
  keepRequest,
  replaceBody,
  TASK_CARDS,
  TASK_PLAN,
  TASK_PLAN_AGENTS,
  TASK_QUESTIONS,
} from "../helpers/taskDocs.ts"
import { evalProblems } from "../release/eval-shape.ts"

/**
 * A task at Plan with its Plan written (and its questions for helpers), or, `built`, past the
 * Plan's approval with its cards written: the Plan approved as the gate approves it.
 */
async function at(stage: "plan" | "implement", env: Record<string, string> = {}) {
  const mem = memCtx({ env })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  let task = await createTask(mem.ctx, repo.data, "Add bulk deletion of customer accounts")
  const plan = join(task.dir, "01-plan.md")
  const agents = join(task.dir, "agents", "01-plan.md")
  await mem.ctx.fs.writeFile(plan, replaceBody(await mem.ctx.fs.readFile(plan), TASK_PLAN))
  await mem.ctx.fs.writeFile(
    agents,
    keepRequest(await mem.ctx.fs.readFile(agents), `${TASK_PLAN_AGENTS}\n${TASK_QUESTIONS}`),
  )
  for (const path of ["src/main.ts", "scripts/build.ts"])
    await mem.ctx.fs.writeFile(join(mem.repoRoot, path), "// fixture\n")
  if (stage === "implement") {
    const advanced = await advance(mem.ctx, task, "gate_approved")
    if (!advanced.ok) throw new Error(advanced.error.message)
    task = advanced.data
    await mem.ctx.fs.writeFile(
      plan,
      patchFrontmatter(await mem.ctx.fs.readFile(plan), {
        approved: true,
        review_digest: await documentRevision(mem.ctx, task, "01-plan.md"),
        ...(await approvalFields(mem.ctx, task, "01-plan.md")),
      }),
    )
    // The Plan gate's approval also records what the build was admitted on.
    await writeBaseline(mem.ctx, task)
    await writeCardsIn(mem.ctx.fs, task.dir, TASK_CARDS)
  }
  const loaded = await loadTask(mem.ctx, repo.data, task.slug)
  if (loaded === null) throw new Error("missing fixture task")
  return { ...mem, task: loaded }
}

describe("workflow contracts", () => {
  test("persisted task metadata preserves quoted prose, reserved strings and array values", () => {
    const metadata = {
      title: 'Print "hello": then a newline\nand a \\path',
      label: "true",
      numericLabel: "42",
      nothingLabel: "null",
      paths: ["src/a,b.ts", 'a "quote"', "plain", ["nested", false]],
      overrides: ["+security", "-second-opinion"],
    }
    const markdown = withFrontmatter(metadata, "# Task\n")
    expect(parseDoc(markdown).frontmatter).toEqual(metadata)
    expect(parseDoc(patchFrontmatter(markdown, { stage: "plan" })).frontmatter).toEqual({
      ...metadata,
      stage: "plan",
    })
  })

  test("the research assignment does not disclose the goal-bearing task output path", async () => {
    const { ctx, task } = await at("plan")
    const helpers = await researchHelpers(ctx, task)
    expect(helpers.length).toBeGreaterThan(0)
    for (const helper of helpers) {
      expect(helper.brief).not.toContain(task.slug)
      expect(helper.brief).not.toContain(task.title)
      expect(helper.id).toMatch(/^r\d-[0-9a-z]+$/)
      expect(helper.brief).toContain(`qualitylayer progress done --agent ${helper.id}`)
    }
  })

  test("the build texts name the moves `build done` requires: tick each card and record each step as it passes", () => {
    // `build done` refuses an unticked card or an unproven Done means step; the App's checklist
    // moves only on those ticks, so the texts must ask for them during the build, not at its end.
    for (const name of ["implement", "verify"] as const) {
      const text = phaseText(name)
      expect(text).toContain("qualitylayer check step A<n>")
      expect(text).toMatch(/tick/i)
    }
    expect(phaseText("implement")).toContain("qualitylayer check task T<n>")
    expect(phaseText("implement")).toContain("- [x] T<n>")
  })

  test("the Plan text names how to declare a second checkout, and the build how to check in it", () => {
    // Only a checkout named under Scope › In scope counts (approvedRepositoriesFromPlan).
    expect(phaseText("plan")).toContain("- **Repository:** `/absolute/path`")
    expect(phaseText("implement")).toContain("qualitylayer check task T<n> --repo <checkout>")
  })

  test("the UI Plan reaches the registered local authoring guide once", () => {
    const guide = phaseText("artifact-authoring")
    expect(guide).toBeDefined()
    expect(everyText()["phase:artifact-authoring"]).toBe(guide)
    // The guide is reached on demand, rather than injected into every Plan reply.
    expect(fillNames(phaseText("plan") ?? "")).not.toContain("## Product context and scope")
  })

  test("a build reply names the artifact tools only for a task with a user interface", async () => {
    const env = { HOME: "/home/u", CLAUDE_CODE_SESSION_ID: "s" }
    const building = async (ui: boolean) => {
      const { ctx, task } = await at("implement", env)
      await ctx.fs.writeFile(
        "/home/u/.claude/skills/impeccable/SKILL.md",
        "---\nname: impeccable\n---\n",
      )
      await patchReadme(ctx, task, { ui })
      const reply = await buildStartVerb(ctx)
      expect(reply.ok ? reply.data.phase : JSON.stringify(reply)).toBe("implement")
      return reply.ok ? reply.data.artifact_tools : "failed"
    }
    expect(await building(true)).toEqual(["impeccable"])
    expect(await building(false)).toBeUndefined()
  })

  test("no reply names a question tool: every question is asked in the App", async () => {
    const envs: Record<string, string>[] = [
      { CLAUDE_CODE_SESSION_ID: "s" },
      { CODEX_THREAD_ID: "t" },
      {},
    ]
    for (const env of envs) {
      const mem = memCtx({ env })
      const started = await taskStart(mem.ctx, "Add bulk deletion of customer accounts")
      expect(started.ok && "question_tool" in started.data).toBe(false)
      const planned = await brief(mem.ctx, "plan")
      expect(planned.ok && "question_tool" in planned.data).toBe(false)
    }
  })

  test("every eval file has the shape the runner reads", async () => {
    const dir = join(import.meta.dir, "..", "evals")
    const files = [...new Bun.Glob("*.json").scanSync({ cwd: dir })]
    expect(files).toContain("question-tool.json")
    for (const file of files) {
      const item = JSON.parse(await Bun.file(join(dir, file)).text())
      expect(evalProblems(item), file).toEqual([])
      // Task evidence must follow its canonical role. Repository files, runtime
      // shipment state and real command checks remain literal.
      for (const check of item.checks) {
        expect(check.file ?? "", file).not.toMatch(/^docs\/plans\/\{slug\}\//)
        expect(check.file ?? "", file).not.toContain("pr-description.md")
        expect(JSON.stringify(check.command ?? []), file).not.toMatch(
          /docs\/plans\/.*(?:artifacts|01-research)/,
        )
      }
    }
  })
})

describe("one document per step", () => {
  test("every text served to a task names its own files and keeps no for: block", () => {
    for (const name of PHASES) {
      const text = fillNames(phaseText(name) ?? "")
      expect(text, name).not.toMatch(/<!-- \/?for(:[a-z]+)? -->/)
      expect(text, name).not.toMatch(/\{(?:[a-z]+_(?:doc|details|page)|records_dir|reviews_dir)\}/)
    }
  })

  test("a default new task gets the three steps' files: its start names the Plan and the Plan's agents' file", async () => {
    const mem = memCtx()
    const started = await taskStart(mem.ctx, "Export the report as CSV")
    if (!started.ok) throw new Error(started.error.message)
    expect(started.data.phase).toBe("plan")
    expect(String(started.data.document)).toEndWith("01-plan.md")
    expect(String(started.data.agents_document)).toEndWith("agents/01-plan.md")
    expect(started.data.research_doc).toBeUndefined()
    expect(started.data.details).toBeUndefined()
  })
})

describe("the file order is the step page's order", () => {
  // Plan §3.4: each file's sections in the page's order; `people` sections first, then the agents' file.
  const ORDER: Record<string, [string, string][]> = {
    plan: [
      ["Summary", "lead"],
      ["Done means", "lead"],
      ["Scope", "lead"],
      ["Approach", "lead"],
      ["Decided with you", "lead-folded"],
      ["Prerequisites", "lead-folded"],
      ["Reviews", "lead-folded"],
      ["Added while building", "lead-folded"],
      ["Your request", "detail"],
      ["Read first", "detail"],
      ["Constraints", "detail"],
      ["Questions for helpers", "detail"],
      ["Findings", "detail"],
      ["Evidence behind the choices", "detail"],
      ["Contracts", "detail"],
      ["Decisions", "detail"],
      ["Code to imitate", "detail"],
      ["Start and test", "detail"],
      ["Checks", "detail"],
      ["Rejected approaches", "detail"],
      ["Risks", "detail"],
      ["Pitfalls", "detail"],
      ["Proven before the gate", "detail"],
    ],
    "plan-bugfix": [
      ["Summary", "lead"],
      ["What breaks", "lead"],
      ["Why", "lead"],
      ["Done means", "lead"],
      ["Scope", "lead"],
      ["Approach", "lead"],
      ["Decided with you", "lead-folded"],
      ["Prerequisites", "lead-folded"],
      ["Reviews", "lead-folded"],
      ["Added while building", "lead-folded"],
      ["Your request", "detail"],
      ["Read first", "detail"],
      ["Constraints", "detail"],
      ["Questions for helpers", "detail"],
      ["Findings", "detail"],
      ["Root cause in code", "detail"],
      ["Investigation", "detail"],
      ["Full reproduction output", "detail"],
      ["Evidence behind the choices", "detail"],
      ["Contracts", "detail"],
      ["Decisions", "detail"],
      ["Code to imitate", "detail"],
      ["Start and test", "detail"],
      ["Checks", "detail"],
      ["Rejected approaches", "detail"],
      ["Risks", "detail"],
      ["Pitfalls", "detail"],
      ["Proven before the gate", "detail"],
    ],
    implement: [
      ["Summary", "lead"],
      ["Slices", "lead"],
      ["Decided while building", "lead-folded"],
      ["Known limits", "lead-folded"],
      ["Program design", "lead-folded"],
      ["Task cards", "detail"],
      ["Proof order", "detail"],
      ["Modules", "detail"],
      ["Resume", "detail"],
      ["Environment", "detail"],
      ["Tried and dropped", "detail"],
      ["Notes", "detail"],
      ["For Verify", "detail"],
      ["Checks", "detail"],
    ],
    verify: [
      ["Why", "lead"],
      ["What changed", "lead"],
      ["Code", "lead"],
      ["Done means", "lead"],
      ["Checks", "lead-folded"],
      ["Changed from the Plan", "lead-folded"],
      ["Ship", "lead"],
      ["For the fix round", "detail"],
      ["Done means, checked", "detail"],
      ["Findings", "detail"],
      ["Commands", "detail"],
      ["Security", "detail"],
      ["Second opinion", "detail"],
      ["Fix rounds", "detail"],
      ["Verification", "detail"],
      ["Ship steps", "detail"],
      ["Fixes during your review", "detail"],
      ["Follow-ups", "detail"],
      ["Lessons to save", "detail"],
      ["Drafts to delete", "detail"],
    ],
  }

  test("each schema lists its sections in the page's order with the page's show values", () => {
    for (const [name, expected] of Object.entries(ORDER)) {
      const sections = schemas[name]?.sections ?? []
      expect(
        sections.map((s) => [s.heading, s.show ?? "lead"]),
        name,
      ).toEqual(expected)
    }
  })

  test("Verify keeps the pull request body order: the people's sections down to Ship, then the agents' file", () => {
    const sections = schemas.verify?.sections ?? []
    expect(sections.filter((s) => s.file === "people").map((s) => s.heading)).toEqual([
      "Why",
      "What changed",
      "Code",
      "Done means",
      "Checks",
      "Changed from the Plan",
      "Ship",
    ])
    // The review opens when everything is finished: no section lists what is left or what waits.
    for (const gone of ["Accepted with open items", "Settled with you", "Known limits"])
      expect(sections.some((s) => s.heading === gone)).toBe(false)
  })

  test("no schema keeps a second, product-only placement", () => {
    for (const [name, schema] of Object.entries(schemas))
      for (const section of schema.sections)
        expect("show_product" in section, `${name}: ${section.heading}`).toBe(false)
  })

  test("the templates write the sections in that order", () => {
    const plan = templateFrom(schemas.plan as DocSchema, "Plan: t")
    const at = (heading: string) => plan.indexOf(`## ${heading}`)
    expect(at("Summary")).toBeGreaterThanOrEqual(0)
    expect(at("Summary")).toBeLessThan(at("Done means"))
    expect(at("Done means")).toBeLessThan(at("Scope"))
    const implement = templateFrom(schemas.implement as DocSchema, "Implement: t")
    const ranks = ["## Summary", "## Slices"]
    const positions = ranks.map((heading) => implement.indexOf(heading))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })
})
