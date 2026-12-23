// `qltyWhileBuilding` left ql/standard in version 16: what was saved with it still loads.
import { afterAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sha256Text } from "../../src/core/factory/components/digest.ts"
import { readBuiltinBlueprintFiles, validateFactoryFiles } from "../../src/core/factory/index.ts"
import { readStandardOverlay, standardOverridePath } from "../../src/core/factory/overlay.ts"
import { realCtx } from "../../src/ctx.ts"
import { readStandardDefaults, writeStandardDefaults } from "../../src/server/standard-defaults.ts"

const KEY = "qltyWhileBuilding"
const roots: string[] = []
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

test("Standard has no such parameter and claims no check after each slice", () => {
  expect(readBuiltinBlueprintFiles("standard").files["factory.yaml"]?.content).not.toMatch(
    /qltyWhileBuilding|whileBuilding/,
  )
})

test("saved defaults that hold it load, and the next save leaves it out", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-retired-")))
  roots.push(root)
  const home = join(root, "state")
  const ctx = realCtx({ cwd: root, env: { HOME: root, QUALITYLAYER_HOME: home } })
  await mkdir(join(home, "factories"), { recursive: true })
  await writeFile(
    standardOverridePath(ctx),
    `overlay: 1\nfactory: ql/standard\nparameters:\n  ${KEY}: false\n  sonar: false\n`,
  )
  const read = await readStandardOverlay(ctx)
  expect(read.diagnostics).toEqual([])
  expect(read.overlay?.parameters).toEqual({ sonar: false })
  expect((await readStandardDefaults(ctx, null)).personal).toEqual({ sonar: false })
  await writeStandardDefaults(ctx, null, { parameters: { pullRequest: "draft" } })
  const saved = await readFile(standardOverridePath(ctx), "utf8")
  expect(saved).toContain("pullRequest: draft")
  expect(saved).not.toContain(KEY)
})

const overlay = async (parameter: string, stages = "") => {
  const yaml = `schemaVersion: "0.2.0"
name: Team
repositories: []
workerDefaults:
  model: ql/role
x-qualitylayer:
  profile: 1
  kind: task
  parameters:
    ${KEY}: ${parameter}
blueprint:
  extends: ql/standard
  x-qualitylayer:
    requires: "^1"
${stages}`
  const result = await validateFactoryFiles({
    id: "team",
    builtIn: false,
    relDir: ".qualitylayer/factories/team",
    rawFiles: { "factory.yaml": { content: yaml, sha256: sha256Text(yaml) } },
  })
  expect(result.diagnostics).toEqual([])
  expect(result.valid).toBe(true)
  return result.spec
}

test.each([
  ["a changed default", "{ default: false }"],
  ["the whole parameter", "{ type: boolean, default: false, scope: task }"],
])("a repository factory with %s loads without it", async (_name, parameter) => {
  expect((await overlay(parameter)).parameters[KEY]).toBeUndefined()
})

test("its own per-slice checks lose the retired condition and stay", async () => {
  const spec = await overlay(
    "{ default: false }",
    `  stages:
    implement:
      x-qualitylayer:
        whileBuilding:
          onSlice: [ql/check/qlty]
          when: { param: ${KEY}, is: true }
`,
  )
  expect(spec.parameters[KEY]).toBeUndefined()
  expect(spec.blueprint.stages.implement?.whileBuilding).toEqual({ onSlice: ["ql/check/qlty"] })
})

test("a condition of the factory's own keeps the parameter it reads", async () => {
  const spec = await overlay(
    "{ default: false }",
    `  stages:
    plan:
      gates:
        plan:
          x-qualitylayer:
            skipWhen: { param: ${KEY}, is: true }
`,
  )
  expect(spec.parameters[KEY]).toMatchObject({ type: "boolean", default: false })
})
