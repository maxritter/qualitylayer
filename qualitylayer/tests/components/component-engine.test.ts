// Comprehensive WS1 Component Engine, Tier 1/2 render fallback, and `readCheckOutput` tests.
import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { parse as parseYaml } from "yaml"
import {
  componentEngine,
  evaluateComponentTrust,
  listComponentsForCheckout,
  MAX_CHECK_FINDINGS,
  readCheckOutput,
  renderFallbackMarkdown,
  resolveComponent,
  resolveSectionData,
  scaffoldComponentDraft,
  scaffoldFactoryDraft,
  sha256Text,
  useComponentInFactory,
  validateComponentDraftFiles,
  validateFactoryDraftPayload,
} from "../../src/core/factory/index.ts"
import { pinnedTextsOf } from "../../src/core/factory/pinned-texts.ts"
import { checkoutIdOf } from "../../src/core/factory-runtime/paths.ts"
import { realCtx } from "../../src/ctx.ts"
import {
  type ComponentRenderSpec,
  QL_CHECK_RESULT_FORMAT,
  type RenderNode,
} from "../../src/factory-contracts.ts"

const tempDirs: string[] = []
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe("ComponentEnginePort: list, load, scaffold, validate, trust & CST useComponent", () => {
  test("lists built-in ql/* components, scaffolds all 4 kinds (Tier 1 & Tier 2) + ejects, and wires via CST", async () => {
    const root = await mkdtemp(join(tmpdir(), "ql-comp-repo-"))
    const home = await mkdtemp(join(tmpdir(), "ql-comp-home-"))
    tempDirs.push(root, home)
    const ctx = realCtx({ cwd: root, env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home } })
    const scope = { projectId: "repo-c", checkoutId: checkoutIdOf(root) }

    const builtins = await listComponentsForCheckout(ctx, root, scope)
    expect(builtins.length).toBeGreaterThanOrEqual(46)
    expect(builtins.every((c) => c.origin === "builtin" && c.trust === "builtin" && c.valid)).toBe(
      true,
    )

    // Scaffold plan-block Tier 1, plan-block Tier 2, check, review, stage — every one validates!
    for (const spec of [
      { kind: "plan-block" as const, name: "data-lineage", tier: 1 as const },
      { kind: "plan-block" as const, name: "api-explorer", tier: 2 as const },
      { kind: "check" as const, name: "sql-guard", tier: 1 as const },
      { kind: "review" as const, name: "perf-review", tier: 1 as const },
      { kind: "stage" as const, name: "release-prep", tier: 1 as const },
    ]) {
      const draft = await scaffoldComponentDraft(ctx, root, { scope, ...spec })
      const val = await validateComponentDraftFiles(draft)
      expect(val.diagnostics, `${spec.name}: ${JSON.stringify(val.diagnostics)}`).toEqual([])
      expect(val.valid).toBe(true)
      for (const f of draft.files) {
        const abs = join(root, ".qualitylayer/components", spec.name, f.relPath)
        await ctx.fs.mkdir(dirname(abs))
        await ctx.fs.atomicWrite(abs, f.content)
      }
    }

    // Eject built-in ql/plan/migration-rollback into local/custom-rollback
    const ejected = await scaffoldComponentDraft(ctx, root, {
      scope,
      kind: "plan-block",
      name: "custom-rollback",
      from: "ql/plan/migration-rollback",
    })
    const ejectedVal = await validateComponentDraftFiles(ejected)
    expect(ejectedVal.diagnostics).toEqual([])
    expect(ejectedVal.valid).toBe(true)

    // Trust evaluation: Tier 1 plan-block is allowed; check & Tier 2 view need consent, then drift if changed
    const loadedT1 = await resolveComponent(ctx, root, scope, "local/data-lineage")
    const loadedT2 = await resolveComponent(ctx, root, scope, "local/api-explorer")
    const loadedCheck = await resolveComponent(ctx, root, scope, "local/sql-guard")
    const plain = await resolveComponent(ctx, root, scope, "local/data-lineage", null)
    expect(plain?.descriptor).toEqual(
      loadedT1?.descriptor as NonNullable<typeof loadedT1>["descriptor"],
    )
    expect(loadedT1?.descriptor.trust).toBe("allowed")
    expect(loadedT2?.descriptor.trust).toBe("needs-consent")
    expect(loadedCheck?.descriptor.trust).toBe("needs-consent")

    const t2Digest = loadedT2?.descriptor.digest ?? ""
    expect(t2Digest).toMatch(/^[a-f0-9]{64}$/)
    expect(
      evaluateComponentTrust(
        "local",
        "local/api-explorer",
        t2Digest,
        ["view"],
        [
          {
            kind: "component",
            id: "local/api-explorer",
            digest: t2Digest,
            capabilities: ["view"],
            grantedAt: 1000,
            summary: "Consented",
          },
        ],
      ),
    ).toBe("allowed")
    expect(
      evaluateComponentTrust(
        "local",
        "local/api-explorer",
        t2Digest,
        ["view"],
        [
          {
            kind: "component",
            id: "local/api-explorer",
            digest: "0".repeat(64),
            capabilities: ["view"],
            grantedAt: 1000,
            summary: "Old digest",
          },
        ],
      ),
    ).toBe("drifted")

    // Wire local/data-lineage & local/sql-guard into a repo factory via CST preserving comments!
    const factoryRef = {
      projectId: scope.projectId,
      checkoutId: scope.checkoutId,
      factoryId: "team-x",
    }
    const fDraft = await scaffoldFactoryDraft(ctx, root, {
      ref: factoryRef,
      mode: "custom",
      template: "standard",
    })
    for (const f of fDraft.files) {
      const content =
        f.relPath === "factory.yaml" ? `# Preserve this team comment\n${f.content}` : f.content
      const abs = join(root, ".qualitylayer/factories/team-x", f.relPath)
      await ctx.fs.mkdir(dirname(abs))
      await ctx.fs.atomicWrite(abs, content)
    }

    const wiredCheck = await useComponentInFactory(ctx, root, {
      ref: factoryRef,
      component: "local/sql-guard",
    })
    const wiredYaml = wiredCheck.files.find((f) => f.relPath === "factory.yaml")?.content ?? ""
    expect(wiredYaml).toContain("# Preserve this team comment")
    expect(wiredYaml).toContain("component: local/sql-guard")
    const checkFactoryValid = await validateFactoryDraftPayload(ctx, root, wiredCheck)
    expect(checkFactoryValid.diagnostics, JSON.stringify(checkFactoryValid.diagnostics)).toEqual([])
    expect(checkFactoryValid.valid).toBe(true)
    expect(checkFactoryValid.spec?.components["local/sql-guard"]?.origin).toBe("local")

    const wiredPlan = await useComponentInFactory(ctx, root, {
      ref: factoryRef,
      component: "local/data-lineage",
      anchor: { side: "after", target: "approach" },
    })
    const planFactoryValid = await validateFactoryDraftPayload(ctx, root, wiredPlan)
    expect(planFactoryValid.diagnostics, JSON.stringify(planFactoryValid.diagnostics)).toEqual([])
    expect(planFactoryValid.valid).toBe(true)

    // A Plan stage with an inline prompt takes its section edit in factory.yaml, quoted for YAML 1.1.
    const yamlPath = join(root, ".qualitylayer/factories/team-x/factory.yaml")
    const inline = (await ctx.fs.readFile(yamlPath)).replace(
      "prompt: { file: stages/plan.md }",
      "prompt: Plan the change.",
    )
    expect(inline).toContain("prompt: Plan the change.")
    await ctx.fs.atomicWrite(yamlPath, inline)
    const wiredInline = await useComponentInFactory(ctx, root, {
      ref: factoryRef,
      component: "local/data-lineage",
      as: "no",
      anchor: { side: "after", target: "approach" },
    })
    const inlineYaml = wiredInline.files.find((f) => f.relPath === "factory.yaml")?.content ?? ""
    const sections = (
      parseYaml(inlineYaml, { version: "1.1" }) as {
        blueprint: { stages: { plan: { "x-qualitylayer": { sections: { title?: unknown }[] } } } }
      }
    ).blueprint.stages.plan["x-qualitylayer"].sections
    expect(sections.at(-1)?.title).toBe("No")
  })

  test("a repository's own build and verify blocks validate, and their words are pinned for the agent", async () => {
    const root = await mkdtemp(join(tmpdir(), "ql-comp-own-"))
    const home = await mkdtemp(join(tmpdir(), "ql-comp-home-"))
    tempDirs.push(root, home)
    const ctx = realCtx({ cwd: root, env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home } })
    const scope = { projectId: "repo-o", checkoutId: checkoutIdOf(root) }
    const write = async (path: string, content: string) => {
      const abs = join(root, ".qualitylayer", path)
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, content)
    }
    const manifest = (kind: string, name: string) =>
      `protocol: 1\nkind: ${kind}\nname: ${name}\nversion: 1.0.0\ndescription: Words of ${name}.\nlicense: UNLICENSED\ncompat: { ofs: "0.2.0", qlProfile: 1 }\n`
    await write("components/test-first/component.yaml", manifest("build-block", "test-first"))
    await write(
      "components/test-first/prompt.md",
      "# Test first\n\nWrite the failing test first.\n",
    )
    await write("components/ticket/component.yaml", manifest("verify-block", "ticket"))

    const draft = await scaffoldFactoryDraft(ctx, root, {
      ref: { ...scope, factoryId: "own-blocks" },
      mode: "custom",
      template: "standard",
    })
    const files = draft.files.map((file) =>
      file.relPath === "factory.yaml"
        ? {
            ...file,
            content: file.content
              .replace("surface: build", "surface: build\n        blocks: [local/test-first]")
              .replace("surface: verify", "surface: verify\n        blocks: [local/ticket]"),
          }
        : file,
    )
    const checked = await validateFactoryDraftPayload(ctx, root, { ...draft, files })
    expect(checked.diagnostics, JSON.stringify(checked.diagnostics)).toEqual([])
    const spec = checked.spec
    if (!spec) throw new Error("no factory")
    const stages = Object.values(spec.blueprint.stages)
    expect(stages.flatMap((stage) => stage.buildBlocks ?? [])).toEqual(["local/test-first"])
    expect(stages.flatMap((stage) => stage.verifyBlocks ?? [])).toEqual(["local/ticket"])
    const texts = await pinnedTextsOf(ctx, root, scope, spec, {})
    expect(texts["local/test-first"]).toBe("Write the failing test first.")
    expect(texts["local/ticket"]).toBe("Words of ticket.")
  })

  test("rejects remote $ref, missing example.json, broken pointer, external view.html URL, and non-builtin engine", async () => {
    const scope = { projectId: "p", checkoutId: "c" }
    const bad = await validateComponentDraftFiles({
      scope,
      name: "evil-block",
      baseTreeDigest: null,
      files: [
        {
          relPath: "component.yaml",
          expectedDigest: null,
          content: [
            "protocol: 1",
            "kind: plan-block",
            "name: evil-block",
            "version: 1.0.0",
            "license: Apache-2.0",
            'compat: { ofs: "0.2.0", qlProfile: 1 }',
            "engine: ql/plan/migration-rollback",
            "data: { source: fence }",
            "render:",
            "  tier: 2",
            "  fallback:",
            "    - { as: text, from: /nonexistent }",
            "",
          ].join("\n"),
        },
        {
          relPath: "data.schema.json",
          expectedDigest: null,
          content: JSON.stringify({ $ref: "https://evil.example/schema.json" }),
        },
        {
          relPath: "view.html",
          expectedDigest: null,
          content: '<html><script src="https://evil.example/a.js"></script></html>',
        },
      ],
    })
    expect(bad.valid).toBe(false)
    const codes = new Set(bad.diagnostics.map((d) => d.code))
    expect(codes.has("ql.component.engine-builtin-only")).toBe(true)
    expect(codes.has("ql.component.remote-ref")).toBe(true)
    expect(codes.has("ql.component.example-missing")).toBe(true)
    expect(codes.has("ql.component.view-external-url")).toBe(true)
  })
})

describe("browser-safe renderFallbackMarkdown (all 14 primitives) & resolveSectionData", () => {
  test("renders all 14 Tier 1 primitives cleanly into Markdown", () => {
    const tree: RenderNode[] = [
      { as: "text", title: "Overview", from: "/summary" },
      {
        as: "key-rows",
        from: "/meta",
        rows: [
          { label: "Owner", field: "owner" },
          { label: "Size", field: "bytes", format: "bytes" },
          { label: "Duration", field: "ms", format: "duration-ms" },
          { label: "Coverage", field: "pct", format: "percent" },
        ],
      },
      { as: "bullets", from: "/notes" },
      { as: "numbered", from: "/steps" },
      {
        as: "table",
        from: "/rows",
        columns: [
          { label: "Name", field: "name", format: "code" },
          { label: "Count", field: "count", format: "number", align: "end" },
        ],
      },
      {
        as: "cards",
        from: "/cards",
        card: {
          title: "title",
          body: "body",
          tone: "tone",
          meta: [{ label: "File", field: "file", format: "file" }],
        },
      },
      {
        as: "checklist",
        from: "/checks",
        item: { label: "label", state: "state", note: "note" },
      },
      { as: "diff", from: "/patch" },
      {
        as: "metrics-strip",
        from: "/metrics",
        metrics: [
          { label: "Tables", field: "tables", format: "number" },
          { label: "Breaking", field: "breaking", format: "number" },
        ],
      },
      { as: "diagram", from: "/graph", syntax: "mermaid" },
      { as: "callout", from: "/warning", tone: "warn" },
      {
        as: "fold",
        label: "Details",
        children: [{ as: "text", from: "/detail" }],
      },
      {
        as: "tabs",
        tabs: [
          { label: "Tab A", children: [{ as: "text", from: "/tabA" }] },
          { label: "Tab B", children: [{ as: "text", from: "/tabB" }] },
        ],
      },
      {
        as: "gallery",
        from: "/images",
        item: { src: "src", caption: "caption" },
      },
    ]

    const data = {
      summary: "All 14 primitives work.",
      meta: { owner: "core", bytes: 2048, ms: 1500, pct: 98.5 },
      notes: ["Alpha", "Beta"],
      steps: ["First", "Second"],
      rows: [{ name: "orders", count: 42 }],
      cards: [{ title: "Auth", body: "Token check", tone: "pass", file: "src/auth.ts" }],
      checks: [
        { label: "Unit tests", state: "passed", note: "12/12" },
        { label: "Manual sign-off", state: "pending" },
      ],
      patch: "- old\n+ new",
      metrics: { tables: 3, breaking: 0 },
      graph: "flowchart LR\n  A --> B",
      warning: "Review carefully.",
      detail: "Fold body text.",
      tabA: "Content A",
      tabB: "Content B",
      images: [
        { src: "assets/before.png", caption: "Before" },
        { src: "javascript:alert(1)", caption: "Blocked XSS" },
      ],
    }

    const md = renderFallbackMarkdown(tree, data)
    expect(md).toContain("### Overview")
    expect(md).toContain("2.0 KiB")
    expect(md).toContain("1.5 s")
    expect(md).toContain("98.5%")
    expect(md).toContain("- Alpha")
    expect(md).toContain("1. First")
    expect(md).toContain("| `orders` | 42 |")
    expect(md).toContain("**Auth** (pass)")
    expect(md).toContain("- [x] Unit tests — 12/12")
    expect(md).toContain("- [ ] Manual sign-off")
    expect(md).toContain("```diff")
    expect(md).toContain("```mermaid")
    expect(md).toContain("> **WARN**: Review carefully.")
    expect(md).toContain("<summary>Details</summary>")
    expect(md).toContain("#### Tab A")
    expect(md).toContain("![Before](assets/before.png)")
    expect(md).not.toContain("javascript:alert")
  })

  test("resolveSectionData extracts ql-data fences and degrades gracefully without blanking on invalid JSON", () => {
    const render: ComponentRenderSpec = {
      tier: 1,
      tree: [{ as: "text", from: "/msg" }],
    }
    const okFence = resolveSectionData({
      render,
      source: "fence",
      markdown: 'Intro\n\n```ql-data local/test\n{"msg":"Hello from fence"}\n```\n',
      file: null,
    })
    expect(okFence.diagnostics).toEqual([])
    expect(okFence.data).toEqual({ msg: "Hello from fence" })
    expect(okFence.fallbackMarkdown).toBe("Hello from fence")

    const badFence = resolveSectionData({
      render,
      source: "fence",
      markdown: "Human readable fallback\n\n```ql-data\n{broken json\n```\n",
      file: null,
    })
    expect(badFence.data).toBeNull()
    expect(badFence.fallbackMarkdown).toContain("Human readable fallback")
    expect(badFence.diagnostics.length).toBe(1)

    const mdSource = resolveSectionData({
      render: { tier: 1, tree: [{ as: "bullets", from: "/bullets" }] },
      source: "markdown",
      markdown: "- One\n- Two\n",
      file: null,
    })
    expect(mdSource.fallbackMarkdown).toBe("- One\n- Two")
  })
})

describe("readCheckOutput: ql-check-result/v1, SARIF 2.1.0, exit-code & engine-owned unverified", () => {
  test("enforces host-owned verdict integrity, redacts secrets, caps at 250 findings, and rejects path escapes", async () => {
    const root = await mkdtemp(join(tmpdir(), "ql-check-root-"))
    const outside = await mkdtemp(join(tmpdir(), "ql-check-out-"))
    tempDirs.push(root, outside)
    await mkdir(join(root, "src"), { recursive: true })
    await writeFile(join(root, "src/app.ts"), "export const x = 1\n")
    await writeFile(join(outside, "secret.txt"), "top secret\n")
    await symlink(join(outside, "secret.txt"), join(root, "src/escape.ts"))

    const base = {
      stepId: "sql-guard",
      component: "local/sql-guard" as const,
      componentDigest: sha256Text("x"),
      point: "suite" as const,
      format: QL_CHECK_RESULT_FORMAT,
      exitCode: 0,
      timedOut: false,
      outputExceeded: false,
      elapsedMs: 42,
      root,
      defaultClassification: "unambiguous" as const,
      failOn: "high" as const,
      candidateDigest: "c".repeat(64),
    }

    // 1. Contradiction: passed + exitCode 1 => unverified
    const contra = componentEngine.readCheckOutput({
      ...base,
      exitCode: 1,
      output: JSON.stringify({
        format: QL_CHECK_RESULT_FORMAT,
        status: "passed",
        summary: "Claimed pass",
        durationMs: 10,
        findings: [],
      }),
    })
    expect(contra.outcome).toBe("unverified")

    // 2. Partial check: passed + notChecked non-empty => unverified
    const partial = readCheckOutput({
      ...base,
      output: JSON.stringify({
        format: QL_CHECK_RESULT_FORMAT,
        status: "passed",
        summary: "Skipped files",
        durationMs: 10,
        notChecked: [{ path: "src/app.ts", reason: "timed out" }],
        findings: [],
      }),
    })
    expect(partial.outcome).toBe("unverified")

    // 3. Passed with high finding >= failOn => overridden to failed, secrets redacted, ANSI/bidi stripped!
    const secretLeak = readCheckOutput({
      ...base,
      output: JSON.stringify({
        format: QL_CHECK_RESULT_FORMAT,
        status: "passed",
        summary: "Done \u001b[31mred\u001b[0m",
        durationMs: 15,
        findings: [
          {
            id: "f1",
            file: "src/app.ts",
            startLine: 1,
            endLine: 1,
            severity: "high",
            classification: "unambiguous",
            message:
              "Leaked \u202etoken ghp_abcdefghijklmnopqrstuvwxyz123456 and sk-ant-secretkey12345678901234",
          },
        ],
      }),
    })
    expect(secretLeak.outcome).toBe("failed")
    expect(secretLeak.summary).toBe("Done red")
    expect(secretLeak.findings[0]?.message).not.toContain("ghp_")
    expect(secretLeak.findings[0]?.message).not.toContain("sk-ant-")
    expect(secretLeak.findings[0]?.message).not.toContain("\u202e")
    expect(secretLeak.findings[0]?.message).toContain("[REDACTED]")

    // 4. Symlink escape rejected => unverified
    const symlinkEscape = readCheckOutput({
      ...base,
      output: JSON.stringify({
        format: QL_CHECK_RESULT_FORMAT,
        status: "failed",
        summary: "Escape",
        durationMs: 10,
        findings: [
          {
            id: "f-esc",
            file: "src/escape.ts",
            startLine: 1,
            endLine: 1,
            severity: "high",
            classification: "unambiguous",
            message: "Escapes root",
          },
        ],
      }),
    })
    expect(symlinkEscape.outcome).toBe("unverified")

    // 5. 300 findings capped at 250 with findingsDropped = 50
    const many = Array.from({ length: 300 }, (_, i) => ({
      id: `f-${i}`,
      file: "src/app.ts",
      startLine: 1,
      endLine: 1,
      severity: "low",
      classification: "ambiguous",
      message: `Finding ${i}`,
    }))
    const capped = readCheckOutput({
      ...base,
      output: JSON.stringify({
        format: QL_CHECK_RESULT_FORMAT,
        status: "passed",
        summary: "300 low findings",
        durationMs: 50,
        findings: many,
      }),
    })
    expect(capped.outcome).toBe("passed")
    expect(capped.findings).toHaveLength(MAX_CHECK_FINDINGS)
    expect(capped.findingsDropped).toBe(50)

    // 6. Timeout & outputExceeded => unverified
    expect(readCheckOutput({ ...base, timedOut: true, output: "" }).outcome).toBe("unverified")
    expect(readCheckOutput({ ...base, outputExceeded: true, output: "" }).outcome).toBe(
      "unverified",
    )

    // 7. SARIF 2.1.0 valid + traversal rejected
    const validSarif = JSON.stringify({
      version: "2.1.0",
      runs: [
        {
          tool: { driver: { name: "custom-linter", version: "1.0.0" } },
          results: [
            {
              ruleId: "no-eval",
              level: "error",
              message: { text: "Avoid eval()" },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: "src/app.ts" },
                    region: { startLine: 1, endLine: 1 },
                  },
                },
              ],
            },
          ],
        },
      ],
    })
    const sarifRes = readCheckOutput({
      ...base,
      format: "sarif-2.1.0",
      output: validSarif,
    })
    expect(sarifRes.outcome).toBe("failed")
    expect(sarifRes.findings).toHaveLength(1)
    expect(sarifRes.findings[0]?.ruleId).toBe("no-eval")

    const evilSarif = validSarif.replace("src/app.ts", "../outside/secret.txt")
    expect(readCheckOutput({ ...base, format: "sarif-2.1.0", output: evilSarif }).outcome).toBe(
      "unverified",
    )
    for (const results of [{}, 7, "none", null]) {
      const malformed = JSON.stringify({
        version: "2.1.0",
        runs: [{ tool: { driver: { name: "custom-linter" } }, results }],
      })
      expect(
        readCheckOutput({ ...base, format: "sarif-2.1.0", output: malformed }),
        `results: ${JSON.stringify(results)}`,
      ).toMatchObject({ outcome: "unverified", findings: [] })
    }

    // 8. legacy `line` field normalizes cleanly to canonical startLine/endLine
    const legacyLineRes = readCheckOutput({
      ...base,
      output: JSON.stringify({
        format: "ql-check-result/v1",
        status: "failed",
        summary: "Found legacy-line issue",
        durationMs: 12,
        findings: [
          {
            id: "f-legacy",
            file: "src/app.ts",
            line: 42,
            severity: "high",
            classification: "unambiguous",
            message: "Check this line",
          },
        ],
      }),
    })
    expect(legacyLineRes.outcome).toBe("failed")
    expect(legacyLineRes.findings[0]?.startLine).toBe(42)
    expect(legacyLineRes.findings[0]?.endLine).toBe(42)

    // The files a check read beside the code stay on its record, and never point out of the checkout.
    const reading = (path: string) =>
      readCheckOutput({
        ...base,
        output: JSON.stringify({
          status: "passed",
          summary: "Same result",
          durationMs: 1,
          inputs: [{ path, sha256: "a".repeat(64) }],
          findings: [],
        }),
      })
    expect(reading("data/sample.csv")).toMatchObject({
      outcome: "passed",
      inputs: [{ path: "data/sample.csv", sha256: "a".repeat(64) }],
    })
    expect(reading("../sample.csv").outcome).toBe("unverified")
    expect(reading("src/escape.ts").outcome).toBe("unverified")

    // 9. exit-code format
    expect(
      readCheckOutput({ ...base, format: "exit-code", exitCode: 0, output: "All green" }).outcome,
    ).toBe("passed")
    expect(
      readCheckOutput({ ...base, format: "exit-code", exitCode: 2, output: "Boom" }).outcome,
    ).toBe("failed")
  })
})
