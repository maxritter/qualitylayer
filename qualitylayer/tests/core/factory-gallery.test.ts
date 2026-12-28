// The open blueprint gallery, its building blocks, the Section B parameter parity of ql/standard,
// and every New factory starter: each must validate with zero diagnostics on the real save path.
import { describe, expect, test } from "bun:test"
import { parse as parseYaml } from "yaml"
import {
  buildFactoryStarterFiles,
  listBlueprintTemplates,
  normalizeFactoryName,
  scaffoldFactoryDraft,
  useComponentInFactory,
} from "../../src/core/factory/authoring.ts"
import { loadBuiltinComponents } from "../../src/core/factory/components/resolve.ts"
import {
  readBuiltinBlueprintFiles,
  sha256Text,
  validateFactoryDraftPayload,
  validateFactoryFiles,
  writeStandardOverlay,
} from "../../src/core/factory/index.ts"
import {
  BUILTIN_BLUEPRINT_NAMES,
  type BuiltinBlueprintName,
} from "../../src/core/factory/standard.ts"
import type { ComponentRef } from "../../src/factory-contracts.ts"
import { memCtx } from "../helpers/memCtx.ts"

const EXT = "x-qualitylayer"
const REF = { projectId: "p1", checkoutId: "c1" }
const NEW_BLUEPRINTS = [
  "security-hardening",
  "migration-zero-downtime",
  "data-logic-change",
  "pr-review-triage",
  "ci-flake-healer",
  "version-upgrade",
  "performance-fix",
  "docs-and-release",
] as const
const NEW_COMPONENTS: ComponentRef[] = [
  "ql/plan/threat-matrix",
  "ql/plan/performance-budget",
  "ql/plan/release-notes-preview",
  "ql/check/compare-with-base",
  "ql/check/flake-soak",
  "ql/check/bundle-budget",
  "ql/check/migration-dry-run",
  "ql/check/docs-links",
  "ql/check/a11y-contrast",
  "ql/review/api-breaking",
  "ql/review/deslop-copy",
  "ql/review/performance",
  "ql/stage/triage",
  "ql/stage/docs-sync",
]

type Doc = Record<string, unknown>
const rec = (value: unknown): Doc =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Doc) : {}

function factoryDoc(name: string): Doc {
  const tree = readBuiltinBlueprintFiles(name as BuiltinBlueprintName)
  return rec(parseYaml(tree.files["factory.yaml"]?.content ?? ""))
}

/** Writes files as a repo factory in a memory checkout and validates them the way Save does. */
async function validateAsRepoFactory(
  name: string,
  files: ReadonlyArray<{ relPath: string; content: string }>,
) {
  const m = memCtx()
  return validateFactoryDraftPayload(m.ctx, "/repo", {
    ref: { ...REF, factoryId: name },
    baseTreeDigest: sha256Text(""),
    files: files.map((file) => ({ ...file, expectedDigest: null })),
  })
}

describe("blueprint gallery", () => {
  const templates = listBlueprintTemplates()

  test("lists the four original and the new blueprints, Standard first", () => {
    const names = templates.map((t) => t.name)
    expect(names[0]).toBe("standard")
    for (const name of ["standard", "delivery", "hotfix", "watcher", ...NEW_BLUEPRINTS]) {
      expect(names).toContain(name)
    }
    for (const t of templates) {
      expect(t.title.length).toBeGreaterThan(0)
      expect(t.description.length).toBeGreaterThan(20)
    }
  })

  test.each(templates.map((t) => t.name))(
    "ql/blueprint/%s validates with zero diagnostics (OFS + profile + lint)",
    async (name) => {
      const tree = readBuiltinBlueprintFiles(name as BuiltinBlueprintName)
      const res = await validateFactoryFiles({
        id: name === "standard" ? "ql/standard" : name,
        builtIn: true,
        relDir: null,
        rawFiles: tree.files,
      })
      expect(res.diagnostics, JSON.stringify(res.diagnostics, null, 2)).toEqual([])
      expect(res.valid).toBe(true)
    },
  )

  test.each(templates.map((t) => t.name))(
    "a full copy of %s saved into a repo resolves every component with zero diagnostics",
    async (name) => {
      const files = buildFactoryStarterFiles({ name: `my-${name}`, mode: "custom", template: name })
      const res = await validateAsRepoFactory(`my-${name}`, files)
      expect(res.diagnostics, JSON.stringify(res.diagnostics, null, 2)).toEqual([])
      expect(res.valid).toBe(true)
    },
  )

  test("new blueprints have the promised shape and never push or merge on their own", () => {
    const stages = (name: string) => Object.keys(rec(rec(factoryDoc(name).blueprint).stages))
    expect(stages("security-hardening")).toHaveLength(5)
    expect(stages("migration-zero-downtime")).toHaveLength(5)
    expect(stages("pr-review-triage")).toHaveLength(4)
    expect(stages("ci-flake-healer")).toHaveLength(4)
    expect(stages("data-logic-change")).toHaveLength(4)
    expect(stages("version-upgrade")).toHaveLength(4)
    expect(stages("performance-fix")).toHaveLength(4)
    expect(stages("docs-and-release")).toHaveLength(5)
    for (const name of NEW_BLUEPRINTS) {
      const pr = rec(rec(factoryDoc(name)[EXT]).pr)
      expect(pr.merge, name).toBe("never")
      expect(pr.autoMerge, name).toBe("never")
    }
  })

  test("pr-review-triage is a review factory that only drafts: no gate of it posts", () => {
    const doc = factoryDoc("pr-review-triage")
    expect(rec(doc[EXT]).kind).toBe("review")
    expect(rec(rec(doc[EXT]).pr).create).toBeUndefined()
    const findings = rec(rec(rec(doc.blueprint).stages).findings)
    const gates = rec(findings.gates)
    expect(rec(rec(gates.final)[EXT])).toMatchObject({ kind: "approve", final: true })
    expect(Object.keys(gates)).toEqual(["final"])
  })

  test("migration-zero-downtime's schema sign-off cannot be skipped", () => {
    const plan = rec(rec(rec(factoryDoc("migration-zero-downtime").blueprint).stages).plan)
    const signoff = rec(rec(rec(plan.gates)["schema-signoff"])[EXT])
    expect(signoff.kind).toBe("approve")
    expect(signoff.skipWhen).toBeUndefined()
  })

  test("ci-flake-healer soaks five consecutive runs before Verify", () => {
    const suites = rec(rec(rec(factoryDoc("ci-flake-healer")[EXT]).checks).suites)
    const soak = (rec(suites.soak).steps as Doc[])[0]
    expect(soak?.component).toBe("ql/check/flake-soak")
    expect(rec(soak?.with).runs).toBe(5)
  })
})

describe("building blocks", () => {
  test("every new component is in the catalog and its manifest validates", () => {
    const all = new Map(loadBuiltinComponents().map((c) => [c.descriptor.ref, c]))
    for (const ref of NEW_COMPONENTS) {
      const comp = all.get(ref)
      expect(comp, ref).toBeDefined()
      const errors = comp?.descriptor.diagnostics.filter((d) => d.severity === "error") ?? []
      expect(errors, `${ref}: ${JSON.stringify(errors)}`).toEqual([])
    }
    for (const c of all.values()) {
      const errors = c.descriptor.diagnostics.filter((d) => d.severity === "error")
      expect(errors, c.descriptor.ref).toEqual([])
    }
  })

  test("every new block is used by a gallery blueprint or wired by `factory use`", () => {
    const text = listBlueprintTemplates()
      .map((t) => readBuiltinBlueprintFiles(t.name as BuiltinBlueprintName).files["factory.yaml"])
      .map((f) => f?.content ?? "")
      .join("\n")
    const unused = NEW_COMPONENTS.filter((ref) => !text.includes(ref))
    // docs-sync is a writing stage and bundle-budget reads a project's own build output: both are
    // meant to be inserted into a repository's factory with `factory use`.
    expect(unused.toSorted()).toEqual([
      "ql/check/bundle-budget",
      "ql/stage/docs-sync",
    ] as ComponentRef[])
  })
})

describe("ql/standard: one parameter per Section B control", () => {
  const doc = factoryDoc("standard")
  const params = rec(rec(doc[EXT]).parameters)
  const choices = (id: string) =>
    ((rec(params[id]).choices as unknown[]) ?? []).map((c) =>
      typeof c === "string" ? c : rec(c).value,
    )

  test.each([
    ["planApproval", "plan", ["ask", "skip"]],
    ["designReview", "plan", ["off", "auto", "always"]],
    ["sessionMode", "implement", ["same", "fresh"]],
    ["finalApproval", "verify", ["ask", "skip"]],
    ["independentReview", "verify", ["off", "auto", "always"]],
    ["secondOpinion", "verify", ["off", "auto", "always"]],
    ["securityScans", "verify", ["off", "auto", "always"]],
    ["pullRequest", "verify", ["ready", "draft"]],
  ] as const)("%s sits on %s with choices %j", (id, stage, values) => {
    expect(rec(params[id]).stage).toBe(stage)
    expect(choices(id)).toEqual([...values])
  })

  test.each([
    ["scanSecrets", "verify", "securityScans"],
    ["scanDependencies", "verify", "securityScans"],
    ["scanWorkflows", "verify", "securityScans"],
    ["scanRiskyCode", "verify", "securityScans"],
    ["sonar", "verify", undefined],
  ] as const)("%s is a boolean on %s", (id, stage, group) => {
    expect(rec(params[id])).toMatchObject({ type: "boolean", stage })
    expect(rec(params[id]).group).toBe(group)
  })

  test("defaults keep today's Standard behavior", () => {
    const d = (id: string) => rec(params[id]).default
    expect([d("planApproval"), d("finalApproval"), d("sessionMode")]).toEqual([
      "ask",
      "ask",
      "same",
    ])
    expect([d("securityScans"), d("independentReview"), d("secondOpinion")]).toEqual([
      "auto",
      "auto",
      "off",
    ])
    expect([d("sonar"), d("pullRequest")]).toEqual([true, "ready"])
    expect(rec(rec(doc[EXT]).pr).writing).toBeUndefined()
  })

  test("every control is wired to what it governs", () => {
    const text = readBuiltinBlueprintFiles("standard").files["factory.yaml"]?.content ?? ""
    expect(text).toContain("skipWhen: { param: planApproval, is: skip }")
    expect(text).toContain("start: { param: sessionMode }")
    for (const id of [
      "scanSecrets",
      "scanDependencies",
      "scanWorkflows",
      "scanRiskyCode",
      "sonar",
    ]) {
      expect(text).toContain(`enabled: { param: ${id} }`)
    }
    expect(text).toContain("mode: { param: pullRequest }")
    expect(text).toContain("autoMerge: never")
  })

  test("compatibility parameters still pin and name their successors", () => {
    expect(rec(params.approvalCadence).supersededBy).toEqual(["planApproval", "finalApproval"])
    expect(rec(params.planHandover).supersededBy).toEqual(["sessionMode"])
  })

  test("the personal overlay types the Section B keys", async () => {
    const m = memCtx()
    await writeStandardOverlay(m.ctx, {
      overlay: 1,
      factory: "ql/standard",
      parameters: {
        planApproval: "skip",
        sessionMode: "fresh",
        scanSecrets: false,
        pullRequest: "draft",
      },
    })
    const refused = await writeStandardOverlay(m.ctx, {
      overlay: 1,
      factory: "ql/standard",
      parameters: { planApproval: "maybe" },
    }).then(
      () => "",
      (error: unknown) => String(error),
    )
    expect(refused).toMatch(/Invalid standard.override.yaml/)
  })
})

describe("New factory starters (Astra P0 #09)", () => {
  const templates = listBlueprintTemplates()
  const cases = templates.flatMap((t) => [
    ...(t.extendsRef ? [[t.name, "overlay"] as const] : []),
    [t.name, "custom"] as const,
    [t.name, "eject"] as const,
  ])

  test.each(cases)("%s / %s starter validates with zero diagnostics", async (template, mode) => {
    const files = buildFactoryStarterFiles({ name: "team-flow", mode, template })
    const res = await validateAsRepoFactory("team-flow", files)
    expect(res.diagnostics, JSON.stringify(res.diagnostics, null, 2)).toEqual([])
    expect(res.valid).toBe(true)
  })

  test("the default starter (empty name aside) is the Standard overlay and changes no policy", async () => {
    const files = buildFactoryStarterFiles({ name: "team-flow", mode: "overlay" })
    expect(files.map((f) => f.relPath)).toEqual(["factory.yaml"])
    const res = await validateAsRepoFactory("team-flow", files)
    expect(res.spec?.extendsRef).toBe("ql/standard")
    expect(res.spec?.parameters.securityScans?.default).toBe("auto")
    expect(res.spec?.blueprint.stageOrder).toEqual(["plan", "implement", "verify"])
  })

  test("every gallery blueprint extends as a thin overlay that inherits its stages", async () => {
    expect(templates.map((t) => t.name).sort()).toEqual([...BUILTIN_BLUEPRINT_NAMES].sort())
    for (const t of templates) {
      expect(t.extendsRef).not.toBeNull()
      const files = buildFactoryStarterFiles({
        name: "team-flow",
        mode: "overlay",
        template: t.name,
      })
      const res = await validateAsRepoFactory("team-flow", files)
      expect(res.valid, `${t.name}: ${JSON.stringify(res.diagnostics)}`).toBe(true)
      expect(res.spec?.blueprint.stageOrder.length).toBe(t.stageCount)
      expect(res.spec?.kind).toBe(t.kind)
    }
  })

  test("an unknown template is refused by name", () => {
    expect(() =>
      buildFactoryStarterFiles({ name: "team-flow", mode: "custom", template: "nope" }),
    ).toThrow(/Unknown blueprint template/)
  })

  test.each([...BUILTIN_BLUEPRINT_NAMES])("a full copy of %s says it is a copy", (template) => {
    const files = buildFactoryStarterFiles({ name: "team-flow", mode: "custom", template })
    const yaml = files.find((file) => file.relPath === "factory.yaml")?.content ?? ""
    const id = template === "standard" ? "ql/standard" : `ql/blueprint/${template}`
    expect(yaml).toStartWith(`# A full copy of ${id}, yours to change.`)
    expect(yaml.slice(0, yaml.indexOf("schemaVersion:"))).not.toMatch(/built into|read-only/)
  })

  test("factory names are bare folder names: local/<name> is accepted and stripped", async () => {
    expect(normalizeFactoryName("local/team-delivery")).toBe("team-delivery")
    expect(() => normalizeFactoryName("Team Delivery")).toThrow(/kebab-case/)
    const m = memCtx()
    const draft = await scaffoldFactoryDraft(m.ctx, "/repo", {
      ref: { ...REF, factoryId: "local/team-delivery" },
      mode: "custom",
      template: "docs-and-release",
    })
    expect(draft.ref.factoryId).toBe("team-delivery")
    const res = await validateFactoryDraftPayload(m.ctx, "/repo", draft)
    expect(res.diagnostics, JSON.stringify(res.diagnostics)).toEqual([])
  })

  test("wiring the docs-sync stage keeps its own session so it can still write", async () => {
    const m = memCtx()
    const dir = "/repo/.qualitylayer/factories/team-flow"
    for (const file of buildFactoryStarterFiles({ name: "team-flow", mode: "custom" })) {
      await m.ctx.fs.atomicWrite(`${dir}/${file.relPath}`, file.content)
    }
    const draft = await useComponentInFactory(m.ctx, "/repo", {
      ref: { ...REF, factoryId: "team-flow" },
      component: "ql/stage/docs-sync",
      as: "docs",
    })
    const yaml = draft.files.find((f) => f.relPath === "factory.yaml")?.content ?? ""
    const docs = rec(rec(rec(rec(parseYaml(yaml)).blueprint).stages).docs)
    expect(rec(docs[EXT])).toMatchObject({
      surface: "stage",
      component: "ql/stage/docs-sync",
      session: { start: "continue", writes: "workspace" },
    })
    const res = await validateFactoryDraftPayload(m.ctx, "/repo", draft)
    expect(res.diagnostics, JSON.stringify(res.diagnostics)).toEqual([])
  })
})
