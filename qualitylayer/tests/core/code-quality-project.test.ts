import { afterEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { dirname, join } from "node:path"
import type { runQuality } from "../../src/core/code-quality/engine.ts"
import { clearsNewFinding } from "../../src/core/code-quality/introduced.ts"
import {
  acknowledgeQuality,
  checkProjectQuality,
  type QualityProjectReport,
  qualityProject,
  qualityStatus,
  setQualityEnabled,
} from "../../src/core/code-quality/project.ts"
import { boundedText, SCAN_BUSY } from "../../src/core/code-quality/project-review.ts"
import type {
  QualityFinding,
  QualityInput,
  QualityResult,
} from "../../src/core/code-quality/types.ts"
import { writeConfig } from "../../src/core/config.ts"
import { QUALITY_PROJECTS_MAX } from "../../src/core/home-caps.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const fixtures: TmpRepo[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.cleanup()
})

const SOURCE = "export function value() { return 1 }\n"
const REASON =
  "The boundary has one deliberate return per supported protocol variant; splitting it would obscure the exhaustive cases."
const finding = (extra: Partial<QualityFinding> = {}): QualityFinding => ({
  id: "native-finding",
  rule: "qlty:function-complexity",
  path: "src/a.ts",
  line: 1,
  endLine: 1,
  startColumn: 1,
  endColumn: 36,
  message: "Function complexity exceeds the configured threshold",
  actual: 21,
  threshold: 18,
  ...extra,
})
const complete = (findings: QualityFinding[] = [finding()]): QualityResult => ({
  status: "complete",
  findings,
  elapsedMs: 1,
  version: "fixture-engine",
})
const checksum = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex")

async function put(repo: TmpRepo, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(repo.repo, path)), { recursive: true })
  await writeFile(join(repo.repo, path), text)
}

async function fixture() {
  const repo = await tmpRepo()
  fixtures.push(repo)
  const binary = join(repo.root, "fake-managed-qlty")
  await writeFile(binary, "fixture binary, never executed")
  await put(repo, "src/a.ts", SOURCE)
  const ctx = realCtx({ cwd: repo.repo, env: repo.env })
  const calls: QualityInput[] = []
  let engine: typeof runQuality = async () => complete()
  const run: typeof runQuality = async (input) => {
    calls.push(input)
    return engine(input)
  }
  const check = (
    paths = ["src/a.ts"],
    options: { mode?: QualityInput["mode"]; limitFiles?: number; all?: boolean } = {},
    world = ctx,
  ) => checkProjectQuality(world, { paths, ...options }, { binary, run })
  return {
    repo,
    ctx,
    binary,
    calls,
    check,
    setEngine: (next: typeof runQuality) => {
      engine = next
    },
  }
}

async function savedReport(ctx: Ctx, mode = "structure") {
  const project = await qualityProject(ctx)
  if (!project) throw new Error("fixture repository was not resolved")
  return { project, path: join(project.folder, `${mode}.json`) }
}

test("captures plaintext in a private Git repository without touching either active index", async () => {
  const f = await fixture()
  await f.repo.git(["add", "src/a.ts"])
  const regularIndex = join(f.repo.repo, ".git", "index")
  const alternateIndex = join(f.repo.root, "ambient-index")
  await copyFile(regularIndex, alternateIndex)
  const sentinelCtx = realCtx({
    cwd: f.repo.repo,
    env: { ...f.repo.env, GIT_INDEX_FILE: alternateIndex },
  })
  await put(f.repo, "sentinel.txt", "must remain staged only in the alternate index\n")
  expect((await sentinelCtx.git.run(f.repo.repo, ["add", "sentinel.txt"])).code).toBe(0)
  const before = [checksum(await readFile(regularIndex)), checksum(await readFile(alternateIndex))]
  const ambient = process.env.GIT_INDEX_FILE
  let snapshot = ""
  try {
    process.env.GIT_INDEX_FILE = alternateIndex
    f.setEngine(async (input) => {
      snapshot = input.root
      expect(input.root).not.toBe(f.repo.repo)
      expect(await readFile(join(input.root, "src/a.ts"), "utf8")).toBe(SOURCE)
      expect(
        (await sentinelCtx.git.run(input.root, ["show", ":src/a.ts"], { childRepository: true }))
          .stdout,
      ).toBe(SOURCE)
      expect(await readFile(join(input.root, ".qlty/qlty.toml"), "utf8")).not.toContain(
        "[[plugin]]",
      )
      return complete()
    })
    const result = await f.check(undefined, undefined, sentinelCtx)
    expect(result.status, result.reason).toBe("complete")
  } finally {
    if (ambient === undefined) delete process.env.GIT_INDEX_FILE
    else process.env.GIT_INDEX_FILE = ambient
  }
  expect([
    checksum(await readFile(regularIndex)),
    checksum(await readFile(alternateIndex)),
  ]).toEqual(before)
  expect(await Bun.file(join(snapshot, "src/a.ts")).exists()).toBe(false)
})

test.skipIf(process.platform === "win32")(
  "uses decrypted working source rather than the Git clean-filter representation",
  async () => {
    const f = await fixture()
    await f.repo.git(["config", "filter.fixture.clean", "printf encrypted-object"])
    await put(f.repo, ".gitattributes", "src/a.ts filter=fixture\n")
    await f.repo.git(["add", ".gitattributes", "src/a.ts"])
    expect(await f.repo.git(["show", ":src/a.ts"])).toBe("encrypted-object")
    f.setEngine(async (input) => {
      expect(await readFile(join(input.root, "src/a.ts"), "utf8")).toBe(SOURCE)
      return complete()
    })
    expect((await f.check()).status).toBe("complete")
  },
)

test("analysis reads frozen source while another session changes the working file", async () => {
  const f = await fixture()
  f.setEngine(async (input) => {
    await put(f.repo, "src/a.ts", SOURCE.replace("return 1", "return 2"))
    expect(await readFile(join(input.root, "src/a.ts"), "utf8")).toBe(SOURCE)
    return complete()
  })
  const first = await f.check()
  expect(first.status).toBe("complete")
  expect(first.sourceHashes?.["src/a.ts"]).toBe(checksum(SOURCE))
  f.setEngine(async () => complete())
  const second = await f.check()
  expect(second.cached).not.toBe(true)
  expect(second.findings[0]?.id).not.toBe(first.findings[0]?.id)
  expect(f.calls).toHaveLength(2)
})

test("honors production, generated, fixture and project exclusions while removing plugin configuration from snapshots", async () => {
  const f = await fixture()
  for (const path of [
    "src/a.test.ts",
    "tests/example.ts",
    "generated/build.ts",
    "node_modules/pkg/index.ts",
    "dist/output.ts",
    "fixtures/service.ts",
    "src/private/internal.ts",
    "src/custom.check.ts",
    "src/a.generated.ts",
  ])
    await put(f.repo, path, SOURCE)
  await put(
    f.repo,
    ".qlty/qlty.toml",
    'config_version = "0"\nexclude_patterns = ["src/private/**", "**/*.generated.ts"]\ntest_patterns = ["**/tests/**", "**/*.test.ts", "**/*.check.ts"]\n[[plugin]]\nname = "eslint"\n[smells.function_complexity]\nthreshold = 18\n',
  )
  f.setEngine(async (input) => {
    expect(input.files).toEqual(["src/a.ts", "src/main.ts"])
    const config = Bun.TOML.parse(
      await readFile(join(input.root, ".qlty/qlty.toml"), "utf8"),
    ) as Record<string, unknown>
    expect(config.plugin).toBeUndefined()
    expect(config.smells).toMatchObject({ function_complexity: { threshold: 18 } })
    for (const excluded of [
      "src/a.test.ts",
      "src/a.generated.ts",
      "src/custom.check.ts",
      "src/private/internal.ts",
      "dist/output.ts",
      "fixtures/service.ts",
    ])
      expect(await Bun.file(join(input.root, excluded)).exists()).toBe(false)
    return complete()
  })
  const result = await f.check(["src", "tests", "generated", "node_modules", "dist", "fixtures"])
  expect(result.status, result.reason).toBe("complete")
})

test("caches unchanged captures, but a previously seen unreviewed finding still needs review", async () => {
  const f = await fixture()
  const first = await f.check()
  expect(first.findings[0]?.state).toBe("new")
  const cached = await f.check()
  expect(cached.cached).toBe(true)
  expect(f.calls).toHaveLength(1)
  await put(f.repo, "src/a.ts", `${SOURCE}\n// unrelated source added after the finding\n`)
  const seen = await f.check()
  expect(f.calls).toHaveLength(2)
  expect(seen.findings[0]?.state).toBe("known")
})

test("a reasoned acknowledgment applies to an unchanged finding, and changed code needs fresh review", async () => {
  const f = await fixture()
  const first = await f.check()
  const id = first.findings[0]?.id
  if (!id) throw new Error("fixture finding is missing")
  await acknowledgeQuality(f.ctx, id, REASON, "false-positive")
  const acknowledged = await f.check()
  expect(acknowledged.findings[0]?.state).toBe("acknowledged")
  expect(acknowledged.findings[0]?.acknowledgment?.reason).toBe(REASON)
  expect(acknowledged.findings[0]?.acknowledgment?.at).toBeGreaterThan(0)
  await put(f.repo, "src/a.ts", SOURCE.replace("return 1", "return 2"))
  const changed = await f.check()
  expect(changed.findings[0]?.id).not.toBe(id)
  expect(changed.findings[0]?.state).not.toBe("acknowledged")
})

test("a changed project policy cannot inherit an acknowledgment from the prior configuration", async () => {
  const f = await fixture()
  await put(
    f.repo,
    ".qlty/qlty.toml",
    'config_version = "0"\n[smells.function_complexity]\nthreshold = 18\n',
  )
  const first = await f.check()
  const id = first.findings[0]?.id
  if (!id) throw new Error("fixture finding is missing")
  await acknowledgeQuality(f.ctx, id, REASON, "false-positive")
  await put(
    f.repo,
    ".qlty/qlty.toml",
    'config_version = "0"\n[smells.function_complexity]\nthreshold = 16\n',
  )
  f.setEngine(async () => complete([finding({ threshold: 16 })]))
  const result = await f.check()
  expect(f.calls).toHaveLength(2)
  expect(result.findings[0]?.state).not.toBe("acknowledged")
})

test("a higher metric does not inherit acceptance when the engine reruns unchanged source", async () => {
  const f = await fixture()
  const first = await f.check()
  const id = first.findings[0]?.id
  if (!id) throw new Error("fixture finding is missing")
  await acknowledgeQuality(f.ctx, id, REASON, "false-positive")
  await writeFile(f.binary, "new fixture binary metadata forces a real rerun")
  f.setEngine(async () => complete([finding({ actual: 25 })]))
  const result = await f.check()
  expect(f.calls).toHaveLength(2)
  expect(result.findings[0]?.actual).toBe(25)
  expect(result.findings[0]?.state).not.toBe("acknowledged")
})

test("an acknowledgment requires review under the current project policy", async () => {
  const f = await fixture()
  await put(
    f.repo,
    ".qlty/qlty.toml",
    'config_version = "0"\n[smells.function_complexity]\nthreshold = 18\n',
  )
  const first = await f.check()
  const id = first.findings[0]?.id
  if (!id) throw new Error("fixture finding is missing")
  await put(
    f.repo,
    ".qlty/qlty.toml",
    'config_version = "0"\n[smells.function_complexity]\nthreshold = 16\n',
  )
  await expect(acknowledgeQuality(f.ctx, id, REASON, "false-positive")).rejects.toThrow()
})

test("acknowledging one repeated occurrence does not accept another identical function", async () => {
  const f = await fixture()
  await put(f.repo, "src/a.ts", `${SOURCE}\n${SOURCE}`)
  f.setEngine(async () =>
    complete([finding(), finding({ id: "other-native", line: 3, endLine: 3 })]),
  )
  const first = await f.check()
  const [one, two] = first.findings
  if (!one || !two) throw new Error("fixture occurrences are missing")
  expect(one.id).not.toBe(two.id)
  await acknowledgeQuality(f.ctx, one.id, REASON, "false-positive")
  const next = await f.check()
  expect(
    next.findings.filter((item) => item.state === "acknowledged").map((item) => item.id),
  ).toEqual([one.id])
})

test("a changed duplicate counterpart invalidates the reviewed relationship", async () => {
  const f = await fixture()
  await put(f.repo, "src/b.ts", SOURCE)
  f.setEngine(async () =>
    complete([
      finding({
        rule: "qlty:identical-code",
        related: [{ path: "src/b.ts", line: 1, endLine: 1 }],
      }),
    ]),
  )
  const first = await f.check(["src/a.ts", "src/b.ts"], { mode: "duplication" })
  const id = first.findings[0]?.id
  if (!id) throw new Error("fixture finding is missing")
  await acknowledgeQuality(f.ctx, id, REASON, "false-positive")
  await put(f.repo, "src/b.ts", SOURCE.replace("return 1", "return 2"))
  const result = await f.check(["src/a.ts", "src/b.ts"], { mode: "duplication" })
  expect(result.findings[0]?.id).not.toBe(id)
  expect(result.findings[0]?.state).not.toBe("acknowledged")
})

test("stale-source findings cannot be acknowledged after the working function changes", async () => {
  const f = await fixture()
  const first = await f.check()
  const id = first.findings[0]?.id
  if (!id) throw new Error("fixture finding is missing")
  await put(f.repo, "src/a.ts", SOURCE.replace("return 1", "return 99"))
  await expect(acknowledgeQuality(f.ctx, id, REASON, "false-positive")).rejects.toThrow()
})

test("acknowledge checks again when the saved report is older than the finding's file", async () => {
  const f = await fixture()
  f.setEngine(async (input) => complete([finding({ path: input.files[0] ?? "src/a.ts" })]))
  const id = (await f.check()).findings[0]?.id
  if (!id) throw new Error("fixture finding is missing")
  const deps = {
    binary: f.binary,
    run: async (input: QualityInput) => complete([finding({ path: input.files[0] ?? "src/a.ts" })]),
  }
  // A later check of another file replaced the saved report: the ID is checked again, then held.
  await put(f.repo, "src/b.ts", SOURCE)
  await f.check(["src/b.ts"])
  await acknowledgeQuality(f.ctx, id, REASON, "false-positive", {
    ...deps,
    changed: async () => ["src/a.ts"],
  })
  // An edit beside the finding leaves its region as reviewed: the fresh check keeps the ID.
  await put(f.repo, "src/a.ts", `${SOURCE}\nexport const other = 2\n`)
  await acknowledgeQuality(f.ctx, id, REASON, "false-positive", deps)
  expect((await f.check()).findings[0]).toMatchObject({ id, state: "acknowledged" })
  // The finding's own code changed: the fresh check reports another ID, so this one is refused.
  await put(f.repo, "src/a.ts", SOURCE.replace("return 1", "return 99"))
  await expect(acknowledgeQuality(f.ctx, id, REASON, "false-positive", deps)).rejects.toThrow(
    "quality check",
  )
})

test("a stale duplicate relationship cannot be acknowledged after its counterpart changes", async () => {
  const f = await fixture()
  await put(f.repo, "src/b.ts", SOURCE)
  f.setEngine(async () =>
    complete([
      finding({
        rule: "qlty:identical-code",
        related: [{ path: "src/b.ts", line: 1, endLine: 1 }],
      }),
    ]),
  )
  const first = await f.check(["src/a.ts", "src/b.ts"], { mode: "duplication" })
  const id = first.findings[0]?.id
  if (!id) throw new Error("fixture finding is missing")
  await put(f.repo, "src/b.ts", SOURCE.replace("return 1", "return 7"))
  await expect(acknowledgeQuality(f.ctx, id, REASON, "false-positive")).rejects.toThrow()
})

test("disabled project checks never invoke the engine and can be re-enabled", async () => {
  const f = await fixture()
  await setQualityEnabled(f.ctx, false)
  expect((await f.check()).status).toBe("disabled")
  expect(f.calls).toHaveLength(0)
  await setQualityEnabled(f.ctx, true)
  expect((await f.check()).status).toBe("complete")
  expect(f.calls).toHaveLength(1)
})

test("status names the secrets scan at the end of a turn only when security scans are Always", async () => {
  const f = await fixture()
  expect((await qualityStatus(f.ctx)).automatic).not.toContain("secrets scan")
  await writeConfig(f.ctx, { securityScans: { mode: "always" } })
  expect((await qualityStatus(f.ctx)).automatic).toContain("secrets scan")
})

test("manual lint requires an enabled project linter and includes test source without caching", async () => {
  const f = await fixture()
  const absent = await f.check(["src/a.ts"], { mode: "lint" })
  expect(absent.status).not.toBe("complete")
  expect(f.calls).toHaveLength(0)
  await put(
    f.repo,
    ".qlty/qlty.toml",
    'config_version = "0"\n[[plugin]]\nname = "eslint"\nenabled = true\n',
  )
  await put(f.repo, "tests/a.test.ts", SOURCE)
  f.setEngine(async (input) => {
    expect(input.root).toBe(f.repo.repo)
    expect(input.files).toEqual(["src/a.ts", "tests/a.test.ts"])
    return complete([finding({ path: "tests/a.test.ts" })])
  })
  expect((await f.check(["src/a.ts", "tests/a.test.ts"], { mode: "lint" })).status).toBe("complete")
  expect((await f.check(["src/a.ts", "tests/a.test.ts"], { mode: "lint" })).status).toBe("complete")
  expect(f.calls).toHaveLength(2)
})

test("manual lint rejects changes made during analysis and retains its last complete report", async () => {
  const f = await fixture()
  await put(f.repo, ".qlty/qlty.toml", 'config_version = "0"\n[[plugin]]\nname = "eslint"\n')
  expect((await f.check(["src/a.ts"], { mode: "lint" })).status).toBe("complete")
  const saved = await savedReport(f.ctx, "lint")
  const before = await readFile(saved.path, "utf8")
  f.setEngine(async () => {
    await put(f.repo, "src/a.ts", SOURCE.replace("return 1", "return 8"))
    return complete()
  })
  const changed = await f.check(["src/a.ts"], { mode: "lint" })
  expect(changed.status).toBe("incomplete")
  expect(changed.reason).toContain("changed during lint")
  expect(await readFile(saved.path, "utf8")).toBe(before)
})

test("manual lint policy changes cannot reuse built-in or legacy acknowledgments", async () => {
  const f = await fixture()
  const policy = (version: string) =>
    `config_version = "0"\n[[plugin]]\nname = "eslint"\nversion = "${version}"\nenabled = true\n`
  await put(f.repo, ".qlty/qlty.toml", policy("8"))
  const structure = await f.check()
  const structureId = structure.findings[0]?.id
  if (!structureId) throw new Error("structure fixture finding is missing")
  await acknowledgeQuality(f.ctx, structureId, REASON, "false-positive")
  const lintA = await f.check(["src/a.ts"], { mode: "lint" })
  const lintFinding = lintA.findings[0]
  if (!lintFinding) throw new Error("lint fixture finding is missing")
  expect(lintFinding.id).not.toBe(structureId)
  expect(lintFinding.state).not.toBe("acknowledged")
  await expect(acknowledgeQuality(f.ctx, lintFinding.id, REASON, "false-positive")).rejects.toThrow(
    "Manual lint",
  )

  const project = await qualityProject(f.ctx)
  if (!project) throw new Error("fixture project is missing")
  const controlsPath = join(project.folder, "controls.json")
  const controls = JSON.parse(await readFile(controlsPath, "utf8"))
  controls.acknowledgments[lintFinding.id] = {
    reason: REASON,
    sourceHash: lintFinding.sourceHash,
    actual: lintFinding.actual,
    at: 1,
  }
  await writeFile(controlsPath, JSON.stringify(controls))
  const legacy = await f.check(["src/a.ts"], { mode: "lint" })
  expect(legacy.findings[0]?.state).not.toBe("acknowledged")
  expect(legacy.findings[0]?.acknowledgment).toBeUndefined()

  await put(f.repo, ".qlty/qlty.toml", policy("9"))
  await expect(acknowledgeQuality(f.ctx, lintFinding.id, REASON, "false-positive")).rejects.toThrow(
    "Manual lint",
  )
  const lintB = await f.check(["src/a.ts"], { mode: "lint" })
  expect(lintB.status).toBe("complete")
  expect(lintB.configurationHash).not.toBe(lintA.configurationHash)
  expect(lintB.findings[0]?.id).not.toBe(lintFinding.id)
  expect(lintB.findings[0]?.state).not.toBe("acknowledged")
  expect(lintB.sourceHashes).toEqual(lintA.sourceHashes)
  expect((await f.check()).findings[0]).toMatchObject({
    id: structureId,
    state: "acknowledged",
  })
})

test("manual lint refuses a policy changed during its run and preserves the last good report", async () => {
  const f = await fixture()
  const policy = 'config_version = "0"\n[[plugin]]\nname = "eslint"\nversion = "8"\n'
  await put(f.repo, ".qlty/qlty.toml", policy)
  expect((await f.check(["src/a.ts"], { mode: "lint" })).status).toBe("complete")
  const saved = await savedReport(f.ctx, "lint")
  const before = await readFile(saved.path, "utf8")
  f.setEngine(async () => {
    await put(f.repo, ".qlty/qlty.toml", policy.replace('version = "8"', 'version = "9"'))
    return complete()
  })
  const changed = await f.check(["src/a.ts"], { mode: "lint" })
  expect(changed.status).toBe("incomplete")
  expect(changed.reason).toContain("policy changed during lint")
  expect(await readFile(saved.path, "utf8")).toBe(before)
})

test("a retained legacy lint report cannot shadow a valid built-in acknowledgment", async () => {
  const f = await fixture()
  await put(f.repo, ".qlty/qlty.toml", 'config_version = "0"\n[[plugin]]\nname = "eslint"\n')
  const structure = await f.check()
  const id = structure.findings[0]?.id
  if (!id) throw new Error("structure fixture finding is missing")
  const saved = await savedReport(f.ctx)
  const legacyLint = JSON.parse(await readFile(saved.path, "utf8"))
  legacyLint.report.mode = "lint"
  const lintPath = join(saved.project.folder, "lint.json")
  const legacyBytes = JSON.stringify(legacyLint)
  await writeFile(lintPath, legacyBytes)

  await expect(acknowledgeQuality(f.ctx, id, REASON, "false-positive")).resolves.toBeUndefined()
  expect((await f.check()).findings[0]).toMatchObject({ id, state: "acknowledged" })
  expect(await readFile(lintPath, "utf8")).toBe(legacyBytes)
  await f.ctx.fs.remove(saved.path)
  await expect(acknowledgeQuality(f.ctx, id, REASON, "false-positive")).rejects.toThrow(
    "Manual lint",
  )
})

test("failed, timed-out and unstable captures preserve the last complete report and remove private inputs", async () => {
  const f = await fixture()
  expect((await f.check()).status).toBe("complete")
  const saved = await savedReport(f.ctx)
  const before = await readFile(saved.path, "utf8")
  for (const status of ["timed_out", "failed", "unavailable"] as const) {
    await put(f.repo, "src/a.ts", `${SOURCE}// retry ${status}\n`)
    f.setEngine(async () => ({ status, findings: [], elapsedMs: 1, reason: "fixture failure" }))
    const result = await f.check()
    expect(result.status).toBe(status)
    expect(await readFile(saved.path, "utf8")).toBe(before)
    expect(
      (await readdir(saved.project.folder)).filter((name) => name.startsWith("inputs-")),
    ).toEqual([])
  }
  const read = f.ctx.fs.readFile
  const changing: Ctx = {
    ...f.ctx,
    fs: {
      ...f.ctx.fs,
      readFile: async (path) => {
        const text = await read(path)
        if (path === join(f.repo.repo, "src/a.ts"))
          await writeFile(path, `${text}// changed during read\n`)
        return text
      },
    },
  }
  const calls = f.calls.length
  const unstable = await f.check(undefined, undefined, changing)
  expect(unstable.status).toBe("incomplete")
  expect(unstable.reason).toContain("changed during capture")
  expect(f.calls).toHaveLength(calls)
  expect(await readFile(saved.path, "utf8")).toBe(before)
})

test("rejects source symlinks and oversized files before launching an engine", async () => {
  const f = await fixture()
  await put(f.repo, "src/large.ts", "x".repeat(2 * 1024 * 1024 + 1))
  const huge = await f.check(["src/large.ts"])
  expect(huge.status).toBe("incomplete")
  expect(huge.reason).toContain("2 MiB")
  expect(f.calls).toHaveLength(0)
  if (process.platform !== "win32") {
    await symlink(join(f.repo.repo, "src/a.ts"), join(f.repo.repo, "src/link.ts"))
    const linked = await f.check(["src/link.ts"])
    expect(linked.status).toBe("incomplete")
    expect(linked.reason).toContain("symbolic link")
    expect(f.calls).toHaveLength(0)
  }
})

test.skipIf(process.platform === "win32")(
  "all uses standard Git exclusions and still validates every explicit link",
  async () => {
    const f = await fixture()
    await f.repo.git(["add", "src/a.ts"])
    await put(f.repo, ".gitignore", "/.venv-develop/\n")
    await put(f.repo, ".git/info/exclude", "/.local/\n")
    await put(f.repo, ".venv-develop/kept.py", "pass\n")
    await f.repo.git(["add", "-f", ".venv-develop/kept.py"])
    await put(f.repo, "fresh.py", "pass\n")
    const outside = join(f.repo.root, "outside.py")
    await writeFile(outside, "must_not_read = True\n")
    const ignored = [".venv-develop/bin/python3", ".local/bin/python3"] as const
    for (const name of ignored) {
      const link = join(f.repo.repo, name)
      await mkdir(dirname(link), { recursive: true })
      await symlink(outside, link)
      expect((await f.ctx.git.run(f.repo.repo, ["check-ignore", "--quiet", "--", name])).code).toBe(
        0,
      )
    }
    const stat = f.ctx.fs.lstat
    if (!stat) throw new Error("Fixture does not expose lstat")
    const facts: string[] = []
    f.ctx.fs.lstat = async (path) => {
      facts.push(path)
      return stat(path)
    }
    const read = f.ctx.fs.readFile
    const readSources: string[] = []
    f.ctx.fs.readFile = async (path) => {
      readSources.push(path)
      return read(path)
    }
    const readdir = f.ctx.fs.readdir
    f.ctx.fs.readdir = async (path) => {
      if (path === f.repo.repo) throw new Error("An all check must use the Git directory inventory")
      return readdir(path)
    }
    f.setEngine(async () => complete([]))
    const all = await f.check(["."], { all: true })
    expect(all.status).toBe("complete")
    expect(all.files).toEqual([
      ".venv-develop/kept.py",
      "fresh.py",
      "scripts/build.ts",
      "src/a.ts",
      "src/main.ts",
    ])
    expect(ignored.some((name) => facts.includes(join(f.repo.repo, name)))).toBe(false)
    expect(facts).not.toContain(join(f.repo.repo, ".local"))
    expect(readSources).not.toContain(outside)
    const explicitLink = await f.check([ignored[0]])
    expect(explicitLink.status).toBe("incomplete")
    expect(explicitLink.reason).toContain("symbolic link")
    expect(f.calls).toHaveLength(1)
  },
)

test.skipIf(process.platform === "win32")(
  "all refuses a tracked path whose directory was replaced by a link",
  async () => {
    const f = await fixture()
    await put(f.repo, "changed/owned.py", "pass\n")
    await f.repo.git(["add", "changed/owned.py"])
    const directory = join(f.repo.repo, "changed")
    const outside = join(f.repo.root, "outside")
    await mkdir(outside)
    await writeFile(join(outside, "owned.py"), "must_not_read = True\n")
    await rm(directory, { recursive: true })
    await symlink(outside, directory)
    const seen: string[] = []
    const lstat = f.ctx.fs.lstat
    if (!lstat) throw new Error("Fixture does not expose lstat")
    f.ctx.fs.lstat = async (path) => {
      seen.push(path)
      return lstat(path)
    }
    const result = await f.check(["."], { all: true })
    expect(result.status).toBe("incomplete")
    expect(result.reason).toContain("symbolic link: changed")
    expect(seen).toContain(directory)
    expect(seen).not.toContain(join(directory, "owned.py"))
    expect(f.calls).toHaveLength(0)
  },
)

test("all preserves the walk limit over its admitted inventory", async () => {
  const f = await fixture()
  const git = f.ctx.git.run
  const inventory = Array.from({ length: 20_001 }, (_, n) => `admitted-${n}.py`).join("\0")
  f.ctx.git.run = async (cwd, args, options) =>
    args[0] === "ls-files" ? { code: 0, stdout: inventory, stderr: "" } : git(cwd, args, options)
  const lstat = f.ctx.fs.lstat
  if (!lstat) throw new Error("Fixture does not expose lstat")
  f.ctx.fs.lstat = async (path) =>
    path.startsWith(join(f.repo.repo, "admitted-")) ? null : lstat(path)
  const result = await f.check(["."], { all: true })
  expect(result.status).toBe("incomplete")
  expect(result.reason).toContain("20000 entries")
  expect(f.calls).toHaveLength(0)
})

test("all admits edited tracked source after a case-only rename", async () => {
  const f = await fixture()
  await put(f.repo, "case-source.py", "original_value = 1\n")
  const old = join(f.repo.repo, "case-source.py")
  const changed = join(f.repo.repo, "Case-source.py")
  const middle = join(f.repo.repo, "temporary-rename.py")
  const caseInsensitive = (await f.ctx.fs.lstat?.(changed))?.kind === "file"
  await f.repo.git(["config", "core.ignorecase", String(caseInsensitive)])
  await f.repo.git(["add", "case-source.py"])
  await f.repo.git(["commit", "-qm", "track the original spelling"])
  await rename(old, middle)
  await rename(middle, changed)
  const updated = "updated_value = 42\n"
  await writeFile(changed, updated)
  f.setEngine(async () => complete([]))
  const selected = await f.check(["."], { all: true })
  const spelling = caseInsensitive ? "case-source.py" : "Case-source.py"
  expect(selected.status).toBe("complete")
  expect(selected.sourceHashes?.[spelling]).toBe(checksum(updated))
})

test("all reports an incomplete check when its Git inventory fails", async () => {
  const f = await fixture()
  const git = f.ctx.git.run
  f.ctx.git.run = async (cwd, args, options) =>
    args[0] === "ls-files"
      ? { code: 125, stdout: "", stderr: "fixture output limit" }
      : git(cwd, args, options)
  const result = await f.check(["."], { all: true })
  expect(result.status).toBe("incomplete")
  expect(result.reason).toContain("Git source inventory")
  expect(f.calls).toHaveLength(0)
})

test("respects a narrow hook file budget without silently truncating its input", async () => {
  const f = await fixture()
  await put(f.repo, "src/b.ts", SOURCE)
  const result = await f.check(["src/a.ts", "src/b.ts"], { limitFiles: 1 })
  expect(result.status).toBe("incomplete")
  expect(result.reason).toContain("1 files")
  expect(f.calls).toHaveLength(0)
})

test("the 2000-file hard limit still applies when a caller requests a larger budget", async () => {
  const f = await fixture()
  await mkdir(join(f.repo.repo, "many"))
  for (let offset = 0; offset < 2001; offset += 50)
    await Promise.all(
      Array.from({ length: Math.min(50, 2001 - offset) }, (_, index) =>
        writeFile(join(f.repo.repo, "many", `${offset + index}.ts`), "export const x = 1\n"),
      ),
    )
  f.setEngine(async () => complete([]))
  for (const limitFiles of [3000, Number.NaN]) {
    const result = await f.check(["many"], { limitFiles })
    expect(result.status).toBe("incomplete")
    if (!Number.isNaN(limitFiles)) expect(result.reason).toContain("2000 files")
    expect(f.calls).toHaveLength(0)
  }
})

test("the aggregate 64 MiB limit prevents analysis even when every file is individually admitted", async () => {
  const f = await fixture()
  await mkdir(join(f.repo.repo, "large"))
  const maximumFile = "x".repeat(2 * 1024 * 1024)
  for (let index = 0; index < 33; index++)
    await writeFile(join(f.repo.repo, "large", `${index}.ts`), index === 32 ? "x" : maximumFile)
  const result = await f.check(["large"])
  expect(result.status).toBe("incomplete")
  expect(result.reason).toContain("64 MiB")
  expect(f.calls).toHaveLength(0)
})

test("a scan lock held by another scan reads as a skip, not an error to act on", async () => {
  const f = await fixture()
  let inner: QualityProjectReport | undefined
  f.setEngine(async () => {
    inner = await f.check()
    return complete()
  })
  const outer = await f.check()
  expect(outer.status).toBe("complete")
  expect(inner).toMatchObject({ status: "incomplete", reason: SCAN_BUSY })
})

test("text for an agent is printable and bounded in bytes, never cutting a character", () => {
  const esc = String.fromCharCode(27)
  const text = boundedText(`needs${esc}review ${"x".repeat(10000)}`)
  expect(text).toStartWith("needs review x")
  expect(text).toHaveLength(1200)
  const unicode = boundedText("🧪".repeat(2000), 1000)
  expect(Buffer.byteLength(unicode)).toBe(1000)
  expect(unicode).not.toContain("�")
})

test("read-only status locates an inactive checkout's complete report folder at the storage limit", async () => {
  const repo = await tmpRepo()
  fixtures.push(repo)
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const known = await qualityProject(ctx)
  if (!known) throw new Error("Missing fixture checkout")
  const base = dirname(known.folder)
  await mkdir(known.folder, { recursive: true })
  await writeFile(
    join(known.folder, "controls.json"),
    JSON.stringify({ schema: 1, enabled: false, acknowledgments: {} }),
  )
  for (let i = 0; i < QUALITY_PROJECTS_MAX - 1; i++)
    await mkdir(join(base, i.toString(16).padStart(24, "0")))
  const other = join(repo.root, "older checkout")
  await repo.git(["worktree", "add", "--detach", other, "HEAD"])
  const outside = realCtx({ env: repo.env, cwd: other })
  await expect(qualityProject(outside)).rejects.toThrow("qualitylayer quality prune --keep")
  expect((await qualityStatus(outside)).reportDirectory).toBeNull()
  expect((await readdir(base)).length).toBe(QUALITY_PROJECTS_MAX)
  const saved = await qualityStatus(ctx)
  expect(saved.reportDirectory).toBe(known.folder)
  expect(saved.enabled).toBe(false)
  const archive = join(repo.root, "archived report")
  await rename(known.folder, archive)
  const next = await qualityProject(outside)
  expect(next?.root).toBe(other)
  expect(await readFile(join(archive, "controls.json"), "utf8")).toContain('"enabled":false')
})

test("shifting a function's start line preserves its finding ID and acknowledgment", async () => {
  const f = await fixture()
  await put(f.repo, "src/a.ts", `${SOURCE}\n${SOURCE}`)
  f.setEngine(async () =>
    complete([finding(), finding({ id: "other-native", line: 3, endLine: 3 })]),
  )
  const first = await f.check()
  const [one, two] = first.findings
  if (!one || !two) throw new Error("fixture occurrences are missing")
  await acknowledgeQuality(f.ctx, one.id, REASON, "false-positive")

  // Shift both identical functions down by 4 lines without editing their bodies.
  await put(f.repo, "src/a.ts", `// 1\n// 2\n// 3\n// 4\n${SOURCE}\n${SOURCE}`)
  f.setEngine(async () =>
    complete([
      finding({ line: 5, endLine: 5 }),
      finding({ id: "other-native", line: 7, endLine: 7 }),
    ]),
  )
  const shifted = await f.check()
  expect(shifted.findings[0]?.id).toBe(one.id)
  expect(shifted.findings[0]?.state).toBe("acknowledged")
  expect(shifted.findings[1]?.id).toBe(two.id)
  expect(shifted.findings[1]?.state).not.toBe("acknowledged")
})

test("quality check baselines pre-existing functions against --since and HEAD on a fresh worktree", async () => {
  const f = await fixture()
  const unchanged = "export function oldFn() { return 1 }\n"
  const added = "export function newFn() { return 2 }\n"
  await put(f.repo, "src/a.ts", unchanged)
  await f.repo.git(["add", "src/a.ts"])
  await f.repo.git(["commit", "-m", "commit pre-existing function"])
  await put(f.repo, "src/a.ts", `${unchanged}${added}`)
  await f.repo.git(["add", "src/a.ts"])
  await f.repo.git(["commit", "-m", "add new function"])

  const realSince = await checkProjectQuality(
    f.ctx,
    { paths: ["src/a.ts"], since: "HEAD~1", mode: "structure" },
    {
      binary: f.binary,
      run: async (input) => {
        const content = await readFile(join(input.root, "src/a.ts"), "utf8")
        const out: QualityFinding[] = [finding({ line: 1, endLine: 1 })]
        if (content.includes("newFn")) out.push(finding({ id: "new-fn", line: 2, endLine: 2 }))
        return complete(out)
      },
    },
  )
  expect(realSince.baseline).toBe("since:HEAD~1")
  expect(realSince.findings.find((item) => item.line === 1)?.state).toBe("known")
  expect(realSince.findings.find((item) => item.line === 2)?.state).toBe("new")
})

test("an acknowledgment says what it is: a misreading, or debt only the person keeps", async () => {
  const f = await fixture()
  const id = (await f.check()).findings[0]?.id
  if (!id) throw new Error("fixture finding is missing")
  await expect(
    acknowledgeQuality(f.ctx, id, "Valid debt; refactor in a later pass", "false-positive"),
  ).rejects.toThrow("Real debt is fixed")
  await acknowledgeQuality(f.ctx, id, REASON, "false-positive")
  const clears = async () => {
    const found = (await f.check()).findings[0]
    if (!found) throw new Error("fixture finding is missing")
    return [found.state, found.acknowledgment?.kind, clearsNewFinding(found)]
  }
  expect(await clears()).toEqual(["acknowledged", "false-positive", true])
  await acknowledgeQuality(f.ctx, id, "Valid debt; Max keeps it", "accepted-debt")
  expect(await clears()).toEqual(["acknowledged", "accepted-debt", true])

  // One stored before kinds existed still marks its old finding, and clears no new one.
  const { project } = await savedReport(f.ctx)
  const path = join(project.folder, "controls.json")
  const controls = JSON.parse(await readFile(path, "utf8"))
  delete controls.acknowledgments[id].kind
  await writeFile(path, JSON.stringify(controls))
  expect(await clears()).toEqual(["acknowledged", undefined, false])
})
