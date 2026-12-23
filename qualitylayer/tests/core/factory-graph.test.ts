import { expect, test } from "bun:test"
import {
  readBuiltinBlueprintFiles,
  sha256Text,
  validateFactoryFiles,
} from "../../src/core/factory/index.ts"
import { assertCompletableGraph } from "../../src/core/factory-runtime/reducer.ts"
import { factoryPath } from "../../src/ui/new-task-factory.ts"

function reordered(cycle = false) {
  const { files } = readBuiltinBlueprintFiles("standard")
  const yaml = files["factory.yaml"]?.content ?? ""
  const plan = yaml.indexOf("\n    plan:", yaml.indexOf("\nblueprint:"))
  const implement = yaml.indexOf("\n    implement:", plan)
  const verify = yaml.indexOf("\n    verify:", implement)
  const swapped =
    yaml.slice(0, plan) +
    yaml.slice(implement, verify) +
    yaml.slice(plan, implement) +
    yaml.slice(verify)
  const content = cycle
    ? swapped.replace("to: verify", "to: [{stage: plan, when: Retry}, {stage: verify, when: Done}]")
    : swapped
  return validateFactoryFiles({
    id: "ql/standard",
    builtIn: true,
    relDir: null,
    rawFiles: { ...files, "factory.yaml": { content, sha256: sha256Text(content) } },
  })
}

test("reordering stages changes neither startup nor the New task path", async () => {
  const { spec, valid } = await reordered()
  expect(valid).toBe(true)
  expect(assertCompletableGraph(spec)).toEqual({ ok: true })
  expect(factoryPath(spec).map(({ stage }) => stage.id)).toEqual(["plan", "implement", "verify"])
})

test("validation and startup identify the same unbounded automatic cycle", async () => {
  const { spec, valid, diagnostics } = await reordered(true)
  const check = assertCompletableGraph(spec)
  expect(check.ok).toBe(false)
  expect(valid).toBe(false)
  if (!check.ok) expect(diagnostics.map((d) => d.message)).toContain(check.message)
})
