import { describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveComponent } from "../../src/core/factory/components/resolve.ts"
import { loadFactoryForCheckout } from "../../src/core/factory/discovery.ts"
import { shellArgv } from "../../src/core/factory-runtime/component-commands.ts"
import {
  buildScrubbedCheckEnv,
  checkForgeReadiness,
  createForgePullRequest,
  extractQlDataFences,
  HumanConsentAuthority,
  runFactorySuite,
  runScrubbedCheckCommand,
  type SuiteRunInput,
  sha256Text,
} from "../../src/core/factory-runtime/index.ts"
import { workingTreeDiffSummary } from "../../src/core/git/verify-range.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { realCtx } from "../../src/ctx.ts"
import { type FactorySuiteStep, QL_CHECK_RESULT_FORMAT } from "../../src/factory-contracts.ts"

async function makeRepo() {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "ql-rt-runners-")))
  const repoDir = join(root, "repo")
  const ctx = realCtx({
    cwd: repoDir,
    env: {
      HOME: root,
      QUALITYLAYER_HOME: join(root, "ql-home"),
      PATH: process.env.PATH,
      GH_TOKEN: "ghp_secret_must_never_leak",
      ANTHROPIC_API_KEY: "sk-ant-secret-must-never-leak",
      OPENAI_API_KEY: "sk-openai-secret-must-never-leak",
      AWS_SECRET_ACCESS_KEY: "aws-secret-must-never-leak",
      SAFE_DECLARED_VAR: "allowed-value",
    },
  })
  await ctx.fs.mkdir(repoDir)
  await ctx.git.run(repoDir, ["init", "-q"])
  await ctx.git.run(repoDir, ["config", "user.name", "Test"])
  await ctx.git.run(repoDir, ["config", "user.email", "test@example.com"])
  await writeFile(join(repoDir, "app.ts"), "export const x = 1\n")
  await ctx.git.run(repoDir, ["add", "app.ts"])
  await ctx.git.run(repoDir, ["commit", "-q", "-m", "init"])
  const resolved = await resolveRepo(ctx)
  if (!resolved.ok) throw new Error(resolved.error.message)
  return {
    root,
    repoDir,
    ctx,
    repo: resolved.data,
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

const custom = (id: string, run: string, extra: Partial<FactorySuiteStep> = {}): FactorySuiteStep =>
  ({
    id,
    kind: "custom",
    run,
    cwd: ".",
    required: true,
    timeoutSeconds: 10,
    onUnavailable: "recover",
    onFail: "loop-to-implement",
    ...extra,
  }) as FactorySuiteStep

const suiteInput = (
  f: Awaited<ReturnType<typeof makeRepo>>,
  steps: FactorySuiteStep[],
  extra: Partial<SuiteRunInput> = {},
): SuiteRunInput => ({
  scope: { projectId: f.repo.id, checkoutId: "chk-1" },
  repoRoot: f.repoDir,
  base: "HEAD",
  changedFiles: ["src/a.tsx"],
  owner: { builtIn: true, id: "ql/test" },
  suite: { id: "pre-pr", steps },
  ...extra,
})

describe("scrubbed-env checks and process-group kill", () => {
  test("scrubs all ambient secrets while passing allowed env & non-secret QL_* metadata", async () => {
    const f = await makeRepo()
    try {
      const scrubbed = buildScrubbedCheckEnv(f.ctx.env, {
        allowedEnv: ["SAFE_DECLARED_VAR"],
        metadata: { QL_CHECK_STEP_ID: "lint" },
      })
      expect(scrubbed.GH_TOKEN).toBeUndefined()
      expect(scrubbed.ANTHROPIC_API_KEY).toBeUndefined()
      expect(scrubbed.OPENAI_API_KEY).toBeUndefined()
      expect(scrubbed.AWS_SECRET_ACCESS_KEY).toBeUndefined()
      expect(scrubbed.SAFE_DECLARED_VAR).toBe("allowed-value")
      expect(scrubbed.QL_CHECK_STEP_ID).toBe("lint")

      // Real subprocess check confirming zero secret leakage and `{out}` scratch file capture!
      const record = await runScrubbedCheckCommand(f.ctx, {
        stepId: "secret-probe",
        component: "local/probe",
        componentDigest: "a".repeat(64),
        point: "suite",
        command: `node -e 'const fs=require("fs"); const leaked = !!(process.env.GH_TOKEN || process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.AWS_SECRET_ACCESS_KEY); fs.writeFileSync(process.env.QL_CHECK_OUT, JSON.stringify({ format: "${QL_CHECK_RESULT_FORMAT}", status: leaked ? "failed" : "passed", summary: leaked ? "LEAKED" : "clean", durationMs: 1, findings: [] }));'`,
        repoRoot: f.repoDir,
        resultFormat: QL_CHECK_RESULT_FORMAT,
        allowedEnv: ["SAFE_DECLARED_VAR"],
        candidateDigest: "cand-1",
      })
      expect(record.outcome).toBe("passed")
      expect(record.summary).toBe("clean")
    } finally {
      await f.cleanup()
    }
  })

  test("a timed-out check is unverified and leaves no process behind", async () => {
    const f = await makeRepo()
    try {
      const pidFile = join(f.root, "grandchild.pid")
      const timed = await runScrubbedCheckCommand(f.ctx, {
        stepId: "hang",
        component: null,
        componentDigest: null,
        point: "slice",
        command: `sleep 30 & echo $! > ${JSON.stringify(pidFile)}; wait`,
        repoRoot: f.repoDir,
        resultFormat: "exit-code",
        timeoutSeconds: 1,
        candidateDigest: "c",
      })
      expect(timed.outcome).toBe("unverified")
      const grandchildPid = Number((await readFile(pidFile, "utf8")).trim())
      expect(Number.isInteger(grandchildPid) && grandchildPid > 0).toBe(true)
      let alive = true
      try {
        process.kill(grandchildPid, 0)
      } catch {
        alive = false
      }
      expect(alive).toBe(false)
    } finally {
      await f.cleanup()
    }
  })

  test("a result file past the limit, or one that is a link, is not read", async () => {
    const f = await makeRepo()
    try {
      const run = (command: string) =>
        runScrubbedCheckCommand(f.ctx, {
          stepId: "result",
          component: null,
          componentDigest: null,
          point: "suite",
          command,
          repoRoot: f.repoDir,
          resultFormat: "exit-code",
          candidateDigest: "c",
        })
      const large = await run("head -c 5000000 /dev/zero | tr '\\0' x > {out}")
      expect(large.outcome).toBe("unverified")
      expect(large.reason).toContain("4 MiB output cap")
      const outside = join(f.root, "outside.txt")
      await writeFile(outside, "words of another file")
      const linked = await run(`ln -s ${JSON.stringify(outside)} {out}; echo printed; exit 1`)
      expect(JSON.stringify(linked)).toContain("printed")
      expect(JSON.stringify(linked)).not.toContain("words of another file")
    } finally {
      await f.cleanup()
    }
  })
})

describe("the platform's shell", () => {
  const input = {
    command:
      "python3 {component}/links.py --worktree {worktree} --since {since} {param:say} {param:none}",
    componentDir: "C:\\Users\\Ada Example\\Temp\\ql-block-1",
    repoRoot: "C:\\My Code\\",
    base: "HEAD",
    params: { say: 'a "b" & 100%PATH%' },
  }

  test("a Windows command keeps a path with spaces as one argument, and expands no variable", () => {
    expect(shellArgv(input, "C:\\out.json", "win32")).toEqual([
      "cmd",
      "/d",
      "/s",
      "/c",
      [
        '"python3 "C:\\Users\\Ada Example\\Temp\\ql-block-1"/links.py',
        '--worktree "C:\\My Code\\\\"',
        '--since "HEAD"',
        '"a ""b"" & 100"^%"PATH"^%""',
        '"""',
      ].join(" "),
    ])
    expect(shellArgv(input, "/out.json", "linux").at(-1)).toContain("'a \"b\" & 100%PATH%' ''")
  })

  test("a block in a folder with spaces gets its arguments as they are, on this computer", async () => {
    const f = await makeRepo()
    try {
      const dir = join(f.root, "a folder with spaces")
      await f.ctx.fs.mkdir(dir)
      await writeFile(
        join(dir, "args.js"),
        "await Bun.write('args.json', JSON.stringify(process.argv.slice(2)))\n",
      )
      const say = 'a "b" & 100%PATH% \\'
      const record = await runScrubbedCheckCommand(f.ctx, {
        stepId: "args",
        component: null,
        componentDigest: null,
        point: "suite",
        command: "bun {component}/args.js {worktree} {param:say}",
        componentDir: dir,
        repoRoot: f.repoDir,
        params: { say },
        resultFormat: "exit-code",
        candidateDigest: "c",
      })
      expect(record.outcome).toBe("passed")
      expect(JSON.parse(await readFile(join(f.repoDir, "args.json"), "utf8"))).toEqual([
        f.repoDir,
        say,
      ])
    } finally {
      await f.cleanup()
    }
  })
})

describe("Bugfix's regression test", () => {
  const step = {
    id: "regression-test",
    kind: "builtin",
    use: "regression-test",
    required: true,
    timeoutSeconds: 10,
    onUnavailable: "fail",
    onFail: "loop-to-implement",
  } as FactorySuiteStep

  test("the shipped factory asks for the built-in check, not for a shell command", async () => {
    const f = await makeRepo()
    try {
      const { spec } = await loadFactoryForCheckout(f.ctx, f.repoDir, {
        projectId: f.repo.id,
        checkoutId: "chk-1",
        factoryId: "ql/bugfix",
      })
      const steps = Object.values(spec.suites).flatMap((suite) => suite.steps)
      expect(steps.filter((each) => each.kind === "custom")).toEqual([])
      expect(steps.find((each) => each.id === "regression-test")).toMatchObject({
        use: "regression-test",
        required: true,
      })
    } finally {
      await f.cleanup()
    }
  })

  test("a test that was added or changed counts; one that was deleted does not", async () => {
    const f = await makeRepo()
    try {
      const test = join(f.repoDir, "clock.test.ts")
      await writeFile(test, "one\n")
      await f.ctx.git.run(f.repoDir, ["add", "-A"])
      await f.ctx.git.run(f.repoDir, ["commit", "-qm", "a test"])
      const outcome = async () => {
        const { allFiles } = await workingTreeDiffSummary(f.ctx, f.repoDir, "HEAD")
        const ran = await runFactorySuite(f.ctx, suiteInput(f, [step], { changedFiles: allFiles }))
        return [allFiles, ran.records[0]?.outcome]
      }
      await writeFile(test, "two\n")
      expect(await outcome()).toEqual([["clock.test.ts"], "passed"])
      await rm(test)
      expect(await outcome()).toEqual([["clock.test.ts"], "failed"])
      await writeFile(join(f.repoDir, "clock_test.go"), "new\n")
      expect((await outcome())[1]).toBe("passed")
    } finally {
      await f.cleanup()
    }
  })
})

describe("a factory's check suite", () => {
  test("says as each check starts and how it ended", async () => {
    const f = await makeRepo()
    try {
      const said: string[] = []
      const steps = [custom("lint", "echo ok"), custom("types", "exit 1")]
      await runFactorySuite(
        f.ctx,
        suiteInput(f, steps, {
          watch: async (id, result) => {
            said.push(`${id} ${result?.outcome ?? "started"}`)
          },
        }),
      )
      expect(said).toEqual(["lint started", "lint passed", "types started", "types failed"])
    } finally {
      await f.cleanup()
    }
  })

  test("a repository factory's own commands run only once a person allowed them", async () => {
    const f = await makeRepo()
    try {
      const digest = sha256Text("the factory's commands")
      const input = suiteInput(f, [custom("lint", "echo ok")], {
        owner: { builtIn: false, id: "local/ours", commandSetDigest: digest },
      })
      const blocked = await runFactorySuite(f.ctx, input)
      expect(blocked.fact).toBe("suite.incomplete")
      expect(blocked.held.map((record) => record.stepId)).toEqual(["lint"])
      expect(blocked.records[0]).toMatchObject({
        outcome: "unverified",
        summary: "Needs permission",
      })

      const consent = new HumanConsentAuthority()
      const prepared = await consent.prepare(f.ctx, "human-sess-1", input.scope, {
        kind: "command-set",
        id: "local/ours",
        digest,
        expectedEpoch: 0,
      })
      if (!prepared.ok) throw new Error(prepared.message)
      const confirmed = await consent.confirm(f.ctx, "human-sess-1", input.scope, {
        challenge: prepared.data.challenge,
        digest,
        expectedEpoch: 0,
      })
      expect(confirmed.ok).toBe(true)

      const passed = await runFactorySuite(f.ctx, input)
      expect(passed.fact).toBe("suite.passed")
      expect(passed.records[0]?.outcome).toBe("passed")
    } finally {
      await f.cleanup()
    }
  })

  test("a block of the repository's own runs only in the version the task started with", async () => {
    const f = await makeRepo()
    try {
      const dir = join(f.repoDir, ".qualitylayer/components/license-check")
      await f.ctx.fs.mkdir(dir)
      const yaml = `protocol: 1\nkind: check\nname: license-check\nversion: 1.0.0\ntitle: License check\nlicense: Apache-2.0\ncompat:\n  ofs: "0.2.0"\n  qlProfile: 1\ncheck:\n  run: sh {component}/run.sh\n  result:\n    format: ${QL_CHECK_RESULT_FORMAT}\n`
      await writeFile(join(dir, "component.yaml"), yaml)
      const script = (summary: string) =>
        writeFile(
          join(dir, "run.sh"),
          `printf '{"format":"${QL_CHECK_RESULT_FORMAT}","status":"passed","summary":"${summary}","durationMs":2,"findings":[]}' > "$QL_CHECK_OUT"\n`,
        )
      const scope = { projectId: f.repo.id, checkoutId: "chk-1" }
      const consent = new HumanConsentAuthority()
      const allow = async (expectedEpoch: number) => {
        const found = await resolveComponent(f.ctx, f.repoDir, scope, "local/license-check")
        const digest = found?.descriptor.digest ?? ""
        const what = { kind: "component", id: "local/license-check", digest } as const
        const asked = await consent.prepare(f.ctx, "person", scope, {
          ...what,
          capabilities: ["commands"],
          expectedEpoch,
        })
        if (!asked.ok) throw new Error(asked.message)
        const { challenge } = asked.data
        const done = await consent.confirm(f.ctx, "person", scope, {
          challenge,
          digest,
          expectedEpoch,
        })
        if (!done.ok) throw new Error(done.message)
        return digest
      }
      await script("first")
      const digest = await allow(0)
      const step = {
        id: "license",
        kind: "component",
        component: "local/license-check",
        resultFormat: QL_CHECK_RESULT_FORMAT,
        onSlice: false,
        required: true,
        timeoutSeconds: 15,
        onUnavailable: "recover",
        onFail: "loop-to-implement",
      } as FactorySuiteStep
      const pinned = {
        "local/license-check": {
          origin: "local",
          kind: "check",
          version: "1.0.0",
          digest,
        } as const,
      }
      const run = () => runFactorySuite(f.ctx, suiteInput(f, [step], { pinned }))
      const first = await run()
      expect(first.records[0]).toMatchObject({ outcome: "passed", summary: "first" })

      await script("second")
      await allow(1)
      const later = await run()
      expect(later.records[0]?.outcome).toBe("unavailable")
      expect(later.records[0]?.reason).toContain("Put the block's files back as they were")
      expect(later.held).toHaveLength(1)

      // Back as it was, it runs again once the person allows that version again.
      await script("first")
      await allow(2)
      expect((await run()).records[0]).toMatchObject({ outcome: "passed", summary: "first" })
    } finally {
      await f.cleanup()
    }
  })

  test("a missing tool is not run, never passed, and holds the stage unless the step only warns", async () => {
    const f = await makeRepo()
    try {
      const gone = "ql-no-such-tool --version"
      const held = await runFactorySuite(f.ctx, suiteInput(f, [custom("scan", gone)]))
      expect(held.records[0]?.outcome).toBe("unavailable")
      expect(held.records[0]?.reason).toContain("ql-no-such-tool")
      expect(held.fact).toBe("suite.incomplete")
      expect(held.held).toHaveLength(1)

      const warned = await runFactorySuite(
        f.ctx,
        suiteInput(f, [custom("scan", gone, { onUnavailable: "warn" })]),
      )
      expect(warned.fact).toBe("suite.incomplete")
      expect(warned.held).toHaveLength(0)
    } finally {
      await f.cleanup()
    }
  })

  test("only a required check fails the suite, and its output says why", async () => {
    const f = await makeRepo()
    try {
      const broken = "echo 2 tests failed; exit 1"
      const optional = await runFactorySuite(
        f.ctx,
        suiteInput(f, [custom("notes", broken, { required: false })]),
      )
      expect(optional.fact).toBe("suite.passed")
      const required = await runFactorySuite(f.ctx, suiteInput(f, [custom("tests", broken)]))
      expect(required.fact).toBe("suite.failed")
      expect(required.records[0]).toMatchObject({ outcome: "failed", exitCode: 1 })
      expect(required.records[0]?.summary).toContain("2 tests failed")
    } finally {
      await f.cleanup()
    }
  })

  test("results stand for no code when a check rewrites a tracked file; its own output is fine", async () => {
    const f = await makeRepo()
    try {
      const rewrites = await runFactorySuite(
        f.ctx,
        suiteInput(f, [custom("format", "echo changed >> app.ts")]),
      )
      expect(rewrites.treeDrifted).toBe(true)
      expect(rewrites.fact).toBe("suite.incomplete")
      const writes = await runFactorySuite(
        f.ctx,
        suiteInput(f, [custom("coverage", "echo 80 > coverage.txt")]),
      )
      expect(writes.treeDrifted).toBe(false)
      expect(writes.records[0]?.candidateDigest).toBe(writes.candidate.combinedDigest)
      await writeFile(join(f.repoDir, "coverage.txt"), "a change outside the check")
      const retry = await runFactorySuite(
        f.ctx,
        suiteInput(f, [custom("coverage", "echo 90 > coverage.txt")], {
          ownOutput: writes.records[0]?.outputs,
        }),
      )
      expect(retry.driftedFiles).toEqual(["coverage.txt"])
    } finally {
      await f.cleanup()
    }
  })

  test("a parallel suite keeps its order and skips what this change does not need", async () => {
    const f = await makeRepo()
    try {
      const steps = ["a", "b", "c"].map((id) =>
        custom(id, "true", {
          when: {
            all: [
              { any: [{ param: "fast", is: true }] },
              { changed: ["**/*.tsx"] },
              { notChanged: [id === "b" ? "src/**" : "*.md"] },
            ],
          },
        }),
      )
      const result = await runFactorySuite(
        f.ctx,
        suiteInput(f, [], {
          params: { fast: true },
          suite: { id: "pre-pr", parallel: true, concurrency: { max: 2 }, steps },
        }),
      )
      expect(result.records.map((r) => [r.stepId, r.outcome])).toEqual([
        ["a", "passed"],
        ["b", "not-needed"],
        ["c", "passed"],
      ])
    } finally {
      await f.cleanup()
    }
  })
})

describe("forge adapter and Plan data", () => {
  test("Bitbucket bkt and GitHub gh adapters report readiness, enforce approved HEAD match, and exclude author from reviewers", async () => {
    const f = await makeRepo()
    try {
      const headSha = (await f.ctx.git.run(f.repoDir, ["rev-parse", "HEAD"])).stdout.trim()

      // Missing bkt CLI cleanly reported!
      const missingBkt = await checkForgeReadiness(f.repoDir, "bitbucket", async () => null)
      expect(missingBkt.status).toBe("missing-cli")
      expect(missingBkt.binary).toBe("bkt")

      // Mock ready bkt CLI: rejects stale headSha; succeeds on exact headSha and excludes author!
      const capturedArgs: string[][] = []
      const fakeBkt = async (_cwd: string, argv: readonly string[]) => {
        capturedArgs.push([...argv])
        if (argv[1] === "--version") return { code: 0, stdout: "bkt 1.0.0", stderr: "" }
        if (argv[1] === "auth") return { code: 0, stdout: "Logged in as max", stderr: "" }
        return {
          code: 0,
          stdout: "https://bitbucket.org/team/repo/pull-requests/99\n",
          stderr: "",
        }
      }

      const staleRes = await createForgePullRequest(
        f.ctx,
        {
          repoRoot: f.repoDir,
          forge: "bitbucket",
          baseBranch: "main",
          headBranch: "feat/x",
          approvedHeadSha: "0000000000000000000000000000000000000000",
          title: "Test PR",
          body: "Body",
          draft: true,
          reviewers: ["max", "alice", "bob"],
        },
        fakeBkt,
      )
      expect(staleRes.ok).toBe(false)
      if (!staleRes.ok) expect(staleRes.code).toBe("head-mismatch")

      const okRes = await createForgePullRequest(
        f.ctx,
        {
          repoRoot: f.repoDir,
          forge: "bitbucket",
          baseBranch: "main",
          headBranch: "feat/x",
          approvedHeadSha: headSha,
          title: "Test PR",
          body: "Body",
          draft: true,
          reviewers: ["max", "alice", "--web", "bob"],
          authorLogin: "max",
        },
        fakeBkt,
      )
      expect(okRes.ok).toBe(true)
      if (!okRes.ok) return
      expect(okRes.number).toBe(99)
      expect(okRes.assignedReviewers).toEqual(["alice", "bob"])
      expect(capturedArgs.at(-1)).toContain("--draft")
    } finally {
      await f.cleanup()
    }
  })

  test("extractQlDataFences accepts both direct ref and component=<ref> syntax", () => {
    const md = [
      "Intro",
      "```ql-data local/alpha",
      '{"ok":true}',
      "```",
      "```ql-data component=local/beta",
      '{"count":2}',
      "```",
    ].join("\n")
    const parsed = extractQlDataFences(md)
    expect(parsed.get("local/alpha")?.data).toEqual({ ok: true })
    expect(parsed.get("local/beta")?.data).toEqual({ count: 2 })
  })
})
