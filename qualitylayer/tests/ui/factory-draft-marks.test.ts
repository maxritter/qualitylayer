import { expect, test } from "bun:test"
import type { FactoryDraftState, FactorySpec } from "../../src/factory-contracts.ts"
import demoDraft from "../../src/ui/demo/factory-draft.json" with { type: "json" }
import repos from "../../src/ui/demo/factory-repos.json" with { type: "json" }
import { drawnStages } from "../../src/ui/factory/draft-marks.ts"

const live = repos.factories["acme-delivery"].spec as unknown as FactorySpec
const draft = demoDraft as unknown as FactoryDraftState & { spec: FactorySpec }
const marks = (spec: FactorySpec, files: FactoryDraftState["files"] = []) =>
  drawnStages(live, spec, files).flatMap(({ id, mark }) => (mark ? [[id, mark]] : []))

test("a draft marks what is new, changed and removed, and a removed stage keeps its place", () => {
  const drawn = drawnStages(live, draft.spec, draft.files)
  expect(drawn.map(({ id, mark }) => (mark ? `${id}: ${mark}` : id))).toEqual([
    "plan",
    "implement",
    "simplify: removed",
    "checks",
    "contract: new",
    "reviews: changed",
    "verify",
  ])
})

test("the same factory has no mark", () => {
  expect(marks(structuredClone(live))).toEqual([])
})

test("a stage is changed by its text, its checks and where it goes on", () => {
  const text = { relPath: "stages/implement.md", before: "a", after: "b" }
  expect(marks(structuredClone(live), [text])).toEqual([["implement", "changed"]])
  const inside = structuredClone(live) as unknown as {
    blueprint: { stages: Record<string, { scope?: object }> }
  }
  const inner = { id: "retry", promptFile: "stages/retry.md", to: [] }
  Object.assign(inside.blueprint.stages.implement ?? {}, {
    scope: { start: [], stageOrder: ["retry"], stages: { retry: inner } },
  })
  const spec = inside as unknown as FactorySpec
  const retry = { relPath: "stages/retry.md", before: "a", after: "b" }
  expect(drawnStages(spec, spec, [retry]).flatMap((s) => (s.mark ? [s.id] : []))).toEqual([
    "implement",
  ])

  const checks = structuredClone(live) as { suites: Record<string, { label?: string }> }
  Object.assign(checks.suites["pre-pr"] ?? {}, { label: "All checks" })
  expect(marks(checks as unknown as FactorySpec)).toEqual([
    ["checks", "changed"],
    ["verify", "changed"],
  ])

  const way = structuredClone(live) as unknown as {
    blueprint: { stages: Record<string, { to: { stage: string }[] }> }
  }
  const back = way.blueprint.stages.reviews?.to[0]
  if (back) back.stage = "simplify"
  expect(marks(way as unknown as FactorySpec)).toEqual([["reviews", "changed"]])
})
