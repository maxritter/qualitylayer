// Comprehensive WS1 validator, CST, overlay/eject, OFS §3 scorers/benchmarks, and Plan layout tests.

import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { parse as parseYaml, stringify as stringifyYaml } from "yaml"
import { catalog } from "#factory-components"
import { ICON_NAMES } from "../../src/core/factory/icon-names.ts"
import {
  BUILTIN_BLUEPRINT_NAMES,
  buildEjectedFactoryFiles,
  editYamlPreservingCst,
  parseYamlCst,
  type RawTreeFile,
  readBuiltinBlueprintFiles,
  readStandardOverlay,
  resolvePlanLayout,
  satisfiesBlueprintRequires,
  sha256Text,
  updateStandardOverlayParameters,
  validateFactoryDraftPayload,
  validateFactoryFiles,
  writeStandardOverlay,
  yamlSpanAt,
} from "../../src/core/factory/index.ts"
import { memCtx } from "../helpers/memCtx.ts"

const EXT = "x-qualitylayer"

function cloneTree(files: Record<string, RawTreeFile>): Record<string, RawTreeFile> {
  return structuredClone(files)
}

function mutateYamlFile(
  files: Record<string, RawTreeFile>,
  relPath: string,
  mutate: (obj: Record<string, unknown>) => void,
): Record<string, RawTreeFile> {
  const next = cloneTree(files)
  const file = next[relPath]
  if (!file) throw new Error(`Missing ${relPath}`)
  const obj = parseYaml(file.content) as Record<string, unknown>
  mutate(obj)
  const content = stringifyYaml(obj, { lineWidth: 120 })
  next[relPath] = { content, sha256: sha256Text(content) }
  return next
}

function mutateFrontmatterFile(
  files: Record<string, RawTreeFile>,
  relPath: string,
  mutate: (fm: Record<string, unknown>) => void,
): Record<string, RawTreeFile> {
  const next = cloneTree(files)
  const file = next[relPath]
  if (!file) throw new Error(`Missing ${relPath}`)
  const lf = file.content.replace(/\r\n?/g, "\n")
  const end = lf.indexOf("\n---\n", 3)
  const fm = end !== -1 ? (parseYaml(lf.slice(4, end + 1)) as Record<string, unknown>) : {}
  const body = end !== -1 ? lf.slice(end + 5) : lf
  mutate(fm)
  const content = `---\n${stringifyYaml(fm, { lineWidth: 120 })}---\n${body}`
  next[relPath] = { content, sha256: sha256Text(content) }
  return next
}

describe("built-in open blueprints validate cleanly", () => {
  test.each(BUILTIN_BLUEPRINT_NAMES)(
    "ql/blueprint/%s passes OFS + x-qualitylayer + cross-file lint",
    async (name) => {
      const tree = readBuiltinBlueprintFiles(name)
      const result = await validateFactoryFiles({
        id: name === "standard" ? "ql/standard" : name,
        builtIn: true,
        relDir: null,
        rawFiles: tree.files,
      })
      expect(result.diagnostics, JSON.stringify(result.diagnostics, null, 2)).toEqual([])
      expect(result.valid).toBe(true)
    },
  )
})

describe("one mistake, one problem with its line", () => {
  const delivery = (change: (yaml: string) => string) => {
    const { files } = readBuiltinBlueprintFiles("delivery")
    const yaml = change(String(files["factory.yaml"]?.content))
    const line = (needle: string) => yaml.split("\n").findIndex((row) => row.includes(needle)) + 1
    return {
      line,
      result: validateFactoryFiles({
        id: "team",
        builtIn: false,
        relDir: ".qualitylayer/factories/team",
        rawFiles: { ...files, "factory.yaml": { content: yaml, sha256: sha256Text(yaml) } },
      }),
    }
  }

  test("a stage without a prompt", async () => {
    const { line, result } = delivery((yaml) =>
      yaml.replace("      prompt: { file: stages/implement.md }\n", ""),
    )
    const { valid, diagnostics } = await result
    expect(valid).toBe(false)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      file: "factory.yaml",
      line: line("    implement:"),
      message: "/blueprint/stages/implement must have required property 'prompt'",
    })
    expect(diagnostics[0]?.hint).toContain("prompt: { file: stages/implement.md }")
  })

  test("an edge to nowhere, also in a factory without x-qualitylayer", async () => {
    const yaml = [
      "$schema: https://openfactory.sh/schemas/v1/factory.schema.json",
      "name: Plain",
      "blueprint:",
      "  worker: lead",
      "  start: { to: work }",
      "  stages:",
      "    work:",
      "      worker: lead",
      "      prompt: { text: Do it. }",
      "      to:",
      "        - { stage: nowhere }",
      "",
    ].join("\n")
    const { diagnostics } = await validateFactoryFiles({
      id: "plain",
      builtIn: false,
      relDir: ".qualitylayer/factories/plain",
      rawFiles: { "factory.yaml": { content: yaml, sha256: sha256Text(yaml) } },
    })
    const target = diagnostics.find(({ code }) => code === "ofs.edge-target")
    expect(target, JSON.stringify(diagnostics, null, 2)).toBeDefined()
    expect(target?.line).toBeGreaterThan(9)
    expect(target?.column).toBeGreaterThan(0)
    expect(target?.hint).toContain("Point `start.to` / `stage.to` at an existing stage key")
  })

  test("an unknown icon warns and does not block", async () => {
    const { line, result } = delivery((yaml) =>
      yaml.replace("icon: sparkles\n", "icon: sparkels\n"),
    )
    const { valid, diagnostics } = await result
    expect(valid).toBe(true)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      severity: "warning",
      code: "ql.icon",
      line: line("icon: sparkels"),
    })
    expect(diagnostics[0]?.message).toContain('Did you mean "icon: sparkles"?')
  })

  test("the App draws every icon a shipped file names", () => {
    const named = catalog.files
      .filter(({ path }) => path.endsWith(".yaml"))
      .flatMap(({ text }) => [...text.matchAll(/\bicon: "?([a-z0-9-]+)/g)].map(([, name]) => name))
    expect(named.length).toBeGreaterThan(50)
    expect(named.filter((name) => !ICON_NAMES.some((icon) => icon === name))).toEqual([])
  })
})

describe("thin overlays (blueprint.extends + requires) and 1-click Eject", () => {
  test("valid thin overlay extends ql/standard with blueprint.x-qualitylayer.requires", async () => {
    const yaml = `
schemaVersion: "0.2.0"
name: Team Standard Overlay
repositories: []
workerDefaults:
  model: ql/role
x-qualitylayer:
  profile: 1
  kind: task
  parameters:
    securityScans:
      type: enum
      choices: ["off", auto, always]
      default: always
      scope: task
blueprint:
  extends: ql/standard
  x-qualitylayer:
    requires: "^1"
`
    const res = await validateFactoryFiles({
      id: "team-overlay",
      builtIn: false,
      relDir: ".qualitylayer/factories/team-overlay",
      rawFiles: { "factory.yaml": { content: yaml, sha256: sha256Text(yaml) } },
    })
    expect(res.diagnostics).toEqual([])
    expect(res.valid).toBe(true)
    expect(res.spec.extendsRef).toBe("ql/standard")
    expect(res.spec.extendsRequires).toBe("^1")
    expect(res.spec.blueprint.stageOrder).toEqual(["plan", "implement", "verify"])
    expect(res.spec.parameters.securityScans?.default).toBe("always")
  })

  test("rejects ql/standard@^1 syntax in blueprint.extends and incompatible requires range", async () => {
    const badSyntax = `
schemaVersion: "0.2.0"
name: Bad Extends
repositories: []
x-qualitylayer: { profile: 1 }
blueprint:
  extends: ql/standard@^1
`
    const res1 = await validateFactoryFiles({
      id: "bad-extends",
      builtIn: false,
      relDir: ".qualitylayer/factories/bad-extends",
      rawFiles: { "factory.yaml": { content: badSyntax, sha256: sha256Text(badSyntax) } },
    })
    expect(res1.valid).toBe(false)
    expect(res1.diagnostics.some((d) => d.code === "ql.extends-syntax")).toBe(true)

    const badRange = `
schemaVersion: "0.2.0"
name: Bad Range
repositories: []
x-qualitylayer: { profile: 1 }
blueprint:
  extends: ql/standard
  x-qualitylayer:
    requires: "^2"
`
    const res2 = await validateFactoryFiles({
      id: "bad-range",
      builtIn: false,
      relDir: ".qualitylayer/factories/bad-range",
      rawFiles: { "factory.yaml": { content: badRange, sha256: sha256Text(badRange) } },
    })
    expect(res2.valid).toBe(false)
    expect(res2.diagnostics.some((d) => d.code === "ql.extends-requires")).toBe(true)
    expect(satisfiesBlueprintRequires("^1", "1.0.0")).toBe(true)
    expect(satisfiesBlueprintRequires("^2", "1.0.0")).toBe(false)
  })

  test("1-click Eject produces standalone portable files with zero extends or commercial notices", async () => {
    const overlayYaml = `
schemaVersion: "0.2.0"
name: Ejectable
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer: { profile: 1, kind: task }
blueprint:
  extends: ql/standard
  x-qualitylayer: { requires: "^1" }
`
    const ejected = buildEjectedFactoryFiles({
      sourceFiles: { "factory.yaml": { content: overlayYaml, sha256: sha256Text(overlayYaml) } },
      targetName: "my-ejected",
      displayName: "My Ejected Factory",
      repoOwner: "acme",
      repoName: "web",
    })
    expect(ejected.length).toBeGreaterThanOrEqual(8)
    const rawFiles: Record<string, RawTreeFile> = {}
    for (const f of ejected) {
      expect(f.content).not.toContain("QualityLayer is commercial software")
      rawFiles[f.relPath] = { content: f.content, sha256: sha256Text(f.content) }
    }
    expect(rawFiles["factory.yaml"]?.content).not.toContain("extends:")
    const validated = await validateFactoryFiles({
      id: "my-ejected",
      builtIn: false,
      relDir: ".qualitylayer/factories/my-ejected",
      rawFiles,
    })
    expect(validated.diagnostics).toEqual([])
    expect(validated.valid).toBe(true)
    expect(validated.spec.repositories).toEqual([{ owner: "acme", name: "web" }])
  })
})

describe("all 40+ security, schema, and cross-file refusal cases from validate.mjs", () => {
  const delivery = readBuiltinBlueprintFiles("delivery").files
  const standard = readBuiltinBlueprintFiles("standard").files
  const watcher = readBuiltinBlueprintFiles("watcher").files
  // An automation that acts: the built-in ones only read, so their stage gets a publish gate here.
  const withGate = (action: string) =>
    mutateYamlFile(watcher, "factory.yaml", (doc) => {
      const { stages } = doc.blueprint as { stages: Record<string, Record<string, unknown>> }
      if (!stages.triage) throw Error("missing triage")
      stages.triage.gates = {
        act: {
          prompt: "Show it.",
          outputs: "Do it, or leave it.",
          [EXT]: { kind: "publish", action },
        },
      }
    })

  const cases: Array<[string, string, () => Record<string, RawTreeFile>]> = [
    [
      "worker asks for Bypass permissions",
      "ql.schema:worker",
      () =>
        mutateFrontmatterFile(delivery, "workers/lead/worker.md", (fm) => {
          ;(fm[EXT] as Record<string, unknown>).permission = { max: "bypass" }
        }),
    ],
    [
      "worker pin carries launch args",
      "ql.schema:worker",
      () =>
        mutateFrontmatterFile(delivery, "workers/reviewer/worker.md", (fm) => {
          ;(fm[EXT] as Record<string, unknown>).pin = {
            agent: "codex",
            args: ["--dangerously-bypass-approvals-and-sandbox"],
          }
        }),
    ],
    [
      "factory raises permission ceiling to Bypass",
      "ql.schema:factoryRoot",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          ;((doc[EXT] as Record<string, unknown>).permissions as Record<string, unknown>).max =
            "bypass"
        }),
    ],
    [
      "check command passes agent Bypass flag",
      "ql.schema:factoryRoot",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const suites = (
            (doc[EXT] as Record<string, unknown>).checks as {
              suites: Record<string, { steps: unknown[] }>
            }
          ).suites
          suites["pre-pr"]?.steps.push({
            id: "bad",
            run: "claude -p review --dangerously-skip-permissions",
          })
        }),
    ],
    [
      "check command pushes to git",
      "ql.schema:factoryRoot",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const suites = (
            (doc[EXT] as Record<string, unknown>).checks as {
              suites: Record<string, { steps: unknown[] }>
            }
          ).suites
          suites["pre-pr"]?.steps.push({ id: "bad-push", run: "git push origin HEAD" })
        }),
    ],
    [
      "check command commits to git",
      "ql.schema:factoryRoot",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const suites = (
            (doc[EXT] as Record<string, unknown>).checks as {
              suites: Record<string, { steps: unknown[] }>
            }
          ).suites
          suites["pre-pr"]?.steps.push({ id: "bad-commit", run: "git commit -am wip" })
        }),
    ],
    [
      "autoCommit switch rejected",
      "ql.schema:factoryRoot",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          ;(doc[EXT] as Record<string, unknown>).autoCommit = true
        }),
    ],
    [
      "PR without confirmation rejected",
      "ql.schema:factoryRoot",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          ;(
            ((doc[EXT] as Record<string, unknown>).pr as Record<string, unknown>).create as Record<
              string,
              unknown
            >
          ).confirm = "none"
        }),
    ],
    [
      "automatic merge rejected",
      "ql.schema:factoryRoot",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          ;((doc[EXT] as Record<string, unknown>).pr as Record<string, unknown>).merge = "auto"
        }),
    ],
    [
      "tracked automation enabling itself locally rejected",
      "ql.schema:automation",
      () =>
        mutateFrontmatterFile(watcher, "automations/watch/automation.md", (fm) => {
          ;(fm[EXT] as Record<string, unknown>).enabledLocally = true
        }),
    ],
    [
      "dirty worktree cleanup rejected",
      "ql.schema:automation",
      () =>
        mutateFrontmatterFile(watcher, "automations/watch/automation.md", (fm) => {
          ;(fm[EXT] as Record<string, unknown>).cleanup = {
            worktrees: {
              when: "merged",
              requireClean: false,
              requireOwned: true,
              requireInactive: true,
            },
          }
        }),
    ],
    [
      "automation missing gate action in grants rejected",
      "ql.automation-grants",
      () =>
        mutateFrontmatterFile(withGate("pr.update"), "automations/watch/automation.md", (fm) => {
          ;(fm[EXT] as Record<string, unknown>).grants = ["pr.reply"]
        }),
    ],
    [
      "merge gate when pr.merge is never rejected",
      "ql.merge",
      () =>
        mutateYamlFile(withGate("pr.merge-own"), "factory.yaml", (doc) => {
          ;(doc[EXT] as Record<string, unknown>).pr = { forge: "github", merge: "never" }
        }),
    ],
    [
      "skippable final approval rejected",
      "ql.schema:gate",
      () =>
        mutateYamlFile(standard, "factory.yaml", (doc) => {
          const v = (
            (doc.blueprint as Record<string, unknown>).stages as Record<
              string,
              Record<string, unknown>
            >
          ).verify
          const finalGate = (v?.gates as Record<string, Record<string, unknown>> | undefined)?.final
          if (finalGate) {
            ;(finalGate[EXT] as Record<string, unknown>).skipWhen = {
              param: "approvalCadence",
              is: "autonomous",
            }
          }
        }),
    ],
    [
      "task factory with no final gate rejected",
      "ql.final-gate",
      () =>
        mutateYamlFile(standard, "factory.yaml", (doc) => {
          const v = (
            (doc.blueprint as Record<string, unknown>).stages as Record<
              string,
              Record<string, unknown>
            >
          ).verify
          if (v) {
            delete (v.gates as Record<string, unknown>).final
            v.to = "end"
          }
        }),
    ],
    [
      "skippable publish gate rejected",
      "ql.schema:gate",
      () =>
        mutateYamlFile(standard, "factory.yaml", (doc) => {
          const v = (
            (doc.blueprint as Record<string, unknown>).stages as Record<
              string,
              Record<string, unknown>
            >
          ).verify
          const publishGate = (v?.gates as Record<string, Record<string, unknown>> | undefined)
            ?.publish
          if (publishGate) {
            ;(publishGate[EXT] as Record<string, unknown>).skipWhen = {
              param: "approvalCadence",
              is: "autonomous",
            }
          }
        }),
    ],
    [
      "pr.create pointing at approve gate rejected",
      "ql.publish-gate",
      () =>
        mutateYamlFile(standard, "factory.yaml", (doc) => {
          ;(
            ((doc[EXT] as Record<string, unknown>).pr as Record<string, unknown>).create as Record<
              string,
              unknown
            >
          ).gate = "final"
        }),
    ],
    [
      "omitting decided-with-you rejected",
      "ql.schema:stagePromptFrontmatter",
      () =>
        mutateFrontmatterFile(delivery, "stages/plan.md", (fm) => {
          fm[EXT] = { sections: [{ omit: "decided-with-you" }] }
        }),
    ],
    [
      "moving your-turn rejected",
      "ql.schema:stagePromptFrontmatter",
      () =>
        mutateFrontmatterFile(delivery, "stages/plan.md", (fm) => {
          fm[EXT] = { sections: [{ move: "your-turn", after: "scope" }] }
        }),
    ],
    [
      "omitting done-means while verify exists rejected",
      "ql.sections",
      () =>
        mutateFrontmatterFile(delivery, "stages/plan.md", (fm) => {
          fm[EXT] = { sections: [{ omit: "done-means" }] }
        }),
    ],
    [
      "re-adding a section omitted earlier rejected (the Plan page hides it)",
      "ql.sections",
      () =>
        mutateFrontmatterFile(delivery, "stages/plan.md", (fm) => {
          const add = { add: "data-rules", title: "Data rules", as: "text", after: "approach" }
          fm[EXT] = { sections: [add, { omit: "data-rules" }, add] }
        }),
    ],
    [
      "a component named like an omitted canonical section rejected",
      "ql.sections",
      () =>
        mutateFrontmatterFile(delivery, "stages/plan.md", (fm) => {
          fm[EXT] = {
            sections: [{ omit: "later" }, { component: "local/later", after: "approach" }],
          }
        }),
    ],
    [
      "parameter default outside choices rejected",
      "ql.param-default",
      () =>
        mutateYamlFile(standard, "factory.yaml", (doc) => {
          const second = (
            (doc[EXT] as Record<string, unknown>).parameters as Record<
              string,
              Record<string, unknown>
            >
          ).secondOpinion
          if (second) second.default = "sometimes"
        }),
    ],
    [
      "undeclared param ref rejected",
      "ql.param-ref",
      () =>
        mutateYamlFile(standard, "factory.yaml", (doc) => {
          const indep = (
            (doc[EXT] as Record<string, unknown>).reviews as Record<string, Record<string, unknown>>
          ).independent
          if (indep) indep.mode = { param: "nonExistent" }
        }),
    ],
    [
      "unknown surface stage-run rejected",
      "ql.schema:stage",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const s = (
            (doc.blueprint as Record<string, unknown>).stages as Record<
              string,
              Record<string, unknown>
            >
          ).simplify
          if (s) (s[EXT] as Record<string, unknown>).surface = "stage-run"
        }),
    ],
    [
      "checks stage without suite rejected",
      "ql.schema:stage",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const s = (
            (doc.blueprint as Record<string, unknown>).stages as Record<
              string,
              Record<string, unknown>
            >
          ).checks
          if (s) delete (s[EXT] as Record<string, unknown>).suite
        }),
    ],
    [
      "second writer worker rejected",
      "ql.single-writer",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const s = (
            (doc.blueprint as Record<string, unknown>).stages as Record<
              string,
              Record<string, unknown>
            >
          ).simplify
          if (s) s.worker = "planner"
        }),
    ],
    [
      "foreman reviewing own change rejected",
      "ql.review-worker",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const code = (
            (doc[EXT] as Record<string, unknown>).reviews as Record<string, Record<string, unknown>>
          ).code
          if (code) code.worker = "lead"
        }),
    ],
    [
      "bad stage key rejected",
      "ql.stage-key",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const stages = (doc.blueprint as Record<string, unknown>).stages as Record<
            string,
            unknown
          >
          stages.Pre_PR = stages.checks
          delete stages.checks
        }),
    ],
    [
      "edge target to missing stage rejected",
      "ofs.edge-target",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const s = (
            (doc.blueprint as Record<string, unknown>).stages as Record<
              string,
              Record<string, unknown>
            >
          ).simplify
          if (s) s.to = "no-such-stage"
        }),
    ],
    [
      "x-qualitylayer at unknown path rejected",
      "ql.location",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          doc.repositories = [{ owner: "a", name: "b", [EXT]: { baseBranch: "main" } }]
        }),
    ],
    [
      "workerRole: worker rejected by OFS worker schema",
      "ofs.schema:worker",
      () =>
        mutateFrontmatterFile(delivery, "workers/planner/worker.md", (fm) => {
          fm.workerRole = "worker"
        }),
    ],
    [
      "two foremen rejected",
      "ofs.foreman",
      () =>
        mutateFrontmatterFile(delivery, "workers/planner/worker.md", (fm) => {
          fm.workerRole = "foreman"
        }),
    ],
    [
      "mismatched localTools vs {tool:<name>} rejected",
      "ql.local-tools",
      () =>
        mutateYamlFile(delivery, "factory.yaml", (doc) => {
          const suites = (
            (doc[EXT] as Record<string, unknown>).checks as {
              suites: Record<string, { steps: unknown[] }>
            }
          ).suites
          suites["pre-pr"]?.steps.push({
            id: "missing-tool",
            run: "{tool:my-script} {base}",
          })
        }),
    ],
  ]

  test.each(cases)("refuses: %s (%s)", async (_label, expectedRule, buildFiles) => {
    const res = await validateFactoryFiles({
      id: "test-factory",
      builtIn: false,
      relDir: ".qualitylayer/factories/test-factory",
      rawFiles: buildFiles(),
    })
    expect(res.valid).toBe(false)
    expect(res.diagnostics.map((d) => d.code)).toContain(expectedRule)
  })

  test("refuses YAML duplicate keys, bare off (YAML 1.1), and reserved factory names", async () => {
    const dupDiags = [] as import("../../src/factory-contracts.ts").FactoryDiagnostic[]
    parseYamlCst('schemaVersion: "0.2.0"\nname: a\nname: b\n', "factory.yaml", dupDiags)
    expect(dupDiags.some((d) => d.code === "ofs.yaml")).toBe(true)

    const y11Diags = [] as import("../../src/factory-contracts.ts").FactoryDiagnostic[]
    parseYamlCst("memory: off\n", "factory.yaml", y11Diags)
    expect(y11Diags.some((d) => d.code === "ql.yaml11")).toBe(true)

    // The diagnostic points at the offending key's line, shifted by any frontmatter offset.
    const lineDiags = [] as import("../../src/factory-contracts.ts").FactoryDiagnostic[]
    parseYamlCst(
      'schemaVersion: "0.2.0"\nname: a\nsettings:\n  memory: off\n',
      "factory.yaml",
      lineDiags,
    )
    expect(lineDiags.find((d) => d.code === "ql.yaml11")?.line).toBe(4)
    const keyDiags = [] as import("../../src/factory-contracts.ts").FactoryDiagnostic[]
    parseYamlCst("name: a\nflags:\n  yes: 1\n", "stage.md", keyDiags, 1)
    expect(keyDiags.find((d) => d.code === "ql.yaml11")?.line).toBe(4)

    const reservedRes = await validateFactoryFiles({
      id: "standard",
      builtIn: false,
      relDir: ".qualitylayer/factories/standard",
      rawFiles: standard,
    })
    expect(reservedRes.valid).toBe(false)
    expect(reservedRes.diagnostics.some((d) => d.code === "ql.reserved-name")).toBe(true)
  })
})

describe("OFS §3 scorers/ and benchmarks/ validation & CST comment preservation", () => {
  test("validates scorers/<slug>/scorer.md and benchmarks/<suite>/{suite,tasks/*}.yaml", async () => {
    const files = cloneTree(readBuiltinBlueprintFiles("standard").files)
    const scorerMd = [
      "---",
      "name: accuracy",
      "description: Checks answer accuracy",
      "stages: [verify]",
      "labels:",
      "  - { value: pass, score: 1 }",
      "  - { value: fail, score: 0 }",
      "passingScore: 1",
      "samplingRate: 50",
      "---",
      "Score pass if every Done means item is verified, otherwise fail.",
      "",
    ].join("\n")
    const suiteYaml = [
      "name: Core Smoke",
      "description: Smoke benchmark suite",
      "stage: verify",
      "tasks: [login-timeout]",
      "",
    ].join("\n")
    const sha40 = "a".repeat(40)
    const taskYaml = [
      "title: Fix login timeout",
      "prompt: Fix the login timeout bug",
      "successCriteria: Login succeeds within 2 seconds without retries.",
      "startingRepoRefs:",
      `  - "github:acme/app@${sha40}"`,
      "",
    ].join("\n")
    files["scorers/accuracy/scorer.md"] = { content: scorerMd, sha256: sha256Text(scorerMd) }
    files["benchmarks/smoke/suite.yaml"] = { content: suiteYaml, sha256: sha256Text(suiteYaml) }
    files["benchmarks/smoke/tasks/login-timeout.yaml"] = {
      content: taskYaml,
      sha256: sha256Text(taskYaml),
    }

    const res = await validateFactoryFiles({
      id: "bench-factory",
      builtIn: false,
      relDir: ".qualitylayer/factories/bench-factory",
      rawFiles: files,
    })
    expect(res.diagnostics).toEqual([])
    expect(res.valid).toBe(true)
  })

  test("CST parser preserves comments, key order, and exact line spans on edits", () => {
    const source = `# Top comment must survive\nschemaVersion: "0.2.0"\n# Keep this name comment\nname: Custom\nx-qualitylayer:\n  profile: 1\n`
    const parsed = parseYamlCst(source, "factory.yaml", [])
    const span = yamlSpanAt(parsed, ["x-qualitylayer", "profile"], "factory.yaml")
    expect(span?.startLine).toBe(6)

    const edited = editYamlPreservingCst(source, (doc) => {
      doc.set("name", "Custom Updated")
    })
    expect(edited).toContain("# Top comment must survive")
    expect(edited).toContain("# Keep this name comment")
    expect(edited).toContain("name: Custom Updated")
  })
})

describe("browser-safe Plan section layout resolver", () => {
  test("applies add, component, move, omit in order and enforces protected slots", () => {
    const layout = resolvePlanLayout({
      taskType: "feature",
      verifyProvesAcceptance: true,
      edits: [
        {
          op: "add",
          id: "data-rules",
          title: "Data rules",
          as: "key-rows",
          anchor: { side: "after", target: "diagrams" },
        },
        {
          op: "component",
          component: "local/snowflake-lineage",
          title: "Snowflake lineage",
          anchor: { side: "after", target: "data-rules" },
        },
        {
          op: "move",
          target: "scope",
          anchor: { side: "before", target: "done-means" },
        },
        { op: "omit", target: "first-release" },
      ],
    })
    expect(layout.diagnostics).toEqual([])
    const ids = layout.orderedSlots.filter((s) => !s.omittedFromPrompt).map((s) => s.id)
    expect(ids.indexOf("data-rules")).toBe(ids.indexOf("diagrams") + 1)
    expect(ids.indexOf("snowflake-lineage")).toBe(ids.indexOf("data-rules") + 1)
    expect(ids.indexOf("scope")).toBeLessThan(ids.indexOf("done-means"))
    expect(ids).not.toContain("first-release")

    // Protected slots & done-means protection when verifyProvesAcceptance is true
    const bad = resolvePlanLayout({
      taskType: "bugfix",
      verifyProvesAcceptance: true,
      edits: [
        { op: "move", target: "your-turn", anchor: { side: "after", target: "scope" } },
        { op: "omit", target: "decided-with-you" },
        { op: "omit", target: "done-means" },
      ],
    })
    expect(bad.diagnostics).toHaveLength(3)
  })

  test("an edit that does not say where it goes is refused, and adds no section", () => {
    const edit = { op: "add", id: "notes", title: "Notes", as: "text", anchor: { side: "after" } }
    const layout = resolvePlanLayout({
      taskType: "feature",
      verifyProvesAcceptance: true,
      edits: [edit as never],
    })
    expect(layout.diagnostics).toHaveLength(1)
    expect(JSON.stringify(layout)).not.toContain('"notes"')
  })

  test("an omitted section cannot come back, since the Plan page hides every omitted id", () => {
    const add = {
      op: "add",
      id: "data-rules",
      title: "Data rules",
      as: "text",
      anchor: { side: "after", target: "approach" },
    } as const
    const layout = resolvePlanLayout({
      taskType: "feature",
      verifyProvesAcceptance: true,
      edits: [add, { op: "omit", target: "data-rules" }, add],
    })
    expect(layout.diagnostics.map((d) => d.message)).toEqual([
      'section "data-rules" already exists',
    ])
  })

  test("browser-safe modules import zero Node, yaml, or ajv dependencies", async () => {
    const root = join(import.meta.dir, "../../src/core/factory")
    for (const file of ["plan-sections.ts", "component-render.ts"]) {
      const text = await readFile(join(root, file), "utf8")
      expect(text).not.toMatch(/from\s+["']node:/)
      expect(text).not.toMatch(/from\s+["']yaml["']/)
      expect(text).not.toMatch(/from\s+["']ajv/)
    }
    expect(memCtx().repoRoot).toBe("/repo")
  })

  test("validateFactoryDraftPayload overlays single-file edits onto existing checkout factory tree", async () => {
    const m = memCtx()
    const delivery = readBuiltinBlueprintFiles("delivery")
    const dir = "/repo/.qualitylayer/factories/acme-delivery"
    for (const [relPath, file] of Object.entries(delivery.files)) {
      await m.ctx.fs.atomicWrite(`${dir}/${relPath}`, file.content)
    }
    const editedYaml =
      delivery.files["factory.yaml"]?.content.replace(
        "name: Feature delivery",
        "name: Acme Delivery",
      ) ?? ""
    const draftRes = await validateFactoryDraftPayload(m.ctx, "/repo", {
      ref: { projectId: "p1", checkoutId: "c1", factoryId: "acme-delivery" },
      baseTreeDigest: delivery.treeDigest,
      files: [{ relPath: "factory.yaml", expectedDigest: null, content: editedYaml }],
    })
    expect(draftRes.diagnostics, JSON.stringify(draftRes.diagnostics)).toEqual([])
    expect(draftRes.valid).toBe(true)
    expect(draftRes.spec?.name).toBe("Acme Delivery")
  })

  test("updateStandardOverlayParameters preserves overlay:1, factory:ql/standard, migrated, reviews & bindings with revision guard", async () => {
    const m = memCtx()
    const initial = await writeStandardOverlay(m.ctx, {
      overlay: 1,
      factory: "ql/standard",
      migrated: {
        from: "config.json",
        defaultsVersion: 16,
        sha256: "a".repeat(64),
        at: "2026-12-20T00:00:00Z",
      },
      parameters: { securityScans: "always" },
      reviews: { "second-opinion": { points: { plan: "risky", change: "always" } } },
      bindings: { "claude-code": { subagents: { model: "haiku" } } },
    })

    const conflict = await updateStandardOverlayParameters(
      m.ctx,
      { securityScans: "auto" },
      "stale-rev",
    )
    expect(conflict.ok).toBe(false)
    if (!conflict.ok) expect(conflict.currentRevision).toBe(initial.revision)

    const updated = await updateStandardOverlayParameters(
      m.ctx,
      { securityScans: "auto" },
      initial.revision,
    )
    expect(updated.ok).toBe(true)

    const reloaded = await readStandardOverlay(m.ctx)
    expect(reloaded.diagnostics).toEqual([])
    expect(reloaded.overlay?.overlay).toBe(1)
    expect(reloaded.overlay?.factory).toBe("ql/standard")
    expect(reloaded.overlay?.migrated?.defaultsVersion).toBe(16)
    expect(reloaded.overlay?.parameters).toEqual({ securityScans: "auto" })
    expect(reloaded.overlay?.reviews?.["second-opinion"]?.points?.change).toBe("always")
    expect(reloaded.overlay?.bindings?.["claude-code"]?.subagents?.model).toBe("haiku")
  })
})

describe("Section B parity keys: placement, switches and PR policy are cross-checked", () => {
  const standard = readBuiltinBlueprintFiles("standard").files
  // Re-serialize as YAML 1.1 so quoted `"off"` survives (a 1.2 dump would trip ql.yaml11).
  const mutate11 = (mutate: (doc: Record<string, unknown>) => void) => {
    const doc = parseYaml(standard["factory.yaml"]?.content ?? "") as Record<string, unknown>
    mutate(doc)
    const content = stringifyYaml(doc, { version: "1.1", lineWidth: 120 })
    return { ...standard, "factory.yaml": { content, sha256: sha256Text(content) } }
  }
  const run = async (files: Record<string, RawTreeFile>) =>
    validateFactoryFiles({ id: "ql/standard", builtIn: true, relDir: null, rawFiles: files })
  const params = (doc: Record<string, unknown>) =>
    (doc[EXT] as Record<string, unknown>).parameters as Record<string, Record<string, unknown>>
  const stages = (doc: Record<string, unknown>) =>
    (doc.blueprint as Record<string, unknown>).stages as Record<string, Record<string, unknown>>

  test.each([
    [
      "parameter stage names no stage",
      "ql.param-meta",
      (doc: Record<string, unknown>) => {
        ;(params(doc).planApproval as Record<string, unknown>).stage = "review"
      },
    ],
    [
      "parameter group names an undeclared parameter",
      "ql.param-meta",
      (doc: Record<string, unknown>) => {
        ;(params(doc).scanSecrets as Record<string, unknown>).group = "scans"
      },
    ],
    [
      "supersededBy names itself",
      "ql.param-meta",
      (doc: Record<string, unknown>) => {
        ;(params(doc).planHandover as Record<string, unknown>).supersededBy = ["planHandover"]
      },
    ],
    [
      "check switch takes an enum parameter",
      "ql.param-ref",
      (doc: Record<string, unknown>) => {
        const suite = (
          ((doc[EXT] as Record<string, unknown>).checks as Record<string, unknown>)
            .suites as Record<string, Record<string, unknown>>
        ).verify as Record<string, unknown>
        ;(suite.steps as Record<string, unknown>[])[1] = {
          use: "betterleaks",
          enabled: { param: "securityScans" },
        }
      },
    ],
    [
      "pr.mode takes a parameter with other values",
      "ql.param-ref",
      (doc: Record<string, unknown>) => {
        ;((doc[EXT] as Record<string, unknown>).pr as Record<string, unknown>).mode = {
          param: "sessionMode",
        }
      },
    ],
    [
      "pr.draft and pr.mode together",
      "ql.schema:factoryRoot",
      (doc: Record<string, unknown>) => {
        ;((doc[EXT] as Record<string, unknown>).pr as Record<string, unknown>).draft = true
      },
    ],
    [
      "whileBuilding.when tests an undeclared parameter",
      "ql.param-ref",
      (doc: Record<string, unknown>) => {
        const ext = stages(doc).implement?.[EXT] as Record<string, unknown>
        ext.whileBuilding = { onSlice: ["ql/check/qlty"], when: { param: "qlty", is: true } }
      },
    ],
    [
      "review uses takes a non-role parameter",
      "ql.param-ref",
      (doc: Record<string, unknown>) => {
        const reviews = (doc[EXT] as Record<string, unknown>).reviews as Record<
          string,
          Record<string, unknown>
        >
        ;(reviews.independent as Record<string, unknown>).uses = { param: "securityScans" }
      },
    ],
    [
      "session start takes a parameter with other values",
      "ql.param-ref",
      (doc: Record<string, unknown>) => {
        const ext = stages(doc).implement?.[EXT] as Record<string, Record<string, unknown>>
        ;(ext.session as Record<string, unknown>).start = { param: "pullRequest" }
      },
    ],
    [
      "an enum choice is null",
      "ql.schema:factoryRoot",
      (doc: Record<string, unknown>) => {
        ;(params(doc).planApproval as Record<string, unknown>).choices = ["ask", null]
      },
    ],
  ] as const)("%s → %s", async (_label, code, mutate) => {
    const res = await run(mutateYamlFile(standard, "factory.yaml", mutate))
    expect(res.valid).toBe(false)
    expect(res.diagnostics.map((d) => d.code)).toContain(code)
  })

  test("a review may bind a role directly or from a role parameter", async () => {
    const res = await run(
      mutate11((doc) => {
        params(doc).auditorRole = {
          type: "enum",
          choices: ["ql/reviewer", "ql/planner"],
          default: "ql/reviewer",
          stage: "verify",
        }
        const reviews = (doc[EXT] as Record<string, unknown>).reviews as Record<
          string,
          Record<string, unknown>
        >
        ;(reviews.independent as Record<string, unknown>).uses = "ql/reviewer"
        ;(reviews["second-opinion"] as Record<string, unknown>).uses = { param: "auditorRole" }
      }),
    )
    expect(res.diagnostics, JSON.stringify(res.diagnostics)).toEqual([])
  })

  test("opt-in PR writing rules validate on a custom factory and reject unknown rules", async () => {
    const withRules = (writing: unknown) =>
      run(
        mutate11((doc) => {
          ;((doc[EXT] as Record<string, unknown>).pr as Record<string, unknown>).writing = writing
        }),
      )
    expect((await withRules({ maxWords: 250, firstPerson: true, noEmDash: true })).valid).toBe(true)
    expect((await withRules({ maxWords: 10 })).valid).toBe(false)
    expect((await withRules({ tone: "casual" })).valid).toBe(false)
  })
})

test("the catalog and DTO agree on conditions, parallel checks, limits and run log policy", async () => {
  const when = {
    all: [
      { changed: ["**/*.tsx"] },
      { any: [{ notChanged: ["docs/**"] }, { param: "scanSecrets", is: true }] },
    ],
  }
  const guardrails = { maxAttempts: 2, maxMinutes: 5, onExceed: "pause-human" }
  const files = mutateYamlFile(
    readBuiltinBlueprintFiles("standard").files,
    "factory.yaml",
    (doc) => {
      const { blueprint, "x-qualitylayer": ext } = doc as {
        blueprint: { stages: Record<string, Record<string, object>> }
        "x-qualitylayer": {
          checks: { suites: { verify: { steps: object[] } } }
          reviews: { independent: object }
        }
      }
      Object.assign(blueprint.stages.implement?.[EXT] ?? {}, { when, guardrails })
      Object.assign(ext.checks.suites.verify, { parallel: true, concurrency: { max: 2 } })
      Object.assign(ext.checks.suites.verify.steps[0] ?? {}, { when })
      Object.assign(ext.reviews.independent, { when })
    },
  )
  const content = stringifyYaml(parseYaml(files["factory.yaml"]?.content ?? ""), {
    version: "1.1",
    lineWidth: 120,
  })
  files["factory.yaml"] = { content, sha256: sha256Text(content) }
  const result = await validateFactoryFiles({
    id: "ql/standard",
    builtIn: true,
    relDir: null,
    rawFiles: files,
  })
  expect(result.diagnostics).toEqual([])
  expect(result.spec.dispatchMode).toBe("task")
  expect(result.spec.blueprint.stages.implement).toMatchObject({ when, guardrails })
  expect(result.spec.suites.verify).toMatchObject({ parallel: true, concurrency: { max: 2 } })
  expect(result.spec.suites.verify?.steps[0]?.when).toEqual(when)
  expect(result.spec.reviews.independent?.when).toEqual(when)
  const watcher = readBuiltinBlueprintFiles("watcher").files
  const file = Object.keys(watcher).find((name) => name.endsWith("/automation.md"))
  if (!file) throw Error("missing watcher automation")
  const policy = {
    dispatchMode: "run-log",
    repositories: ["backend", "panel"],
    escalations: { mode: "runs-inbox" },
    prPolicy: { ownPrs: { reply: "confirm" }, teammatePrs: { push: "never", merge: "never" } },
  }
  const check = async (merge: string) =>
    validateFactoryFiles({
      id: "ql/watcher",
      builtIn: true,
      relDir: null,
      rawFiles: mutateFrontmatterFile(watcher, file, (fm) =>
        Object.assign(fm[EXT] as object, {
          ...policy,
          prPolicy: { ...policy.prPolicy, teammatePrs: { push: "never", merge } },
        }),
      ),
    })
  const good = await check("never")
  expect(good.diagnostics).toEqual([])
  expect(Object.values(good.spec.automations)[0]).toMatchObject(policy)
  expect((await check("auto")).valid).toBe(false)
})
