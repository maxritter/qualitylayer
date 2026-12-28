// What the factory panel says and writes, without the page: the rows of every shipped factory, who
// works, the edits of factory.yaml, typed values, and what Git still needs.
import { describe, expect, test } from "bun:test"
import { parse } from "yaml"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { type Config, DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type {
  FactoryGitVisibility,
  FactoryParameterDef,
  FactorySpec,
  LocalRoleBinding,
} from "../../src/factory-contracts.ts"
import catalog from "../../src/ui/demo/factory-builtins.json" with { type: "json" }
import repos from "../../src/ui/demo/factory-repos.json" with { type: "json" }
import { updateParameterDefaultInYaml } from "../../src/ui/factory/factory-yaml-edit.ts"
import { editedSpec } from "../../src/ui/factory/factory-yaml-read.ts"
import {
  countEdits,
  editsOf,
  NO_EDITS,
  sameLines,
  withEdits,
} from "../../src/ui/factory/panel/own-edits.ts"
import { agentLines, agentWords } from "../../src/ui/factory/panel/panel-agents.ts"
import { gitLine, inGit } from "../../src/ui/factory/panel/panel-git.ts"
import { changedRows, stageLists, stageRows } from "../../src/ui/factory/panel/panel-rows.ts"
import { fieldProblem } from "../../src/ui/factory/panel/typed-value.ts"
import { keepValid, mistake, validSpec } from "../../src/ui/factory/studio/last-valid.ts"

const builtins = Object.values(catalog.factories).map(({ spec }) => spec as unknown as FactorySpec)
const named = (id: string) => builtins.find((spec) => spec.id === id) as FactorySpec
const delivery = repos.factories["acme-delivery"] as unknown as {
  spec: FactorySpec
  files: Record<string, { content: string }>
}
const yaml = delivery.files["factory.yaml"]?.content ?? ""
const edited = (text: string) => editedSpec(delivery.spec, text)

describe("the rows of a stage", () => {
  test("Feature delivery's parallel reviews name the adversarial one apart from the code review", () => {
    const spec = named("ql/delivery")
    const reviews = stageLists(spec, spec.blueprint.stages.reviews as never, false)
    expect(
      reviews.find(({ title }) => title === "Reviews")?.blocks.map(({ name }) => name),
    ).toEqual(["Code review", "Security review", "Adversarial review"])
  })

  test("no stage of a shipped factory lists two checks or reviews under one name", () => {
    for (const spec of builtins)
      for (const stage of Object.values(spec.blueprint.stages))
        for (const { title, blocks } of stageLists(spec, stage, false)) {
          if (title !== "Checks" && title !== "Reviews") continue
          const names = blocks.map(({ name }) => name)
          expect([spec.id, stage.id, title, names]).toEqual([
            spec.id,
            stage.id,
            title,
            [...new Set(names)],
          ])
        }
  })

  test("a check a setting above switches is not listed again", () => {
    const spec = named("ql/standard")
    const lists = stageLists(spec, spec.blueprint.stages.verify as never, false)
    const names = lists.flatMap(({ blocks }) => blocks.map(({ id }) => id))
    expect(names.length).toBeGreaterThan(0)
    expect(stageRows(spec, "verify").checks.map(({ id }) => id)).toContain("securityScans")
    expect(names).not.toContain("secrets")
  })

  test("what differs is counted by row, in one stage or in all of them", () => {
    const spec = named("ql/standard")
    const changed = new Set(["planApproval", "scanSecrets", "scanWorkflows", "sonar"])
    expect(changedRows(spec, "verify", changed)).toEqual([
      { id: "securityScans", ids: ["scanSecrets", "scanWorkflows"] },
      { id: "sonar", ids: ["sonar"] },
    ])
    expect(changedRows(spec, null, changed)).toHaveLength(3)
  })
})

describe("who works in a stage", () => {
  const binding = (over: Partial<LocalRoleBinding>) =>
    ({
      status: "ready",
      source: "settings",
      resolvedModel: "opus",
      resolvedEffort: "high",
      ...over,
    }) as unknown as LocalRoleBinding
  const spec = named("ql/standard")
  const lines = (
    bindings: LocalRoleBinding[],
    config: Config | null = DEFAULT_CONFIG,
    installed: NativeAgent[] = ["claude-code", "codex"],
    stage: string | null = "verify",
  ) =>
    agentLines(
      { config, installed, bindings },
      spec,
      stage ? (spec.blueprint.stages[stage] ?? null) : null,
    )

  test("a role reads the settings, so a choice shows before the factory is read again", () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.factoryRoles = { "ql/reviewer": { agent: "codex", effort: "medium" } }
    const [builder, reviewer] = lines([], config)
    expect(builder).toMatchObject({ name: "Builder", agent: "claude-code", changes: true })
    expect(reviewer).toMatchObject({ name: "Reviewer", agent: "codex", effort: "medium" })
    expect(agentWords(reviewer as never)).toContain("Codex")
    expect(agentWords(reviewer as never)).toEndWith("Medium")
  })

  test("a second opinion on another maker's agent stands apart and is not chosen here", () => {
    const on = structuredClone(spec) as FactorySpec
    const { secondOpinion } = on.parameters
    Object.assign(secondOpinion as object, { default: "always" })
    const found = agentLines(
      {
        config: DEFAULT_CONFIG,
        installed: ["claude-code", "codex"],
        bindings: [
          binding({ workerId: "reviewer", role: "ql/reviewer", resolvedAgent: "claude-code" }),
          binding({
            workerId: "second-opinion",
            role: "ql/reviewer",
            resolvedAgent: "codex",
            resolvedModel: "gpt-6.3-astra",
          }),
        ],
      },
      on,
      on.blueprint.stages.verify ?? null,
    )
    expect(found.map(({ name, agent, changes }) => [name, agent, changes])).toEqual([
      ["Builder", "claude-code", true],
      ["Reviewer", "claude-code", true],
      ["Second opinion", "codex", false],
    ])
    expect(found[2]?.notes).toEqual(["Another model maker than the Builder's"])
  })

  test("a missing agent says why, and a stand-in for whom", () => {
    const [missing] = lines([
      binding({
        workerId: "lead",
        role: "ql/builder",
        resolvedAgent: null,
        status: "missing-auth",
        remediation: { targetAgent: "codex" } as never,
      }),
    ])
    expect(missing?.problem).toBe("Codex is not signed in")
    const line = lines([
      binding({
        workerId: "reviewer",
        role: "ql/reviewer",
        resolvedAgent: "claude-code",
        standsInFor: "grok",
      }),
    ]).find(({ notes }) => notes.length > 0)
    expect(line?.notes).toEqual(["Standing in for Grok"])
  })

  test("a stage QualityLayer runs itself needs none", () => {
    const checks = delivery.spec.blueprint.stages.checks ?? null
    const computer = { config: DEFAULT_CONFIG, installed: ["codex"] as const, bindings: [] }
    expect(agentLines(computer, delivery.spec, checks)).toEqual([])
  })
})

describe("the edits of factory.yaml", () => {
  test("the text on disk is no edit, and every choice is read back from the text it wrote", () => {
    expect(countEdits(editsOf(delivery.spec, edited(yaml)))).toBe(0)
    const edits = {
      params: { runSecurity: false },
      memory: { plan: "off" as const },
      pages: { plan: null },
    }
    const text = withEdits(yaml, edits)
    expect(editsOf(delivery.spec, edited(text))).toEqual(edits)
    const stages = parse(text).blueprint.stages
    expect(stages.plan["x-qualitylayer"].page).toBeUndefined()
    // Only the changed lines are others.
    const before = new Set(yaml.split("\n"))
    expect(text.split("\n").filter((line) => !before.has(line)).length).toBeLessThanOrEqual(3)
  })

  test("the saved value again is no edit, whatever the order", () => {
    const one = { ...NO_EDITS, memory: { plan: "auto" as const } }
    expect(countEdits(editsOf(delivery.spec, edited(withEdits(yaml, one))))).toBe(0)
    expect(sameLines("a\nb\n", "b\na\n")).toBe(true)
    expect(sameLines("a\nb\n", "a\nc\n")).toBe(false)
  })

  test("a factory that builds on another one names the changed setting, and reads it back", () => {
    const thin = `name: thin
blueprint:
  extends: ql/standard
x-qualitylayer:
  # ours
  parameters:
    sonar:
      default: false
`
    const text = updateParameterDefaultInYaml(thin, "securityScans", "always")
    expect(parse(text)["x-qualitylayer"].parameters).toEqual({
      sonar: { default: false },
      securityScans: { default: "always" },
    })
    expect(text).toContain("# ours")
    expect(editedSpec(named("ql/standard"), text).parameters.securityScans?.default).toBe("always")
    const none = updateParameterDefaultInYaml(
      "name: thin\nblueprint:\n  extends: ql/standard\nx-qualitylayer:\n  kind: task\n",
      "sonar",
      false,
    )
    expect(parse(none)["x-qualitylayer"].parameters).toEqual({ sonar: { default: false } })
  })
})

describe("a typed value", () => {
  const number = { id: "n", type: "number", default: 10, min: 1, max: 60 } as FactoryParameterDef
  const text = {
    id: "t",
    type: "string",
    default: "a",
    maxLength: 5,
    pattern: "[a-z]+",
  } as FactoryParameterDef
  test.each([
    [number, "", "Enter a number."],
    [number, "ten", "Enter a number."],
    [number, "0", "At least 1."],
    [number, "61", "At most 60."],
    [number, "20", null],
    [text, "abcdef", "At most 5 characters."],
    [text, "A1", "Must match [a-z]+."],
    [text, "abc", null],
  ])("%p with %p", (def, value, problem) => {
    expect(fieldProblem(def as never, value)).toBe(problem)
  })
})

describe("Git", () => {
  const git = (overall: string, state?: string) =>
    ({
      overall,
      files: state ? [{ relPath: "factory.yaml", state }] : [],
    }) as unknown as FactoryGitVisibility
  test("saving and committing are two steps", () => {
    expect(gitLine(git("committed"))).toBeNull()
    expect(gitLine(git("pushed"))).toBeNull()
    expect(gitLine(git("not-a-repo"))).toBeNull()
    expect(gitLine(git("uncommitted", "tracked-dirty"))?.words).toBe("Saved. Not committed yet.")
    expect(gitLine(git("uncommitted", "untracked"))?.words).toContain("new to Git")
    expect(gitLine(git("ignored"))?.ignored).toBe(true)
  })
  test("a folder Git does not have yet is a folder", () => {
    expect(inGit(git("uncommitted", "tracked-dirty"))).toBe(true)
    expect(inGit(git("uncommitted", "untracked"))).toBe(false)
    expect(inGit(git("ignored"))).toBe(false)
  })
})

test("a definition with a mistake keeps the last one that could be read", () => {
  const good = { ...delivery.spec, valid: true } as FactorySpec
  const bad = {
    ...good,
    valid: false,
    diagnostics: [
      { severity: "warning", message: "old key" },
      { severity: "error", message: "A key stands twice at line 61, column 1:", line: 61 },
    ],
  } as unknown as FactorySpec
  expect(validSpec("rules one", bad)).toBe(bad)
  keepValid("rules one", good)
  expect(validSpec("rules one", bad)).toBe(good)
  expect(validSpec("rules two", bad)).toBe(bad)
  expect(mistake(good)).toBeNull()
  expect(mistake(bad)).toEqual({ words: "Line 61: A key stands twice", at: "line 61", line: 61 })
})
