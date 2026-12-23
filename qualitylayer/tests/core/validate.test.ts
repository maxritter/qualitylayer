import { describe, expect, test } from "bun:test"
import { join, relative } from "node:path"
import { validateCmd } from "../../src/cli/commands/validate.ts"
import { PLAN_GATE_DOCS, schemaForDoc, templateFrom } from "../../src/core/docs/schema.ts"
import { validateDoc } from "../../src/core/docs/validate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask } from "../../src/core/task/store.ts"
import { writeCardsTo } from "../helpers/cardFiles.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { replaceBody, TASK_CARDS, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const facts = (type: "feature" | "bugfix" = "feature") => ({ type })

describe("schemaForDoc", () => {
  test("resolves the flow's documents, by type, and rejects the rest", () => {
    const plan = schemaForDoc("01-plan.md", facts())
    expect(plan?.type).toBe("plan")
    // Every Plan has its Summary, Done means and Scope; QualityLayer writes the other two.
    expect(plan?.sections.filter((s) => s.required).map((s) => s.heading)).toEqual([
      "Summary",
      "Done means",
      "Scope",
      "Decided with you",
      "Reviews",
    ])
    // A bug's Plan holds its diagnosis: what breaks and why.
    expect(
      schemaForDoc("01-plan.md", facts("bugfix"))
        ?.sections.filter((s) => s.required)
        .map((s) => s.heading),
    ).toEqual([
      "Summary",
      "What breaks",
      "Why",
      "Done means",
      "Scope",
      "Decided with you",
      "Reviews",
    ])
    expect(
      schemaForDoc("agents/01-plan.md", facts())
        ?.sections.filter((s) => s.required)
        .map((s) => s.heading),
    ).toEqual(["Your request", "Checks"])
    expect(schemaForDoc("02-implement.md", facts())?.type).toBe("implement")
    expect(schemaForDoc("03-verify.md", facts())?.type).toBe("verify")
    // The earlier steps' documents are no task documents any more.
    for (const gone of ["01-discuss.md", "02-research.md", "04-outline.md", "07-review.md"])
      expect(schemaForDoc(gone, facts())).toBeUndefined()
    expect(schemaForDoc("notes.md", facts())).toBeUndefined()
    expect(schemaForDoc("README.md", facts())).toBeUndefined()
  })

  test("Implement keeps its decisions and limits for people, its cards, record and checks for agents; Verify its description and stages for people, its records for agents", () => {
    const headings = (name: string) => schemaForDoc(name, facts())?.sections.map((s) => s.heading)
    expect(headings("02-implement.md")).toEqual([
      "Summary",
      "Slices",
      "Decided while building",
      "Known limits",
      "Program design",
    ])
    expect(headings("agents/02-implement.md")).toEqual([
      "Task cards",
      "Proof order",
      "Modules",
      "Resume",
      "Environment",
      "Tried and dropped",
      "Notes",
      "For Verify",
      "Checks",
    ])
    expect(headings("03-verify.md")).toEqual([
      "Why",
      "What changed",
      "Code",
      "Done means",
      "Checks",
      "Changed from the Plan",
      "Ship",
    ])
    expect(headings("agents/03-verify.md")).toContain("Security")
    expect(headings("agents/03-verify.md")).toContain("Verification")
    expect(headings("03-verify.md")).not.toContain("Verification")
    expect(headings("02-implement.md")).not.toContain("Verification")
  })
})

describe("the Plan gate's documents", () => {
  test("the Plan gate approves the Plan alone", () => {
    expect(PLAN_GATE_DOCS).toEqual(["01-plan.md"])
  })
})

describe("validateDoc", () => {
  const DIR = "/repo/docs/plans/t"

  /** A lean task folder with the fixture Plan as its identity file, the documents, and the cited files. */
  async function folder(
    docs: Record<string, string>,
    stage = "plan",
    plan: string = TASK_PLAN,
  ): Promise<ReturnType<typeof memCtx>> {
    const mem = memCtx()
    await mem.ctx.fs.writeFile("/repo/src/main.ts", "x\n")
    await mem.ctx.fs.writeFile("/repo/scripts/build.ts", "x\n")
    await mem.ctx.fs.writeFile(
      join(DIR, "01-plan.md"),
      replaceBody(
        `---\ntitle: t\ntype: feature\nlayout: three\nstage: ${stage}\niterations: 0\n---\n`,
        plan,
      ),
    )
    for (const [name, content] of Object.entries(docs))
      await mem.ctx.fs.writeFile(join(DIR, name), content)
    return mem
  }

  async function errorsOf(mem: ReturnType<typeof memCtx>, name: string) {
    const report = await validateDoc(mem.ctx, DIR, name)
    if (!report.ok) throw new Error(report.error.message)
    return report.data.errors
  }

  const template = (name: string) => {
    const schema = schemaForDoc(name, facts())
    if (schema === undefined) throw new Error(`no schema for ${name}`)
    return templateFrom(schema, "t")
  }

  test("no schema is bad_args", async () => {
    const { ctx } = memCtx()
    const none = await validateDoc(ctx, DIR, "notes.md")
    expect(!none.ok && none.error.code).toBe("bad_args")
  })

  test("the feature fixture's documents validate clean", async () => {
    const mem = await folder({
      "agents/01-plan.md": TASK_PLAN_AGENTS,
      "02-implement.md": template("02-implement.md"),
      "agents/02-implement.md": TASK_CARDS,
    })
    for (const name of [
      "01-plan.md",
      "agents/01-plan.md",
      "02-implement.md",
      "agents/02-implement.md",
    ]) {
      const errors = (await errorsOf(mem, name)).filter((e) => e.severity === "error")
      expect([name, errors]).toEqual([name, []])
    }
  })

  test("a document named by a relative or an absolute path validates the same, and writes nothing", async () => {
    const mem = memCtx()
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("fixture repository missing")
    const task = await createTask(mem.ctx, repo.data, "validate the cards by their path")
    const name = "agents/02-implement.md"
    await writeCardsTo(mem.ctx.fs, join(task.dir, name), TASK_CARDS)
    const before = new Map(mem.fs.files)
    for (const path of [name, join(task.dir, name)]) {
      const report = await validateDoc(mem.ctx, task.dir, path)
      expect(report.ok).toBe(true)
      if (!report.ok) throw new Error(report.error.message)
      expect(report.data.doc).toBe(name)
      expect(report.data.errors.every((e) => e.rule !== "document-missing")).toBe(true)
      const command = await validateCmd(mem.ctx, [path])
      expect(command.ok || command.error.code === "validation_failed").toBe(true)
    }
    expect(mem.fs.files).toEqual(before)
  })

  describe("in a task", () => {
    test("01-plan.md validates as the Plan once the build runs", async () => {
      const mem = await folder({ "agents/01-plan.md": TASK_PLAN_AGENTS }, "implement")
      expect(await errorsOf(mem, "01-plan.md")).toEqual([])
    })

    test("02-implement.md needs no verification section", async () => {
      const mem = await folder(
        {
          "agents/01-plan.md": TASK_PLAN_AGENTS,
          "02-implement.md": template("02-implement.md"),
          "agents/02-implement.md": TASK_CARDS,
        },
        "implement",
      )
      expect((await errorsOf(mem, "02-implement.md")).map((e) => e.message)).not.toContain(
        'required section "## Verification" is missing',
      )
    })
  })
})

// -61, 2026-10-13: a judge round passed `validate` and was then refused by `next` (evidence-required).
// On the Verify record `validate` now runs the same round checks `verify judge` does.
test("validate on the Verify record reports what verify judge refuses in the latest judge round", async () => {
  const f = await verifyFixture()
  const assigned = await f.judge(true, false)
  if (!assigned.ok) throw new Error(assigned.error.message)
  const task = await f.reload()
  await f.ctx.fs.remove(join(task.dir, "evidence", "it1-runtime.txt"))
  const result = await validateCmd(f.ctx, [relative(task.dir, String(assigned.data.record_in))])
  expect(result.ok).toBe(false)
  expect(JSON.stringify(result)).toContain("evidence-resolves")
})
