// One value changed in factory.yaml, and the lines of a drawn factory: both plain functions.
import { describe, expect, test } from "bun:test"
import { parse as parseYaml } from "yaml"
import type { FactorySpec } from "../../src/factory-contracts.ts"
import { blueprintEdges } from "../../src/ui/factory/blueprint/edge-routes.ts"
import {
  updateParameterDefaultInYaml,
  updateStageMemoryInYaml,
} from "../../src/ui/factory/factory-yaml-edit.ts"

const FACTORY = `x-qualitylayer:
  parameters:
    first:
      type: boolean
      default: true
    last:
      type: enum
      choices: [ask, skip]

  # The checks this repository runs.
  checks:
    suites: {}
blueprint:
  stages:
    plan:
      worker: lead
      x-qualitylayer:
        stages:
          note: x
      memory: auto
    verify:
      worker: lead

# Reviews of the finished change.
reviews: {}
`

type Written = {
  "x-qualitylayer": { parameters: Record<string, unknown>; checks: unknown }
  blueprint: { stages: Record<string, unknown> }
  reviews: unknown
}
const read = (yaml: string) => parseYaml(yaml) as Written

describe("one value of factory.yaml", () => {
  test("the last parameter without a default gets one, before the section that follows", () => {
    const next = updateParameterDefaultInYaml(FACTORY, "last", "skip")
    expect(read(next)["x-qualitylayer"].parameters).toMatchObject({
      first: { default: true },
      last: { type: "enum", choices: ["ask", "skip"], default: "skip" },
    })
    expect(next).toContain(`      choices: [ask, skip]
      default: skip

  # The checks this repository runs.
  checks:
`)
  })

  test("the last stage without a memory line gets one, before the section that follows", () => {
    const next = updateStageMemoryInYaml(FACTORY, "verify", "off")
    // Where the engine reads it: beside `worker` it would be no setting at all.
    expect(read(next).blueprint.stages.verify).toEqual({
      worker: "lead",
      "x-qualitylayer": { memory: "off" },
    })
    expect(read(next).reviews).toEqual({})
    expect(next).toContain("# Reviews of the finished change.\nreviews: {}\n")
  })

  test("a line that is there is written over, also below a nested section of the same name", () => {
    const next = updateStageMemoryInYaml(FACTORY, "plan", "read-only")
    expect(read(next).blueprint.stages.plan).toMatchObject({ memory: "read-only" })
    expect(next.split("\n")).toHaveLength(FACTORY.split("\n").length)
  })

  test.each([
    ["{ surface: verify, memory: auto }", '{ surface: verify, memory: "off" }'],
    ["{ memory: { read: true }, page: a.md }", '{ memory: "off", page: a.md }'],
    ["{ surface: verify }", '{ memory: "off", surface: verify }'],
  ])("a stage's settings on one line, %s, take it there", (before, after) => {
    const stage = (settings: string) =>
      `blueprint:\n  stages:\n    verify:\n      worker: lead\n      x-qualitylayer: ${settings}\n`
    expect(updateStageMemoryInYaml(stage(before), "verify", "off")).toBe(stage(after))
  })

  test("a memory written over several lines is replaced whole", () => {
    const stage = (memory: string) =>
      `blueprint:\n  stages:\n    verify:\n      x-qualitylayer:\n        memory:${memory}\n        # The page.\n        page: a.md\n`
    const block = "\n          # Reads only.\n          read: true\n          capture: false"
    expect(updateStageMemoryInYaml(stage(block), "verify", "auto")).toBe(stage(" auto"))
  })

  test("a stage that only the extended factory has is opened for it", () => {
    const next = updateStageMemoryInYaml("blueprint:\n  extends: ql/standard\n", "plan", "off")
    expect(read(next).blueprint).toEqual({
      extends: "ql/standard",
      stages: { plan: { "x-qualitylayer": { memory: "off" } } },
    } as never)
  })

  test.each([
    [
      "{ type: boolean, default: true, scope: task }",
      "{ type: boolean, default: false, scope: task }",
    ],
    ["{ type: boolean }", "{ default: false, type: boolean }"],
  ])("a parameter on one line, %s, takes its default there", (before, after) => {
    const factory = (last: string) =>
      `x-qualitylayer:\n  parameters:\n    first:\n      type: boolean\n    last: ${last}\n`
    expect(updateParameterDefaultInYaml(factory(before), "last", false)).toBe(factory(after))
  })

  test.each([
    ['{ type: string, default: "AGPL-*, GPL-*", scope: task }', "MIT"],
    ["{ type: string, default: 'it''s, x', scope: task }", "MIT"],
    ["{ type: string, default: x, scope: task }", "a, b"],
    ["{ type: string, default: x, scope: task }", ""],
    ['{ type: string, label: "a, default: q", default: x }', "MIT"],
    ['{ "type": "string", "default": "x, y" }', 'say "a", {b}'],
  ])("a text parameter on one line, %s, set to %j keeps its other keys", (entry, value) => {
    const factory = `x-qualitylayer:\n  parameters:\n    deny: ${entry}\n`
    const next = updateParameterDefaultInYaml(factory, "deny", value)
    expect(read(next)["x-qualitylayer"].parameters).toEqual({
      deny: { ...(parseYaml(entry) as object), default: value },
    })
  })

  test.each(["a: b", "x # y", "[a", "*", "", "5", "true"])(
    "a text parameter over several lines set to %j stays that text",
    (value) => {
      const next = updateParameterDefaultInYaml(FACTORY, "first", value)
      expect(read(next)["x-qualitylayer"].parameters).toMatchObject({ first: { default: value } })
    },
  )

  test("a parameter the file does not have changes nothing", () => {
    expect(updateParameterDefaultInYaml(FACTORY, "plan", true)).toBe(FACTORY)
  })
})

test("two ways back into the same stage are two lines", () => {
  const spec = {
    blueprint: {
      stageOrder: ["build"],
      stages: {
        build: {
          gates: {},
          to: [
            { stage: "build", fact: "checks.failed" },
            { stage: "build", fact: "gate.changes" },
          ],
        },
      },
    },
  } as unknown as FactorySpec
  const box = (id: string) => (id === "build" ? { x: 200, y: 100, w: 240, h: 80 } : null)
  const ids = blueprintEdges({ spec, selectedStageId: null, box }).map(({ id }) => id)
  expect(ids).toHaveLength(2)
  expect(new Set(ids).size).toBe(2)
})
