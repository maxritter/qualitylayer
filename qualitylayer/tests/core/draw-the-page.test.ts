// How a stop's page reaches the agent: one instruction for every stage of every factory that ends in
// the person's decision, with the factory's own sentence and the parts it always wants.

import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { phaseText } from "#workflow"
import { standardStageTexts } from "../../scripts/public/standard-stages.ts"
import { factoryEngine } from "../../src/core/factory/index.ts"
import { pinnedTextsOf } from "../../src/core/factory/pinned-texts.ts"
import { stageCompassOf } from "../../src/core/factory-runtime/stage-compass.ts"
import { drawPage, stageText } from "../../src/core/factory-runtime/stage-text.ts"
import { onceText } from "../../src/core/next-once.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { reviewBrief } from "../../src/core/review/review-only-brief.ts"
import { stopOf } from "../../src/core/stop/names.ts"
import { createTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { FactorySpec, ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import { builtinFactories } from "../../src/server/factory-control.ts"
import { memCtx } from "../helpers/memCtx.ts"

const home = await mkdtemp(join(tmpdir(), "ql-draw-page-"))
afterAll(() => rm(home, { recursive: true, force: true }))

async function builtins(): Promise<{ spec: FactorySpec; texts: Record<string, string> }[]> {
  const ctx = realCtx({ cwd: home, env: { HOME: home, QUALITYLAYER_HOME: home } })
  const loaded: { spec: FactorySpec; texts: Record<string, string> }[] = []
  for (const { id } of await builtinFactories(ctx)) {
    const ref = { projectId: "", checkoutId: "", factoryId: id }
    const { spec, rawFiles } = await factoryEngine.loadFactory(ctx, ref)
    loaded.push({ spec, texts: await pinnedTextsOf(ctx, home, ref, spec, rawFiles) })
  }
  return loaded
}
const builtinSpecs = async () => (await builtins()).map(({ spec }) => spec)

const runOf = (spec: FactorySpec, stageId: string, pinnedTexts: Record<string, string> = {}) =>
  ({
    factoryName: spec.name,
    pinnedSpec: spec,
    pinnedTexts,
    attempts: [],
    executingStageId: stageId,
  }) as unknown as ResolvedFactoryRun

describe("every built-in factory", () => {
  test("hands over the page at each stop, with that stop's name and sentence, and nowhere else", async () => {
    let stops = 0
    let stages = 0
    for (const spec of await builtinSpecs())
      for (const [id, stage] of Object.entries(spec.blueprint.stages)) {
        stages += 1
        const text = stageText(runOf(spec, id), id)
        const gate = stopOf(stage)
        if (gate === null) {
          expect(text, `${spec.id} ${id}`).not.toContain("## Draw the page")
          continue
        }
        stops += 1
        expect(text.split("## Draw the page"), `${spec.id} ${id}`).toHaveLength(2)
        expect(text).toContain(`\`artifacts/page-${id}.html\``)
        expect(text).toContain(`**${gate.prompt}**`)
        expect(text).not.toMatch(/\{(?:page|ask)\}/)
      }
    expect({ stages, stops }).toEqual({ stages: 54, stops: 24 })
  })

  test("wants nothing on a page that the instruction leaves to the agents' file", async () => {
    expect(phaseText("page")).toContain("**Leave out what only agents need:** commands that build")
    for (const { spec, texts } of await builtins())
      for (const [id, stage] of Object.entries(spec.blueprint.stages)) {
        const [, wanted = ""] = stageText(runOf(spec, id, texts), id).split("**This factory wants")
        expect(wanted, `${spec.id} ${id}`).not.toMatch(/exact command\b/i)
        // The reviewers of a Verify start after its page is drawn: it cannot show their verdicts.
        const later = !Object.values(spec.blueprint.stages).some((s) => s.surface === "reviews")
        if (stage.surface === "verify" && later)
          expect(stopOf(stage)?.prompt, `${spec.id} ${id}`).not.toContain("verdict")
      }
  })

  test("says a sentence once in a stage's brief", async () => {
    for (const { spec, texts } of await builtins())
      for (const id of Object.keys(spec.blueprint.stages)) {
        const said = stageText(runOf(spec, id, texts), id)
          .split(/(?<=[.:])\s+/)
          .filter((sentence) => sentence.length > 40)
        expect(new Set(said).size, `${spec.id} ${id}`).toBe(said.length)
      }
  })

  test("asks for the review in words the person knows: never Done means", async () => {
    for (const spec of await builtinSpecs())
      for (const stage of Object.values(spec.blueprint.stages))
        expect(stopOf(stage)?.prompt ?? "", `${spec.id} ${stage.id}`).not.toContain("Done means")
  })
})

test("a stage of the factory's own names its page while it is worked, and says what its file is for", async () => {
  const spec = (await builtinSpecs()).find(({ id }) => id === "ql/bugfix")
  if (spec === undefined) throw new Error("no Bugfix")
  const attempt = { attemptId: "a1", stageId: "reproduce", status: "running", visit: 1, gates: [] }
  const run = {
    ...runOf(spec, "reproduce"),
    status: "running",
    executingAttemptId: "a1",
    attempts: [attempt],
  } as unknown as ResolvedFactoryRun
  const reply = stageCompassOf(run)
  expect(reply?.message).toContain("Draw its page, `artifacts/page-reproduce.html`")
  expect(reply?.moves[0]?.command).toContain("--output <file>")
})

describe("the instruction", () => {
  test("names the page, its sentence and what the factory always wants, a condition with it", () => {
    const plain = drawPage("plan", "Review what $& will be built.")
    expect(plain).toContain("`artifacts/page-plan.html`")
    expect(plain).toContain("**Review what $& will be built.**")
    expect(plain).toContain("`qualitylayer artifact new page-plan`")
    expect(plain).not.toContain("This factory wants")
    const own = drawPage("plan", "Review it.", { always: "- **Risks** (only if needed)" })
    expect(own).toContain("**This factory wants these parts on the page,**")
    expect(own).toEndWith("- **Risks** (only if needed)")
  })

  test("says what a Plan makes clear, what a result does, and leaves the form to the agent", () => {
    const [plan = "", result = "", stage = ""] = (["plan", "verify", "stage"] as const).map(
      (surface) => drawPage("x", "Review it.", { surface }),
    )
    for (const text of [plan, result, stage]) {
      expect(text).toContain(`<pre class="mermaid">`)
      for (const kind of ["flowchart", "sequenceDiagram", "stateDiagram-v2", "erDiagram"])
        expect(text).toContain(`\`${kind}\``)
      expect(text).toContain("Headings, order and look are yours")
      // Every form is on offer, and none is asked for (Max, 28 December 2026).
      expect(text).toContain("none of them is a must")
      expect(text).toContain("Many pages need none, and three are the most")
      expect(text).not.toContain("{shape}")
    }
    // What version 15's Plan had a section for has to be clear on the page.
    for (const word of ["problem", "stored data", "interfaces", "assumed", "keep working", "back"])
      expect(plan).toContain(word)
    expect(result).toContain("does not tell the Plan again")
    expect(result).toContain("**What was tested:**")
    expect(stage).toContain("on one real case")
  })

  test("leaves the proof to QualityLayer and lets no stop wait for the page", () => {
    const text = phaseText("page") ?? ""
    expect(text).toContain("<section data-ql-proof></section>")
    expect(text).toContain("data-ql-evidence=")
    expect(text).toContain("data-ql-view=")
    expect(text).toContain("nothing waits for the page")
    // The pull request, the commit message and Jira take their words from the page.
    expect(text).toContain("names no folder of this computer, no session and no agent note")
  })

  test("a task without a factory run gets it at Plan and at Verify, never while it builds", async () => {
    const { ctx } = memCtx()
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const { factory: _factory, ...task } = await createTask(ctx, repo.data, "Add a flag")
    const served = async (step: "plan" | "implement" | "verify", text = phaseText(step)) =>
      String(
        (
          await onceText(ctx, { ...task, layout: "three" }, step, {
            phase: step,
            instructions: text,
          })
        ).instructions,
      )
    expect(await served("plan")).toContain("`artifacts/page-plan.html`")
    expect(await served("implement")).not.toContain("## Draw the page")
    expect(await served("verify")).toContain("`artifacts/page-verify.html`")
    // The reviewer's hand-out comes after the step's text and does not repeat it.
    expect(await served("verify", phaseText("verify-judge"))).not.toContain("## Draw the page")
  })

  test("a review-only task draws its findings", async () => {
    const { ctx } = memCtx()
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const task = await createTask(ctx, repo.data, "Review it", { type: "review" })
    const { instructions } = await reviewBrief(ctx, task)
    expect(String(instructions)).toContain("`artifacts/page-review.html`")
    expect(String(instructions).match(/## Draw the page/g)).toHaveLength(1)
  })
})

test("Standard's open stage texts and review briefs are the workflow's own (bun run sync:components rewrites them)", async () => {
  for (const [path, text] of await standardStageTexts())
    expect(await readFile(path, "utf8"), path).toBe(text)
})
