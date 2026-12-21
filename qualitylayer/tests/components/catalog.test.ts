// Keyless open-component catalog conformance check (runs without git-crypt keys or node_modules).
import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { lintCatalogSemantics } from "../../scripts/public/check-components.ts"
import {
  COMPONENTS_ROOT,
  componentIndex,
  generateComponentCatalog,
  INDEX_FILE,
  serializeIndex,
} from "../../scripts/public/factory-components.ts"
import {
  PLAN_MARKDOWN_FORMATS,
  QL_CHECK_RESULT_FORMAT,
  QL_COMPONENT_BRIDGE,
  QL_COMPONENT_PROTOCOL,
  QL_FACTORY_PROFILE,
} from "../../src/factory-contracts.ts"

const ALLOWED_KINDS = new Set([
  "plan-block",
  "stage",
  "check",
  "review",
  "skill",
  "blueprint",
  "build-block",
  "verify-block",
])

describe("open factory/ catalog", () => {
  test("index.json matches every plaintext file and component digest bi-directionally", async () => {
    const catalog = await generateComponentCatalog("0.0.0-conformance", COMPONENTS_ROOT)
    const committedText = await readFile(join(COMPONENTS_ROOT, INDEX_FILE), "utf8")
    expect(committedText).toBe(serializeIndex(componentIndex(catalog)))
    expect(catalog.files.length).toBeGreaterThan(20)
    expect(catalog.components.length).toBeGreaterThanOrEqual(37)
  })

  test("licensing, schemas, protocol files, and export manifest are present and well-formed", async () => {
    const license = await readFile(join(COMPONENTS_ROOT, "LICENSE"), "utf8")
    expect(license).toContain("Apache License")
    expect(license).toContain("Version 2.0")

    const notice = await readFile(join(COMPONENTS_ROOT, "NOTICE"), "utf8")
    expect(notice).toContain("Open Factory Spec v0.2.0")

    const exportsYaml = Bun.YAML.parse(
      await readFile(join(COMPONENTS_ROOT, "warp-factory-component-exports.yaml"), "utf8"),
    ) as { schemaVersion?: string; bundles?: Record<string, unknown> }
    expect(exportsYaml.schemaVersion).toBe("0.2.0")
    expect(exportsYaml.bundles?.standard).toBeDefined()

    const tokens = JSON.parse(
      await readFile(join(COMPONENTS_ROOT, "protocol/tokens.json"), "utf8"),
    ) as {
      protocol: number
      bridge: string
      tokens: string[]
      light: Record<string, string>
      dark: Record<string, string>
    }
    expect(tokens.protocol).toBe(QL_COMPONENT_PROTOCOL)
    expect(tokens.bridge).toBe(QL_COMPONENT_BRIDGE)
    for (const token of tokens.tokens) {
      expect(token.startsWith("--ql-")).toBe(true)
      expect(tokens.light[token]).toBeDefined()
      expect(tokens.dark[token]).toBeDefined()
      expect(tokens.light[token]).not.toMatch(/[<>{};\\]/)
      expect(tokens.dark[token]).not.toMatch(/[<>{};\\]/)
    }

    const xql = JSON.parse(
      await readFile(join(COMPONENTS_ROOT, "schemas/x-qualitylayer.schema.json"), "utf8"),
    ) as {
      $defs: {
        edge: { properties: { fact: { enum: string[] } } }
        customCheck: { properties: { since: { anyOf?: unknown[]; oneOf?: unknown[] } } }
        sectionEdits: { items: { oneOf: Array<{ properties?: { as?: { enum?: string[] } } }> } }
      }
    }
    expect(xql.$defs.edge.properties.fact.enum).toContain("suite.incomplete")
    expect(xql.$defs.customCheck.properties.since.anyOf).toBeDefined()
    expect(xql.$defs.customCheck.properties.since.oneOf).toBeUndefined()
    expect(xql.$defs.sectionEdits.items.oneOf[0]?.properties?.as?.enum).toEqual([
      ...PLAN_MARKDOWN_FORMATS,
    ])
  })

  test("every component.yaml has valid protocol, kind, matching folder name, and clean sidecars", async () => {
    const catalog = await generateComponentCatalog("0.0.0-conformance", COMPONENTS_ROOT)
    const manifests = catalog.files.filter((f) => f.path.endsWith("/component.yaml"))
    expect(manifests.length).toBeGreaterThanOrEqual(40)

    for (const file of manifests) {
      const parsed = Bun.YAML.parse(file.text) as {
        protocol?: number
        kind?: string
        name?: string
        version?: string
        license?: string
        compat?: { ofs?: string; qlProfile?: number }
      }
      const folder = file.path.split("/").at(-2)
      expect(parsed.protocol, file.path).toBe(QL_COMPONENT_PROTOCOL)
      expect(ALLOWED_KINDS.has(parsed.kind ?? ""), file.path).toBe(true)
      expect(parsed.name, file.path).toBe(folder)
      expect(parsed.license, file.path).toBe("Apache-2.0")
      expect(parsed.compat?.ofs, file.path).toBe("0.2.0")
      expect(parsed.compat?.qlProfile, file.path).toBe(QL_FACTORY_PROFILE)
    }

    // Verify open standard prompts do not carry commercial LICENCE_NOTICE
    const standardPrompts = catalog.files.filter(
      (f) =>
        f.path.startsWith("blueprints/standard/stages/") ||
        (f.path.startsWith("reviews/") && f.path.endsWith("/brief.md")),
    )
    // 6 Standard stage prompts + 12 review briefs (5 built-in kinds, api-breaking, deslop-copy, performance,
    // accessibility-audit, concurrency-and-races, prompt-injection-audit, sql-query-plan)
    expect(standardPrompts.length).toBe(18)
    for (const prompt of standardPrompts) {
      expect(prompt.text).not.toContain("QualityLayer is commercial software")
      expect(prompt.text.length).toBeGreaterThan(80)
    }

    // Verify example-result.json uses frozen format literal
    const exampleResult = catalog.files.find(
      (f) => f.path === "examples/snowflake-migration/example-result.json",
    )
    expect(exampleResult).toBeDefined()
    const parsedResult = JSON.parse(exampleResult?.text ?? "{}") as { format?: string }
    expect(parsedResult.format).toBe(QL_CHECK_RESULT_FORMAT)

    // Verify all 4 built-in blueprints, all 6 stages, skills, and semantic lint pass with 0 errors
    const refs = new Set(catalog.components.map((c) => c.ref))
    for (const expectedRef of [
      "ql/blueprint/standard",
      "ql/blueprint/delivery",
      "ql/blueprint/hotfix",
      "ql/blueprint/watcher",
      "ql/stage/plan",
      "ql/stage/implement",
      "ql/stage/simplify",
      "ql/stage/checks",
      "ql/stage/reviews",
      "ql/stage/verify",
      "ql/skill/factory-authoring",
      "ql/skill/component-authoring",
    ]) {
      expect(refs.has(expectedRef), `missing built-in catalog ref ${expectedRef}`).toBe(true)
    }
    expect(lintCatalogSemantics(catalog)).toEqual([])
  })
})
