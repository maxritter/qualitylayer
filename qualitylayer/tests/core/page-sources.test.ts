// A stage's page from the file to the pin: what the validator says of it, which of the four places
// applies, and what a task keeps.

import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { componentCmd } from "../../src/cli/commands/component.ts"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { schemaForDoc } from "../../src/core/docs/schema.ts"
import {
  applyGitignoreVisibilityPatch,
  computeGitVisibility,
  getSchemaText,
  loadFactoryForCheckout,
  pinFactoryClosureForCheckout,
} from "../../src/core/factory/index.ts"
import { PAGE_FORMATS } from "../../src/core/factory/page-formats.ts"
import { pageOf } from "../../src/core/factory/page-schema.ts"
import { readFactoryPin, stageFactoryPin } from "../../src/core/factory-runtime/pin-store.ts"
import { schemaOfRun } from "../../src/core/factory-runtime/task-schema.ts"
import { realCtx } from "../../src/ctx.ts"
import type { FactoryDiagnostic } from "../../src/factory-contracts.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** A repository with a factory `acme` over Standard, and the files each test puts beside it. */
async function repository(files: Record<string, string> = {}, stage = "") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "page-sources-")))
  roots.push(root)
  const cwd = join(root, "shop")
  const home = join(root, ".qualitylayer")
  const ctx = realCtx({
    cwd,
    env: {
      HOME: root,
      QUALITYLAYER_HOME: home,
      PATH: "/usr/bin:/bin",
      QUALITYLAYER_NO_BROWSER: "1",
    },
  })
  const write = async (path: string, text: string) => {
    const at = path.startsWith("~/") ? join(root, path.slice(2)) : join(cwd, path)
    await mkdir(dirname(at), { recursive: true })
    await writeFile(at, text)
  }
  await write(".gitignore", "/.qualitylayer/\n")
  await ctx.git.run(cwd, ["init", "-q"])
  await write(
    ".qualitylayer/factories/acme/factory.yaml",
    `schemaVersion: "0.2.0"
name: Acme
blueprint:
  extends: ql/standard
  x-qualitylayer: { requires: "^1" }
${stage}`,
  )
  for (const [path, text] of Object.entries(files)) await write(path, text)
  const refOf = (factoryId: string) => ({ projectId: "shop", checkoutId: "here", factoryId })
  const load = (factoryId = "acme") => loadFactoryForCheckout(ctx, cwd, refOf(factoryId))
  const pin = (factoryId = "acme") =>
    pinFactoryClosureForCheckout(
      ctx,
      cwd,
      { ref: refOf(factoryId), definitionDigest: "", overlayRevision: "", parameters: {} },
      { kind: "manual", by: "cli" },
    )
  return { ctx, cwd, root, home, write, load, pin }
}

const PLAN_PAGE = `  stages:
    plan:
      x-qualitylayer: { page: pages/plan.md }
`
const OWN = ".qualitylayer/factories/acme/pages/plan.md"
const said = (diagnostics: readonly FactoryDiagnostic[]) =>
  diagnostics.map(({ severity, file, line, message }) => ({ severity, file, line, message }))

describe("a factory's own page", () => {
  test("stands on its stage as text, with its blocks pinned, in place of the stage's sections", async () => {
    const at = await repository(
      { [OWN]: "# Plan\n\n## Threats (block: ql/plan/threat-matrix)\n" },
      PLAN_PAGE,
    )
    const { spec } = await at.load()
    expect(said(spec.diagnostics)).toEqual([])
    expect(spec.blueprint.stages.plan?.page).toMatchObject({
      file: "pages/plan.md",
      from: "factory",
    })
    expect(spec.components).toHaveProperty("ql/plan/threat-matrix")
    const run = await at.pin()
    expect(run.pinnedTexts?.["ql/plan/threat-matrix"]).toContain("ql-data ql/plan/threat-matrix")
  })

  test("an error names the file and the line, and the factory does not start", async () => {
    const at = await repository(
      {
        [OWN]:
          "# Plan\n\n## Goal (summary)\n\n## Risks (table, optional)\n\n## Lineage (block: local/lineage)\n",
      },
      PLAN_PAGE,
    )
    expect(said((await at.load()).spec.diagnostics)).toEqual([
      {
        severity: "error",
        file: "pages/plan.md",
        line: 5,
        message: `Write "only if needed" in place of "optional".`,
      },
      {
        severity: "error",
        file: "pages/plan.md",
        line: 7,
        message: `Referenced component "local/lineage" was not found`,
      },
    ])
    await expect(at.pin()).rejects.toThrow("pages/plan.md:5: Write")
  })

  test("a missing file and a stage without a page of QualityLayer's are errors", async () => {
    const missing = await repository({}, PLAN_PAGE)
    expect((await missing.load()).spec.diagnostics).toContainEqual(
      expect.objectContaining({ code: "ql.page", message: "no pages/plan.md in this factory" }),
    )
    const checks = await repository(
      { ".qualitylayer/factories/acme/pages/docs.md": "## Notes\n" },
      `  stages:
    docs:
      worker: lead
      prompt: Write the docs.
      to: end
      x-qualitylayer: { surface: stage, page: pages/docs.md }
`,
    )
    expect((await checks.load()).spec.valid).toBe(false)
  })

  test("`sections` and `blocks` beside a page in the same file are a warning; inherited ones go quietly", async () => {
    const both = `  stages:
    plan:
      x-qualitylayer:
        page: pages/plan.md
        blocks: [ql/plan/threat-matrix]
        sections:
          - { add: rollback, title: Rollback, as: numbered, after: approach }
`
    const at = await repository({ [OWN]: "## Notes\n" }, both)
    const { spec } = await at.load()
    expect(spec.valid).toBe(true)
    expect(said(spec.diagnostics)).toEqual([
      expect.objectContaining({
        severity: "warning",
        message: `"page" takes the place of "sections" and "blocks" on this stage. Name them in pages/plan.md and take them out here.`,
      }),
    ])
    expect(spec.blueprint.stages.plan?.planSections).toBeUndefined()
    expect(spec.components).not.toHaveProperty("ql/plan/threat-matrix")
  })
})

describe("the pages a repository and a person give every factory", () => {
  const titles = (run: Parameters<typeof pageOf>[0], surface: "plan" | "build" | "verify") =>
    pageOf(run, surface)?.entries.flatMap(({ part, title }) => (part === null ? [title] : []))

  test("the factory's own comes first, then the repository's, then the person's, stage by stage", async () => {
    const at = await repository(
      {
        [OWN]: "## Own\n",
        ".qualitylayer/pages/plan.md": "## Repository\n",
        "~/.qualitylayer/pages/plan.md": "## Person\n",
        "~/.qualitylayer/pages/verify.md": "## Person\n",
      },
      PLAN_PAGE,
    )
    const acme = await at.pin()
    expect(titles(acme, "plan")).toEqual(["Own"])
    expect(titles(acme, "verify")).toEqual(["Person"])
    expect(titles(acme, "build")).toBeUndefined()
    const standard = await at.pin("ql/standard")
    expect(titles(standard, "plan")).toEqual(["Repository"])
    expect(standard.pinnedSpec.blueprint.stages.plan?.page).toEqual({
      file: ".qualitylayer/pages/plan.md",
      from: "repository",
      text: "## Repository\n",
    })
  })

  test("a page with an error, a missing block or a link out of its folder is left for the next", async () => {
    const at = await repository({
      ".qualitylayer/pages/plan.md": "# Plan\n\n## Scope (colums: In, Out)\n",
      "~/.qualitylayer/pages/plan.md": "## Person\n",
      ".qualitylayer/pages/implement.md": "## Lineage (block: local/lineage)\n",
      "elsewhere/verify.md": "## Linked\n",
    })
    await symlink(
      join(at.cwd, "elsewhere/verify.md"),
      join(at.cwd, ".qualitylayer/pages/verify.md"),
    )
    const run = await at.pin("ql/standard")
    expect(titles(run, "plan")).toEqual(["Person"])
    expect(titles(run, "build")).toBeUndefined()
    expect(titles(run, "verify")).toBeUndefined()
    expect(run.skippedPages).toEqual([
      {
        file: ".qualitylayer/pages/plan.md",
        line: 3,
        message: `"colums: In, Out" is not a format. Did you mean "columns: In, Out"?`,
      },
      {
        file: ".qualitylayer/pages/implement.md",
        line: 1,
        message: `Referenced component "local/lineage" was not found`,
      },
      {
        file: ".qualitylayer/pages/verify.md",
        line: 1,
        message: expect.stringContaining("Symbolic link is forbidden"),
      },
    ])
  })

  test("a factory without a page keeps its sections: after the page's own, before its first group", async () => {
    const at = await repository(
      {
        ".qualitylayer/pages/plan.md":
          "## Notes\n\n## Costs\n\n# Operations\n\n## Rollout (timeline)\n",
      },
      `  stages:
    plan:
      x-qualitylayer:
        blocks: [ql/plan/threat-matrix]
        sections:
          - { add: rollback, title: Rollback, as: numbered, after: approach, hint: how to undo it }
          - { add: costs, title: Costs, as: text, after: approach }
          - { omit: launch }
`,
    )
    const page = pageOf(await at.pin(), "plan")
    expect(page?.entries.map(({ title }) => title)).toEqual([
      "Summary",
      "Notes",
      "Costs",
      "Threat Matrix",
      "Rollback",
      "Done means",
      "Decided with you",
      "Reviews",
      "Rollout",
    ])
    expect(page?.entries.find(({ title }) => title === "Rollback")?.section).toMatchObject({
      format: "steps",
      hint: "how to undo it",
    })
  })

  test("a task keeps the page it started with, through its pin on disk", async () => {
    const at = await repository({ ".qualitylayer/pages/plan.md": "## First\n" })
    const run = await at.pin("ql/standard")
    const { stagingDir } = await stageFactoryPin(at.ctx, run)
    await at.write(".qualitylayer/pages/plan.md", "## Second\n")
    const kept = await readFactoryPin(at.ctx, stagingDir)
    expect(titles(kept?.run, "plan")).toEqual(["First"])
    const later = await at.pin("ql/standard")
    expect(titles(later, "plan")).toEqual(["Second"])
    expect(later.definitionDigest).not.toBe(run.definitionDigest)
  })

  test("without a page a pin says nothing of pages", async () => {
    const at = await repository()
    const run = await at.pin("ql/standard")
    expect(run).not.toHaveProperty("skippedPages")
    expect(JSON.stringify(run.pinnedSpec.blueprint)).not.toContain(`"page"`)
    expect(pageOf(run, "plan")).toBeNull()
    for (const name of ["01-plan.md", "02-implement.md", "03-verify.md", "agents/01-plan.md"])
      expect(schemaOfRun(name, { type: "bugfix" }, run)).toEqual(
        schemaForDoc(name, { type: "bugfix" }),
      )
  })
})

describe("the commands", () => {
  test("validate checks the shared pages, show names each page's place", async () => {
    const at = await repository({
      ".qualitylayer/pages/plan.md": "## Notes (code)\n",
      "~/.qualitylayer/pages/plan.md": "## Notes\n",
    })
    for (const args of [["validate", "ql/standard"], ["validate"]]) {
      const checked = await factoryCmd(at.ctx, args)
      expect(checked.ok ? null : checked.error).toMatchObject({
        errors: [{ line: 1, rule: "ql.page", message: expect.stringContaining(`write "snippet"`) }],
      })
    }
    const shown = await factoryCmd(at.ctx, ["show"])
    expect(shown.ok && shown.data).toMatchObject({
      pages: [{ stage: "plan", file: "~/.qualitylayer/pages/plan.md", from: "person" }],
      skippedPages: [{ file: ".qualitylayer/pages/plan.md", line: 1 }],
    })
    await at.write(".qualitylayer/pages/plan.md", "## Notes (snippet)\n")
    expect((await factoryCmd(at.ctx, ["validate"])).ok).toBe(true)
  })

  test("Git sees the shared pages once the suggested rules are in", async () => {
    const at = await repository({ ".qualitylayer/pages/plan.md": "## Notes\n" })
    const seen = () => computeGitVisibility(at.ctx, at.cwd, [".qualitylayer/pages/plan.md"])
    expect((await seen()).overall).toBe("ignored")
    await applyGitignoreVisibilityPatch(at.ctx, at.cwd)
    await applyGitignoreVisibilityPatch(at.ctx, at.cwd)
    expect(await seen()).toMatchObject({ overall: "uncommitted", runtimeFilesStillIgnored: true })
    const rules = (await at.ctx.fs.readFile(join(at.cwd, ".gitignore"))).split("\n")
    expect(rules.filter((rule) => rule === "!/.qualitylayer/pages/")).toHaveLength(1)
  })

  test("component use writes the block into the factory's own page", async () => {
    const at = await repository({ [OWN]: "# Plan\n\n## Notes\n\nShort.\n\n## Costs\n" }, PLAN_PAGE)
    const use = (...more: string[]) =>
      componentCmd(at.ctx, ["use", "ql/plan/threat-matrix", "--factory", "acme", ...more])
    const wrong = await use("--after", "launch")
    expect(JSON.stringify(wrong)).toContain("It has Notes, Costs.")
    expect((await use("--as", "who-attacks", "--after", "notes")).ok).toBe(true)
    expect((await use()).ok).toBe(true)
    expect(await at.ctx.fs.readFile(join(at.cwd, OWN))).toBe(
      "# Plan\n\n## Notes\n\nShort.\n\n## Who Attacks (block: ql/plan/threat-matrix)\n\n## Costs\n\n## Threat matrix (block: ql/plan/threat-matrix)\n",
    )
  })
})

test("the schema and the authoring skill know every format", async () => {
  expect(getSchemaText("x-qualitylayer")?.text).toContain('"pattern": "^pages/')
  const skill = await Bun.file(
    join(import.meta.dir, "../../../factory/skills/factory-authoring/SKILL.md"),
  ).text()
  for (const format of PAGE_FORMATS) expect(skill, format).toMatch(new RegExp(`\`${format}[\`:]`))
})
