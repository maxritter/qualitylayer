// The Config panel of a stage: what runs in it, by the names the factory gives.

import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { FactoryInspector } = await import("../../src/ui/factory/FactoryInspector.tsx")

import type { FactorySpec } from "../../src/factory-contracts.ts"
import catalog from "../../src/ui/demo/factory-builtins.json" with { type: "json" }

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const specs = Object.entries(catalog.factories) as unknown as [string, { spec: FactorySpec }][]

function blocks(spec: FactorySpec, stageId: string, title: string): string[] {
  const view = rtl.render(
    <FactoryInspector
      {...({
        spec,
        readiness: { bindings: [] },
        runs: [],
        components: [],
        grants: [],
        paramValues: {},
        selectedStageId: stageId,
      } as unknown as Parameters<typeof FactoryInspector>[0])}
    />,
  )
  const group = view.queryByText(title, { selector: ".fac-blk-title" })?.closest(".fac-blk-group")
  const names = [...(group?.querySelectorAll(".fac-blk-main > span:first-of-type") ?? [])].map(
    (name) => name.textContent ?? "",
  )
  view.unmount()
  return names
}

test("Feature delivery's parallel reviews name the adversarial one apart from the code review", () => {
  const spec = specs.find(([, one]) => one.spec.name === "Feature delivery")?.[1].spec
  expect(spec && blocks(spec, "reviews", "Reviews")).toEqual([
    "Code review",
    "Security review",
    "Adversarial review",
  ])
})

test("no stage of a shipped factory lists two checks or reviews under one name", () => {
  for (const [id, { spec }] of specs)
    for (const stageId of Object.keys(spec.blueprint.stages))
      for (const title of ["Checks", "Reviews"]) {
        const names = blocks(spec, stageId, title)
        expect([id, stageId, title, names]).toEqual([id, stageId, title, [...new Set(names)]])
      }
})
