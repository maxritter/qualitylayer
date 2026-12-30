import { afterEach, describe, expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  SCANNER_OF,
  type ScanFinding,
  scanChanges,
} from "../../src/core/code-quality/scanners/scan.ts"
import type { ReadCheckOutputInput } from "../../src/core/factory/components/check-record.ts"
import { readCheckOutput } from "../../src/core/factory/components/result.ts"
import { configureAgents } from "../../src/core/install/agent-settings.ts"
import { shipBlockers } from "../../src/core/review/summary.ts"
import {
  foldReview,
  type ReviewEvent,
  fromWire as reviewFromWire,
} from "../../src/core/review/threads.ts"
import { manualCommands } from "../../src/core/ship/pull-request.ts"
import type { Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "ql-security-"))
  roots.push(root)
  const repo = join(root, "repo"),
    home = join(root, "home"),
    dir = join(repo, "docs", "plans", "task")
  await mkdir(dir, { recursive: true })
  await mkdir(home)
  const ctx = realCtx({
    cwd: repo,
    env: { HOME: home, PATH: "", QUALITYLAYER_HOME: join(home, ".qualitylayer") },
  })
  const task = {
    repoRoot: repo,
    dir,
    runtimeDir: join(ctx.home, "tasks", "task"),
    frame: "01-plan.md",
    stage: "verify",
    slug: "task",
    title: "Task",
    type: "feature",
    overrides: [],
  } as unknown as Task
  await mkdir(task.runtimeDir, { recursive: true })
  return { root, repo, home, dir, ctx, task }
}

describe("security boundaries", () => {
  test("copyable commands pass malicious title and branch literally through a POSIX shell", async () => {
    const f = await fixture()
    for (const value of [
      "$(touch sentinel)",
      "`touch sentinel`",
      "a' ; touch sentinel; #",
      'line\n$HOME\\"quoted',
    ]) {
      const commands = manualCommands({ title: value }, value, {
        gh: true,
        descriptionFile: value,
        compare: null,
      })
      const script = `git() { printf '%s\\0' "$@"; }; gh() { printf '%s\\0' "$@"; }; ${commands.join("\n")}`
      const child = Bun.spawn(["/bin/sh", "-c", script], {
        cwd: f.root,
        env: { HOME: f.home, PATH: "/usr/bin:/bin" },
        stdout: "pipe",
        stderr: "pipe",
      })
      const output = await new Response(child.stdout).text()
      expect(await child.exited).toBe(0)
      expect(output.split("\0").filter(Boolean)).toEqual([
        "push",
        "-u",
        "origin",
        "--",
        value,
        "pr",
        "create",
        "--title",
        value,
        "--body-file",
        value,
      ])
      expect(await f.ctx.fs.exists(join(f.root, "sentinel"))).toBe(false)
    }
  })

  test("a serious finding behind 250 small ones still fails its check, and is the first one shown", async () => {
    const { repo } = await fixture()
    await writeFile(join(repo, "a.ts"), "a\n")
    const rows = Array.from({ length: 251 }, (_, at) => ({ at, high: at === 250 }))
    const base: Omit<ReadCheckOutputInput, "format" | "output"> = {
      stepId: "scan",
      component: null,
      componentDigest: null,
      point: "suite",
      exitCode: 0,
      candidateDigest: "code",
      timedOut: false,
      outputExceeded: false,
      elapsedMs: 1,
      root: repo,
      defaultClassification: "unambiguous",
      failOn: "high",
    }
    const json = {
      status: "passed",
      summary: "Scanned",
      durationMs: 1,
      findings: rows.map(({ at, high }) => ({
        id: `f${at}`,
        file: "a.ts",
        line: at + 1,
        severity: high ? "high" : "low",
        classification: "unambiguous",
        message: "m",
      })),
    }
    const results = rows.map(({ at, high }) => ({
      ruleId: "r",
      level: high ? "error" : "note",
      message: { text: "m" },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: "a.ts" },
            region: { startLine: at + 1 },
          },
        },
      ],
    }))
    const sarif = { version: "2.1.0", runs: [{ tool: { driver: { name: "x" } }, results }] }
    for (const [format, output] of [
      ["ql-check-result/v1", json],
      ["sarif-2.1.0", sarif],
    ] as const) {
      const read = readCheckOutput({ ...base, format, output: JSON.stringify(output) })
      expect(read, format).toMatchObject({ outcome: "failed", findingsDropped: 1 })
      expect(read.findings[0], format).toMatchObject({ severity: "high", startLine: 251 })
      if (format === "sarif-2.1.0") expect(read.reason).toContain("Found 1 SARIF finding")
    }
  })

  test("a guest with a teammate's name cannot vote, ask for rereview, settle threads or block shipping", () => {
    const team: ReviewEvent = {
      id: "1",
      by: "Ben",
      at: 1,
      src: "team",
      t: "verdict",
      state: "approved",
    }
    const guest: ReviewEvent = { ...team, id: "2", at: 2, src: "link", state: "changes" }
    const events: ReviewEvent[] = [
      team,
      guest,
      { ...guest, t: "rereview", to: "Ben" },
      {
        ...guest,
        t: "thread",
        thread: "guest",
        anchor: { kind: "plan", id: "T1" },
        text: "Advice",
      },
    ]
    const state = foldReview(events)
    expect(state.reviewers.filter((p) => p.role === "team")).toEqual([
      { name: "Ben", role: "team", state: "approved", at: 1 },
    ])
    expect(shipBlockers(state)).toEqual([])
    for (const t of ["rereview", "decision", "resolve", "reopen"]) {
      expect(
        reviewFromWire({
          id: "x",
          doc: "review",
          source: "link",
          author: "Ben",
          quote: JSON.stringify({ t, to: "Ben", thread: "t1", o: 1 }),
          remark: "Attack",
          created: 3,
        }),
      ).toBeNull()
    }
    const advice = reviewFromWire({
      id: "x",
      doc: "review",
      source: "link",
      author: "Ben",
      quote: '{"t":"verdict","state":"changes","o":1}',
      remark: "Advice",
      created: 3,
    })
    expect(advice?.src).toBe("link")
    const collision = foldReview([
      {
        ...guest,
        t: "thread",
        thread: "collision",
        anchor: { kind: "plan", id: "T1" },
        text: "Advice",
      },
      {
        ...team,
        at: 3,
        t: "thread",
        thread: "collision",
        anchor: { kind: "plan", id: "T1" },
        text: "Required team review",
      },
    ])
    expect(collision.threads.map((t) => [t.id, t.src])).toEqual([
      ["link:collision", "link"],
      ["collision", "team"],
    ])
    expect(shipBlockers(collision)).toContain("1 open thread")
  })

  test("a scan counts what the change wrote; what was there before is named, and counted when nobody can tell", async () => {
    const f = await fixture()
    const ctx = realCtx({ cwd: f.repo, env: { ...process.env, QUALITYLAYER_HOME: f.ctx.home } })
    const git = async (...args: string[]) => {
      const run = await ctx.git.run(f.repo, ["-c", "user.name=t", "-c", "user.email=t@t", ...args])
      expect(run.stderr).toBe("")
    }
    const put = (file: string, ...lines: string[]) =>
      writeFile(join(f.repo, file), `${lines.join("\n")}\n`)
    // A secret is a line `pw=…`; `run(dir)` is unsafe while the file takes `dir` from a request.
    const found = async (root: string, argv: readonly string[]) => {
      const rows: { file: string; line: number }[] = []
      for (const file of argv.filter((arg) => arg.startsWith("./"))) {
        const text = await readFile(join(root, file), "utf8")
        const unsafe = argv.includes("--taint-intrafile") ? text.includes("dir=request") : true
        text.split("\n").forEach((row, i) => {
          if (unsafe && /^(?:pw=|run\(dir\))/.test(row)) rows.push({ file, line: i + 1 })
        })
      }
      return rows
    }
    const scan = async (kind: "secrets" | "code", since: string | null, ...files: string[]) => {
      const [result] = await scanChanges(ctx, f.repo, files, {
        only: [kind],
        since,
        binaries: { [SCANNER_OF[kind]]: process.execPath },
        run: async (argv, { cwd }) => {
          const rows = await found(cwd, argv)
          const uri = ({ file, line }: { file: string; line: number }) => ({
            ruleId: "secret",
            message: { text: "found" },
            locations: [
              {
                physicalLocation: { artifactLocation: { uri: file }, region: { startLine: line } },
              },
            ],
          })
          const sarif = { runs: [{ tool: { driver: { name: "x" } }, results: rows.map(uri) }] }
          const json = rows.map(({ file, line }) => ({
            check_id: "ql.shell",
            path: file,
            start: { line },
          }))
          const report = kind === "code" ? { results: json } : { version: "2.1.0", ...sarif }
          return { exitCode: 0, stdout: JSON.stringify(report), stderr: "", elapsedMs: 1 }
        },
      })
      const at = (rows: ScanFinding[] = []) => rows.map(({ path, line }) => `${path}:${line}`)
      return { new: at(result?.findings), before: at(result?.before), state: result?.state }
    }
    await git("init", "--quiet", "-b", "main")
    await put("a.py", "one", "pw=old", "two")
    await put("b.js", "dir=fixed", "run(dir)", "end")
    await git("add", "a.py", "b.js")
    await git("commit", "--quiet", "-m", "base")
    await git("tag", "base")

    await put("a.py", "zero", "one", "pw=old", "2")
    const old = { new: [], before: ["a.py:3"], state: "findings" as const }
    expect(await scan("secrets", null, "a.py")).toEqual(old)
    await git("commit", "--quiet", "-am", "a line beside it")
    expect(await scan("secrets", "base", "a.py")).toEqual(old)
    // Moved, a second copy, an altered one, and files the base does not have.
    await put("a.py", "pw=old", "one", "two", "pw=old", "pw=new")
    await put("c.py", "pw=old")
    expect(await scan("secrets", "base", "a.py", "c.py")).toEqual({
      new: ["a.py:4", "a.py:5", "c.py:1"],
      before: ["a.py:1"],
      state: "findings",
    })
    expect((await scan("secrets", "no-such-base", "a.py")).before).toEqual([])
    // The line itself is as it was, and unsafe only since the change.
    await put("b.js", "dir=request", "run(dir)", "end")
    expect(await scan("code", null, "b.js")).toMatchObject({ new: ["b.js:2"], before: [] })
    await git("commit", "--quiet", "-am", "unsafe")
    await put("b.js", "dir=request", "", "run(dir)", "END")
    expect(await scan("code", null, "b.js")).toMatchObject({ new: [], before: ["b.js:3"] })
  })

  test("agent backup files stay private under a permissive umask, including an existing backup directory", async () => {
    const f = await fixture(),
      file = join(f.home, ".claude", "settings.json"),
      backup = join(f.ctx.home, "backup")
    await mkdir(join(f.home, ".claude"))
    await mkdir(backup, { recursive: true })
    await chmod(backup, 0o755)
    await writeFile(file, '{"env":{"SECRET":"sentinel"}}', { mode: 0o600 })
    const previous = process.umask(0)
    try {
      await configureAgents(f.ctx)
    } finally {
      process.umask(previous)
    }
    const saved = await f.ctx.fs.readdir(backup)
    expect(saved).toHaveLength(1)
    expect((await stat(backup)).mode & 0o777).toBe(0o700)
    expect((await stat(join(backup, saved[0] as string))).mode & 0o777).toBe(0o600)
    expect(await readFile(join(backup, saved[0] as string), "utf8")).toBe(
      '{"env":{"SECRET":"sentinel"}}',
    )
  })
})
