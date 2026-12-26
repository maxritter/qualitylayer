// End-to-end tests for `qualitylayer factory` CLI commands.
import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { componentCmd } from "../../src/cli/commands/component.ts"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { realCtx } from "../../src/ctx.ts"
import { commands } from "../../src/main.ts"

const tempDirs: string[] = []
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

async function runGit(cwd: string, args: string[]): Promise<void> {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  if ((await proc.exited) !== 0) throw new Error(`git ${args.join(" ")} failed`)
}

async function setupRepo() {
  const root = await mkdtemp(join(tmpdir(), "ql-fcli-repo-"))
  const home = await mkdtemp(join(tmpdir(), "ql-fcli-home-"))
  tempDirs.push(root, home)
  await runGit(root, ["init", "-b", "main"])
  await runGit(root, ["config", "user.email", "test@qualitylayer.dev"])
  await runGit(root, ["config", "user.name", "Test"])
  await writeFile(join(root, ".gitignore"), "/.qualitylayer/\n")
  await runGit(root, ["add", "."])
  await runGit(root, ["commit", "-m", "init"])
  const ctx = realCtx({ cwd: root, env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home } })
  return { root, home, ctx }
}

describe("qualitylayer factory CLI", () => {
  async function inheritedPage(text: string) {
    const { ctx, root } = await setupRepo()
    expect((await factoryCmd(ctx, ["init", "team-flow", "--mode", "overlay"])).ok).toBe(true)
    await mkdir(join(root, ".qualitylayer/pages"), { recursive: true })
    await writeFile(join(root, ".qualitylayer/pages/verify.md"), text)
    await writeFile(join(root, ".gitignore"), ".qualitylayer/pages/\n")
    return ctx
  }

  test("a named Git check includes the inherited repository page", async () => {
    const ctx = await inheritedPage("# Verify\n\n## Release\n")
    const result = await factoryCmd(ctx, ["check-ignore", "team-flow"])
    expect(result.ok && result.data).toMatchObject({
      gitVisibility: {
        overall: "ignored",
        files: expect.arrayContaining([
          expect.objectContaining({ relPath: ".qualitylayer/pages/verify.md", state: "ignored" }),
        ]),
      },
    })
  })

  test("a directory and an id report the same inherited page errors", async () => {
    const ctx = await inheritedPage("# Verify\n\n## Release (only when needed)\n")
    const byId = await factoryCmd(ctx, ["validate", "team-flow"])
    const byPath = await factoryCmd(ctx, ["validate", ".qualitylayer/factories/team-flow"])
    expect(byId.ok).toBe(false)
    expect(byPath).toEqual(byId)
  })

  test("supports list, schema, init, validate, inspect, eject, check-ignore, and migrate", async () => {
    expect(commands.factory).toBeDefined()
    const { root, home, ctx } = await setupRepo()

    // list -> includes built-in ql/standard and renders compact human table (not raw JSON)
    const listed = await factoryCmd(ctx, ["list"])
    expect(listed.ok).toBe(true)
    if (listed.ok) {
      const factories = (listed.data as { factories: Array<{ id: string }> }).factories
      expect(factories.some((f) => f.id === "ql/standard")).toBe(true)
      expect(listed.terminalText).toBeDefined()
      expect(listed.terminalText).toContain("ID")
      expect(listed.terminalText).toContain("ql/standard")
      expect(listed.terminalText).not.toContain('"projectId"')
    }

    // schema
    const schema = await factoryCmd(ctx, ["schema", "x-qualitylayer"])
    expect(schema.ok).toBe(true)
    expect(schema.ok && schema.terminalText).toContain("x-qualitylayer")

    // init thin overlay
    const created = await factoryCmd(ctx, ["init", "team-flow", "--mode", "overlay"])
    expect(created.ok).toBe(true)
    if (created.ok) expect((created.data as { valid: boolean }).valid).toBe(true)

    // validate
    const validated = await factoryCmd(ctx, ["validate", "team-flow"])
    expect(validated.ok).toBe(true)

    // inspect
    const inspected = await factoryCmd(ctx, ["inspect", "team-flow"])
    expect(inspected.ok).toBe(true)

    // eject
    const ejected = await factoryCmd(ctx, ["eject", "ql/standard", "--as", "portable-std"])
    expect(ejected.ok).toBe(true)
    if (ejected.ok) {
      expect((ejected.data as { destination: string }).destination).toBe(
        ".qualitylayer/factories/portable-std",
      )
      expect(ejected.terminalText).toContain("runnable factory")
    }
    expect((await factoryCmd(ctx, ["validate", "portable-std"])).ok).toBe(true)

    // copy: the App shows the name that was typed, as the commands do
    expect((await factoryCmd(ctx, ["copy", "ql/standard", "--as", "my-release-steps"])).ok).toBe(
      true,
    )
    const relisted = await factoryCmd(ctx, ["list"])
    const names = relisted.ok
      ? (relisted.data as { factories: Array<{ id: string; name: string }> }).factories
      : []
    expect(names.find((f) => f.id === "my-release-steps")?.name).toBe("my-release-steps")
    expect(names.find((f) => f.id === "portable-std")?.name).toBe("portable-std")

    // check-ignore & --apply
    const ignoredBefore = await factoryCmd(ctx, ["check-ignore", "team-flow"])
    expect(ignoredBefore.ok).toBe(true)
    if (ignoredBefore.ok) {
      expect(
        (ignoredBefore.data as { gitVisibility: { overall: string } }).gitVisibility.overall,
      ).toBe("ignored")
    }
    const ignoredAfter = await factoryCmd(ctx, ["check-ignore", "team-flow", "--apply"])
    expect(ignoredAfter.ok).toBe(true)
    if (ignoredAfter.ok) {
      expect(
        (ignoredAfter.data as { gitVisibility: { overall: string } }).gitVisibility.overall,
      ).toBe("uncommitted")
    }

    // migrate & rollback
    await writeFile(
      join(home, "config.json"),
      JSON.stringify({ defaultsVersion: 16, gateMode: "verify-only", theme: "dark" }),
    )
    const dryMig = await factoryCmd(ctx, ["migrate", "--dry-run"])
    expect(dryMig.ok).toBe(true)
    const mig = await factoryCmd(ctx, ["migrate"])
    expect(mig.ok).toBe(true)
    expect(JSON.parse(await readFile(join(home, "config.json"), "utf8")).defaultsVersion).toBe(17)
    const status = await factoryCmd(ctx, ["migrate", "--status"])
    expect(status.ok).toBe(true)
    const rolled = await factoryCmd(ctx, ["migrate", "--rollback"])
    expect(rolled.ok).toBe(true)
    expect(JSON.parse(await readFile(join(home, "config.json"), "utf8")).defaultsVersion).toBe(16)
    expect(root.length).toBeGreaterThan(0)
  })

  test("no factory or component command grants consent", async () => {
    const { ctx } = await setupRepo()
    for (const sub of ["consent", "grant", "trust"]) {
      expect((await factoryCmd(ctx, [sub])).ok).toBe(false)
      expect((await componentCmd(ctx, [sub])).ok).toBe(false)
    }
  })

  test("maps Ajv errors to YAML CST lines with actionable fix_hints, validates shipped standard path, echoes components, and avoids noisy gitignore patch", async () => {
    const root = await mkdtemp(join(tmpdir(), "ql-fcli-dx-repo-"))
    const home = await mkdtemp(join(tmpdir(), "ql-fcli-dx-home-"))
    tempDirs.push(root, home)
    await runGit(root, ["init", "-b", "main"])
    await runGit(root, ["config", "user.email", "test@qualitylayer.dev"])
    await runGit(root, ["config", "user.name", "Test"])
    await writeFile(join(root, "README.md"), "# fresh repo without .gitignore\n")
    await runGit(root, ["add", "."])
    await runGit(root, ["commit", "-m", "init"])
    const ctx = realCtx({ cwd: root, env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home } })

    // 1. Fresh repo with NO .gitignore rule blocking .qualitylayer/ must NOT emit noisy suggestedGitignorePatch
    const initClean = await factoryCmd(ctx, ["init", "team-clean", "--mode", "overlay"])
    expect(initClean.ok).toBe(true)
    if (initClean.ok) {
      const vis = (
        initClean.data as { gitVisibility: { overall: string; suggestedGitignorePatch?: string } }
      ).gitVisibility
      expect(vis.overall).toBe("uncommitted")
      expect(vis.suggestedGitignorePatch).toBeUndefined()
    }

    // 2. Wire a local component and confirm `factory validate` echoes `components: [...]`
    expect((await componentCmd(ctx, ["init", "rollout-notes", "--kind", "plan-block"])).ok).toBe(
      true,
    )
    expect(
      (
        await componentCmd(ctx, [
          "use",
          "rollout-notes",
          "--factory",
          "team-clean",
          "--after",
          "approach",
        ])
      ).ok,
    ).toBe(true)
    const validatedWired = await factoryCmd(ctx, ["validate", "team-clean"])
    expect(validatedWired.ok).toBe(true)
    if (validatedWired.ok) {
      expect((validatedWired.data as { components: string[] }).components).toContain(
        "local/rollout-notes",
      )
      expect(validatedWired.terminalText).toContain("local/rollout-notes")
    }

    // 3. Shipped built-in path `factory/blueprints/standard` validates cleanly
    const shippedStandardPath = resolve(import.meta.dir, "../../../factory/blueprints/standard")
    const shippedValid = await factoryCmd(ctx, ["validate", shippedStandardPath])
    expect(shippedValid.ok).toBe(true)
    if (shippedValid.ok) {
      expect((shippedValid.data as { factoryId: string }).factoryId).toBe("ql/standard")
    }

    // 4. User repo folder `.qualitylayer/factories/standard` STILL refuses ql.reserved-name with actionable hint
    const badReservedDir = join(root, ".qualitylayer/factories/standard")
    await mkdir(badReservedDir, { recursive: true })
    await writeFile(
      join(badReservedDir, "factory.yaml"),
      `schemaVersion: "0.2.0"\nname: Illegal Standard\nblueprint:\n  extends: ql/standard\n`,
    )
    const reservedRes = await factoryCmd(ctx, ["validate", badReservedDir])
    expect(reservedRes.ok).toBe(false)
    if (!reservedRes.ok && reservedRes.error.code === "validation_failed") {
      const errEntry = reservedRes.error.errors.find((e) => e.rule === "ql.reserved-name")
      expect(errEntry).toBeDefined()
      expect(errEntry?.fix_hint).toContain("ql/standard")
    }

    // 5. Ajv schema errors map to exact YAML CST lines (NOT line 1) with specific actionable fix_hints
    const badFactoryDir = join(root, ".qualitylayer/factories/broken-cst")
    await mkdir(join(badFactoryDir, "workers/lead"), { recursive: true })
    await writeFile(
      join(badFactoryDir, "workers/lead/worker.md"),
      [
        "---",
        "displayName: Lead",
        "workerRole: foreman",
        "x-qualitylayer:",
        "  uses: builder",
        "  permission:",
        "    max: bypass",
        "---",
        "Lead prompt.",
      ].join("\n"),
    )
    await writeFile(
      join(badFactoryDir, "factory.yaml"),
      [
        'schemaVersion: "0.2.0"',
        "name: Broken CST",
        "repositories: []",
        "blueprint:",
        "  worker: lead",
        "  start: plan",
        "  stages:",
        "    plan:",
        "      displayName: Plan",
        "      to: end",
        "      x-qualitylayer:",
        "        surface: plan",
        "x-qualitylayer:",
        "  profile: 1",
        "  pr:",
        "    autoPublish: true",
      ].join("\n"),
    )
    const brokenRes = await factoryCmd(ctx, ["validate", "broken-cst"])
    expect(brokenRes.ok).toBe(false)
    if (!brokenRes.ok && brokenRes.error.code === "validation_failed") {
      const startErr = brokenRes.error.errors.find((e) => e.message.includes("/blueprint/start"))
      expect(startErr?.line).toBe(6)
      expect(startErr?.fix_hint).toContain("start: { to:")

      const autoPubErr = brokenRes.error.errors.find((e) => e.message.includes("autoPublish"))
      expect(autoPubErr?.line).toBe(16)
      expect(autoPubErr?.fix_hint).toContain("publish gate")

      const bypassErr = brokenRes.error.errors.find((e) => e.message.includes("/permission/max"))
      expect(bypassErr?.line).toBe(7)
      expect(bypassErr?.fix_hint).toContain("bypass")
    }

    // 6. `factory validate` reports the errors of a benchmark suite too.
    const badBenchDir = join(root, ".qualitylayer/factories/team-clean/benchmarks/smoke")
    await mkdir(join(badBenchDir, "tasks"), { recursive: true })
    await writeFile(join(badBenchDir, "suite.yaml"), "unknownKey: true\n")
    await writeFile(join(badBenchDir, "tasks/t1.yaml"), "badField: 123\n")
    const badBenchRes = await factoryCmd(ctx, ["validate", "team-clean"])
    expect(badBenchRes.ok).toBe(false)
    if (!badBenchRes.ok && badBenchRes.error.code === "validation_failed") {
      expect(badBenchRes.error.errors.length).toBeGreaterThan(0)
      expect(
        badBenchRes.error.errors.some(
          (e) => e.rule.includes("benchmark-suite") || e.rule.includes("benchmark-task"),
        ),
      ).toBe(true)
    }
  })
})
