// How a factory's words reach the agent: each stage says what it is for, asks for the person's page
// where a stop of its own has one, and repeats nothing.

import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { standardStageTexts } from "../../scripts/public/standard-stages.ts"
import { factoryEngine } from "../../src/core/factory/index.ts"
import { pinnedTextsOf } from "../../src/core/factory/pinned-texts.ts"
import { stageCompassOf } from "../../src/core/factory-runtime/stage-compass.ts"
import { standardSurface } from "../../src/core/factory-runtime/stage-hold.ts"
import { stageText } from "../../src/core/factory-runtime/stage-text.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { reviewBrief } from "../../src/core/review/review-only-brief.ts"
import { stopOf } from "../../src/core/stop/names.ts"
import { createTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { FactorySpec, ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import { factoriesEverywhere } from "../../src/server/factory-control.ts"
import { memCtx } from "../helpers/memCtx.ts"

const home = await mkdtemp(join(tmpdir(), "ql-draw-page-"))
afterAll(() => rm(home, { recursive: true, force: true }))

async function builtins(): Promise<{ spec: FactorySpec; texts: Record<string, string> }[]> {
  const ctx = realCtx({ cwd: home, env: { HOME: home, QUALITYLAYER_HOME: home } })
  const loaded: { spec: FactorySpec; texts: Record<string, string> }[] = []
  for (const { id } of await factoriesEverywhere(ctx)) {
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
  test("asks for a page at each stop of its own, with that stop's sentence; Standard's pages are in the task's text", async () => {
    let own = 0
    for (const spec of await builtinSpecs())
      for (const [id, stage] of Object.entries(spec.blueprint.stages)) {
        const text = stageText(runOf(spec, id), id)
        const gate = stopOf(stage)
        const page = `\`qualitylayer artifact new page-${id}\``
        if (gate === null) expect(text, `${spec.id} ${id}`).not.toContain(page)
        if (gate === null || standardSurface(stage) || stage.noPage || spec.background) continue
        own += 1
        expect(text, `${spec.id} ${id}`).toContain(page)
        expect(text, `${spec.id} ${id}`).toContain(gate.prompt)
      }
    expect(own).toBeGreaterThan(0)
  })

  test("wants no command and no verdict of a later reviewer on a page", async () => {
    for (const { spec, texts } of await builtins())
      for (const [id, stage] of Object.entries(spec.blueprint.stages)) {
        const [, wanted = ""] = stageText(runOf(spec, id, texts), id).split(
          "**The people here have their own template",
        )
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

test("a stage of the factory's own says what it is for, and that its output is handed in with it", async () => {
  const spec = (await builtinSpecs()).find(({ id }) => id === "ql/bugfix")
  if (spec === undefined) throw new Error("no Bugfix")
  const attempt = { attemptId: "a1", stageId: "reproduce", status: "running", visit: 1, gates: [] }
  const run = {
    ...runOf(spec, "reproduce"),
    status: "running",
    executingAttemptId: "a1",
    attempts: [attempt],
  } as unknown as ResolvedFactoryRun
  const reply = stageCompassOf(run, new Map())
  expect(reply?.message).toStartWith("Reproduce: ")
  expect(reply?.moves[0]?.command).toContain("--output <file>")
})

test("a review-only task draws its findings", async () => {
  const { ctx } = memCtx()
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const task = await createTask(ctx, repo.data, "Review it", { type: "review" })
  const { instructions } = await reviewBrief(ctx, task)
  expect(String(instructions)).toContain("`qualitylayer artifact new page-review`")
})

test("Standard's open stage texts and review briefs are the workflow's own (bun run sync:components rewrites them)", async () => {
  for (const [path, text] of await standardStageTexts())
    expect(await readFile(path, "utf8"), path).toBe(text)
})
