// A task honors its pinned Section B choices: approvals, build session, reviews, scans and Sonar,
// from `task start --param` through the readers Verify and Implement use.
import { afterEach, describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { runTaskScans } from "../../src/core/code-quality/scanners/task-scans.ts"
import { writeConfig } from "../../src/core/config.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { harmonize } from "../../src/core/factory/overlay-defaults.ts"
import { readBuiltinBlueprintFiles } from "../../src/core/factory/standard.ts"
import {
  applyTaskParameters,
  chosenParameters,
  scanKindsOf,
  sonarEnabled,
  taskConfig,
} from "../../src/core/factory/task-settings.ts"
import { validateFactoryFiles } from "../../src/core/factory/validator.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { runFactorySuite } from "../../src/core/factory-runtime/suite-runner.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { loadTask, registerProject } from "../../src/core/task/store.ts"
import { runDeterministicVerify } from "../../src/core/verify-deterministic.ts"
import { realCtx } from "../../src/ctx.ts"
import type { FactorySuiteDef, ResolvedFactoryRun } from "../../src/factory-contracts.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
})

async function fixture(env: Record<string, string> = {}) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "ql-task-settings-")))
  roots.push(root)
  const cwd = join(root, "repo")
  const ctx = realCtx({
    cwd,
    env: {
      HOME: root,
      QUALITYLAYER_HOME: join(root, "home"),
      PATH: process.env.PATH,
      QUALITYLAYER_NO_COCKPIT: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@qualitylayer.dev",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@qualitylayer.dev",
      ...env,
    },
  })
  await ctx.fs.mkdir(cwd)
  await ctx.git.run(cwd, ["init", "-q", "-b", "main"])
  await writeFile(join(cwd, "README.md"), "fixture\n")
  await ctx.git.run(cwd, ["add", "."])
  await ctx.git.run(cwd, ["commit", "-q", "-m", "init"])
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error("no repo")
  await registerProject(ctx, repo.data)
  return { ctx, repo: repo.data, cwd }
}

async function standardSpec() {
  const res = await validateFactoryFiles({
    id: "ql/standard",
    builtIn: true,
    relDir: null,
    rawFiles: readBuiltinBlueprintFiles("standard").files,
  })
  return res.spec
}

function runOf(
  spec: ResolvedFactoryRun["pinnedSpec"],
  factoryId: string,
  parameters: ResolvedFactoryRun["parameters"],
) {
  return { factoryId, parameters, pinnedSpec: spec } as unknown as ResolvedFactoryRun
}

describe("pinned parameters map onto the readers", () => {
  test("Standard's built-in defaults defer to Settings; explicit choices and custom defaults win", async () => {
    const spec = await standardSpec()
    const run = runOf(spec, "ql/standard", {
      securityScans: { value: "auto", origin: "factory" },
      sonar: { value: false, origin: "overlay" },
      independentReview: { value: "always", origin: "launch" },
    })
    expect(chosenParameters(run)).toEqual({ sonar: false, independentReview: "always" })
    const custom = runOf(spec, "team-flow", { securityScans: { value: "off", origin: "factory" } })
    expect(chosenParameters(custom)).toEqual({ securityScans: "off" })
  })

  test("a factory's own build session counts unless this task chose another", async () => {
    const files = readBuiltinBlueprintFiles("delivery").files
    const { spec } = await validateFactoryFiles({
      id: "ql/delivery",
      builtIn: true,
      relDir: null,
      rawFiles: files,
    })
    const delivery = chosenParameters(runOf(spec, "ql/delivery", {}))
    expect(applyTaskParameters(DEFAULT_CONFIG, delivery).planHandover).toBe("fresh")
    const same = { sessionMode: { value: "same", origin: "launch" } } as const
    expect(chosenParameters(runOf(spec, "ql/delivery", same)).sessionMode).toBe("same")
  })

  test("reviews, scans, design, second opinion, session and approvals", () => {
    const c = applyTaskParameters(DEFAULT_CONFIG, {
      independentReview: "off",
      securityScans: "always",
      designReview: "always",
      secondOpinion: "always",
      sessionMode: "fresh",
      planApproval: "skip",
    })
    expect(c.independentReview).toEqual({ enabled: false, mode: "off" })
    expect(c.securityScans).toMatchObject({ enabled: true, mode: "always" })
    expect(c.designReview).toBe("always")
    expect(c.secondOpinion).toMatchObject({ enabled: true, plan: "always", change: "always" })
    expect(c.planHandover).toBe("fresh")
    expect(c.gateMode).toBe("verify-only")
    expect(applyTaskParameters(DEFAULT_CONFIG, { finalApproval: "skip" }).gateMode).toBe(
      "autonomous",
    )
    expect(
      applyTaskParameters(DEFAULT_CONFIG, { secondOpinion: "off" }).secondOpinion.enabled,
    ).toBe(false)
    expect(applyTaskParameters(DEFAULT_CONFIG, {})).toEqual(DEFAULT_CONFIG)
  })

  test("final approval Skip runs end to end: the Plan gate is skipped too", () => {
    expect(harmonize({ finalApproval: "skip" })).toMatchObject({
      planApproval: "skip",
      approvalCadence: "autonomous",
    })
    expect(harmonize({ planApproval: "ask", finalApproval: "skip" }).approvalCadence).toBe(
      "autonomous",
    )
  })

  test("a factory that names its scans runs those; Settings' Always asks for all", async () => {
    const { spec } = await validateFactoryFiles({
      id: "ql/bugfix",
      builtIn: true,
      relDir: null,
      rawFiles: readBuiltinBlueprintFiles("bugfix").files,
    })
    const params = chosenParameters(runOf(spec, "ql/bugfix", {}))
    expect(scanKindsOf(params, "auto")).toEqual(["secrets", "dependencies", "code"])
    expect(scanKindsOf(params, "always")).toBeUndefined()
    // One that names none leaves the scans to Settings.
    const none = { ...spec, suites: {} }
    expect(scanKindsOf(chosenParameters(runOf(none, "team-flow", {})), "auto")).toBeUndefined()
  })

  test("per-scanner toggles and Sonar", () => {
    expect(scanKindsOf({})).toBeUndefined()
    expect(scanKindsOf({ scanSecrets: false, scanWorkflows: false })).toEqual([
      "dependencies",
      "code",
    ])
    expect(sonarEnabled({})).toBe(true)
    expect(sonarEnabled({ sonar: false })).toBe(false)
  })

  test("the spec carries step enabled, session same and parameter stages", async () => {
    const spec = await standardSpec()
    const steps = spec.suites.verify?.steps ?? []
    expect(steps.find((s) => s.id === "betterleaks")?.enabled).toEqual({ param: "scanSecrets" })
    expect(steps.find((s) => s.id === "sonar")?.enabled).toEqual({ param: "sonar" })
    expect(spec.blueprint.stages.implement?.session.start).toEqual({ param: "sessionMode" })
    expect(spec.parameters.scanSecrets).toMatchObject({ stage: "verify", group: "securityScans" })
    expect(spec.parameters.approvalCadence?.supersededBy).toEqual(["planApproval", "finalApproval"])
  })
})

describe("the factory suite runner honors enabled and mode", () => {
  test("a step switched off never runs, says where it is off and holds nothing up", async () => {
    const { ctx, cwd } = await fixture()
    const suite: FactorySuiteDef = {
      id: "verify",
      steps: [
        {
          id: "betterleaks",
          kind: "builtin",
          use: "betterleaks",
          enabled: { param: "scanSecrets" },
          required: true,
          timeoutSeconds: 10,
          onUnavailable: "fail",
          onFail: "evidence-only",
        },
        {
          id: "osv-scanner",
          kind: "builtin",
          use: "osv-scanner",
          mode: { param: "securityScans" },
          required: true,
          timeoutSeconds: 10,
          onUnavailable: "fail",
          onFail: "evidence-only",
        },
        {
          id: "sonar",
          kind: "builtin",
          use: "sonar",
          enabled: false,
          required: true,
          timeoutSeconds: 10,
          onUnavailable: "fail",
          onFail: "evidence-only",
        },
      ],
    }
    const input = {
      scope: { projectId: "p", checkoutId: "c" },
      repoRoot: cwd,
      suite,
      base: "HEAD",
      changedFiles: ["package-lock.json"],
      owner: { builtIn: true, id: "ql/test" },
    }
    const result = await runFactorySuite(ctx, {
      ...input,
      params: { scanSecrets: false, securityScans: "off" },
    })
    expect(result.records.map((r) => r.outcome)).toEqual(["not-needed", "not-needed", "not-needed"])
    expect(result.fact).toBe("suite.passed")
    const words = (records: typeof result.records) =>
      records.map(({ summary, reason }) => `${summary} · ${reason}`)
    const inFile = "Not run · off in the factory's own file"
    expect(words(result.records)).toEqual([inFile, inFile, inFile])
    const chosen = await runFactorySuite(ctx, {
      ...input,
      params: { scanSecrets: false, securityScans: "off" },
      origins: {
        scanSecrets: { value: false, origin: "launch" },
        securityScans: { value: "off", origin: "overlay" },
      },
    })
    expect(words(chosen.records)).toEqual([
      "Not run · off for this task",
      "Not run · off in Settings",
      inFile,
    ])
    // Turned on, the scanners this computer does not have are not run: the suite never reads passed.
    await ctx.fs.writeFile(join(cwd, "package-lock.json"), "{}\n")
    const on = await runFactorySuite(ctx, {
      ...input,
      params: { scanSecrets: true, securityScans: "auto" },
    })
    expect(on.records.map((r) => r.outcome)).toEqual(["unavailable", "unavailable", "not-needed"])
    expect(on.records[0]?.reason).toContain("not installed")
    expect(on.fact).toBe("suite.incomplete")
  })

  test("with scans off in Settings, a scan the factory's own file has on still runs; one Settings decides does not", async () => {
    const { ctx, cwd } = await fixture()
    await writeConfig(ctx, { securityScans: { enabled: false } })
    await writeFile(join(cwd, "widget.ts"), "export const widget = 1\n")
    // Verify made its report under Settings, so it holds no scan.
    const report = await runDeterministicVerify(ctx, { includeQlty: false, includeFormal: false })
    expect(report.security).toEqual([])
    const scan = async (mode: "always" | { param: string } | undefined) => {
      const { records, held } = await runFactorySuite(ctx, {
        scope: { projectId: "p", checkoutId: "c" },
        repoRoot: cwd,
        suite: {
          id: "verify",
          steps: [
            {
              id: "betterleaks",
              kind: "builtin",
              use: "betterleaks",
              ...(mode ? { mode } : {}),
              required: true,
              timeoutSeconds: 10,
              onUnavailable: "recover",
              onFail: "evidence-only",
            },
          ],
        },
        base: "HEAD",
        changedFiles: ["widget.ts"],
        owner: { builtIn: true, id: "acme/own" },
        params: { securityScans: "off" },
        origins: { securityScans: { value: "off", origin: "overlay" } },
        report,
      })
      return { outcome: records[0]?.outcome, reason: records[0]?.reason, held: held.length }
    }
    // The scan itself answers: this computer has no scanner.
    for (const mode of ["always", undefined] as const)
      expect(await scan(mode)).toEqual({
        outcome: "unavailable",
        reason: expect.stringContaining("not installed"),
        held: 1,
      })
    expect(await scan({ param: "securityScans" })).toEqual({
      outcome: "not-needed",
      reason: "off in Settings",
      held: 0,
    })
  })
})

describe("task start --param pins the task's own choices and the readers honor them", () => {
  test("scans, Sonar, reviews and approvals follow the pinned task", async () => {
    const { ctx, repo, cwd } = await fixture()
    const started = await startTaskCmd(ctx, [
      "Add a widget",
      "--param",
      "scanSecrets=false",
      "--param",
      "sonar=false",
      "--param",
      "independentReview=always",
      "--param",
      "finalApproval=skip",
    ])
    expect(started.ok, JSON.stringify(started)).toBe(true)
    const slug = started.ok ? String((started.data as { task: string }).task) : ""
    const task = await loadTask(ctx, repo, slug)
    if (!task) throw new Error("no task")
    const run = await readTaskFactoryRun(ctx, task.runtimeDir)
    expect(run?.parameters.scanSecrets).toEqual({ value: false, origin: "launch" })
    expect(run?.parameters.planApproval?.value).toBe("skip")
    expect(task.gateMode).toBe("autonomous")

    const config = await taskConfig(ctx, task)
    expect(config.independentReview.mode).toBe("always")
    expect(config.gateMode).toBe("autonomous")

    await writeFile(join(cwd, "widget.ts"), "export const widget = 1\n")
    const scans = await runTaskScans(ctx, task)
    expect(scans?.results.map((r) => r.kind).sort()).toEqual(["code", "dependencies", "workflows"])

    const scoped = {
      ...ctx,
      env: { ...ctx.env, get: (k: string) => (k === "QUALITYLAYER_TASK" ? slug : ctx.env.get(k)) },
    }
    const report = await runDeterministicVerify(scoped, {
      includeQlty: false,
      includeFormal: false,
    })
    expect(report.task).toBe(slug)
    expect(report.sonar).toEqual({ status: "skipped", reason: "SonarQube is off for this task." })
    expect(report.security.map((s) => s.kind).sort()).toEqual(["code", "dependencies", "workflows"])
  })

  test("unknown keys, bad values and presets are refused before a task exists", async () => {
    const { ctx } = await fixture()
    for (const pair of [
      "nope=1",
      "securityScans=sometimes",
      "scanSecrets=maybe",
      "designReview=always",
    ]) {
      const refused = await startTaskCmd(ctx, ["Add a widget", "--param", pair])
      expect(refused.ok, pair).toBe(false)
    }
    const preset = await startTaskCmd(ctx, ["Add a widget", "--param", "designReview=always"])
    if (!preset.ok) expect(preset.error.message).toMatch(/preset.*factory defaults set/)
    const chat = await startTaskCmd(ctx, ["Hi", "--type", "chat", "--param", "sonar=false"])
    expect(chat.ok).toBe(false)
  })
})
