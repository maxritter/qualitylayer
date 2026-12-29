import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { PHASES, phaseText } from "#workflow"
import { parseDoc, patchFrontmatter, withFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { fillNames } from "../../src/core/docs/names.ts"
import { taskStart } from "../../src/core/next.ts"
import { planIsUnwritten } from "../../src/core/plan-written.ts"
import { everyText } from "../../src/workflow/assets.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { evalProblems } from "../release/eval-shape.ts"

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

  test("the UI Plan reaches the registered local authoring guide once", () => {
    const guide = phaseText("artifact-authoring")
    expect(guide).toBeDefined()
    expect(everyText()["phase:artifact-authoring"]).toBe(guide)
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

describe("the texts of a task", () => {
  test("every text served to a task names its own files and keeps no for: block", () => {
    for (const name of PHASES) {
      const text = fillNames(phaseText(name) ?? "")
      expect(text, name).not.toMatch(/<!-- \/?for(:[a-z]+)? -->/)
      expect(text, name).not.toMatch(/\{(?:[a-z]+_(?:doc|details|page)|records_dir|reviews_dir)\}/)
    }
  })

  test("a start says everything once: the text, the file to fill in with the project's checks, under 6,000 characters", async () => {
    const mem = memCtx()
    await mem.ctx.fs.writeFile(
      join(mem.repoRoot, "package.json"),
      '{"scripts":{"test":"vitest run","lint":"eslint .","dev":"vite"}}',
    )
    const started = await taskStart(mem.ctx, "Export the report as CSV", { answers: "terminal" })
    if (!started.ok) throw new Error(started.error.message)
    const text = String(started.data.instructions)
    const file = `docs/plans/${String(started.data.task)}/01-plan.md`
    expect(text).toContain(`Fill in \`${file}\``)
    expect(text).toContain("qualitylayer artifact new page-plan")
    expect(text).not.toMatch(/\{[a-z_]+\}/)
    expect(JSON.stringify(started.data).length).toBeLessThan(6_000)
    const plan = await mem.ctx.fs.readFile(join(mem.repoRoot, file))
    expect(plan).toContain("**Project checks:** `npm run lint` · `npm run test`")
    expect(planIsUnwritten(plan)).toBe(true)
  })
})
