import { expect, spyOn, test } from "bun:test"
import * as childProcess from "node:child_process"
import { once } from "node:events"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { installedAgents, readRun, startReview } from "../../src/core/review/cross.ts"
import type { Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { expectPrivateFile } from "../helpers/privateFile.ts"

const running = (child: childProcess.ChildProcess | undefined) =>
  child !== undefined && child.exitCode === null && child.signalCode === null

/** What a worker that never wrote its marker left behind: its state and the tail of its private startup log. */
function startupFailure(
  child: childProcess.ChildProcess | undefined,
  runtimeDir: string,
  started: number,
  waitedMs: number,
): string {
  let log = "no startup log"
  try {
    log = readFileSync(join(runtimeDir, `review-plan-${started}-startup.log`), "utf8")
      .replace(/ql-review-context-[A-Za-z0-9]+/g, "<fixture>")
      .slice(-1500)
  } catch {
    // a worker that never started has no log
  }
  const state =
    child === undefined
      ? "never spawned"
      : `pid ${child.pid}, exit ${child.exitCode}, signal ${child.signalCode}`
  return `the review worker wrote no marker after ${waitedMs} ms; worker: ${state}; startup log: ${log}`
}

for (const failure of ["stderr", "stdout", "missing"] as const) {
  const missing = failure === "missing"
  test(
    missing
      ? "a detached reviewer spawn failure is recorded without an unhandled error"
      : `an early detached reviewer crash preserves private ${failure} without holding its parent`,
    async () => {
      const root = mkdtempSync(join(tmpdir(), "ql-review-startup-"))
      const ctx = realCtx({ env: { HOME: root }, cwd: root })
      const task = { slug: "startup", runtimeDir: join(root, "runtime"), repoRoot: root } as Task
      const step = {
        point: "plan",
        by: "codex",
        name: "Codex",
        model: "fixture",
        file: join(root, "plan.md"),
      } as const
      const spawn = childProcess.spawn
      let child: childProcess.ChildProcess | undefined
      let exit: Promise<unknown> | undefined
      const replace = (
        _program: string,
        _args: readonly string[],
        options: childProcess.SpawnOptions = {},
      ) => {
        const started = missing
          ? spawn(join(root, "does-not-exist.exe"), [], options)
          : spawn(
              process.execPath,
              [
                "-e",
                `${failure === "stdout" ? "console.log(JSON.stringify({ok:false,error:{code:'bad_args',message:'stdout-startup-refusal'}}))" : "console.error('early-startup-marker')"};while(!require('node:fs').existsSync(${JSON.stringify(join(root, "release"))})) await Bun.sleep(10);process.exit(73)`,
              ],
              options,
            )
        child = started
        if (!missing) exit = once(started, "exit")
        return started
      }
      const spy = spyOn(childProcess, "spawn").mockImplementation(
        replace as typeof childProcess.spawn,
      )
      try {
        const run = await startReview(ctx, task, step)
        if (missing) {
          expect(run.state).toBe("failed")
          expect(run.line).toContain("ENOENT")
          expect((await readRun(ctx, task, "plan"))?.state).toBe("failed")
        } else {
          expect(run.state).toBe("running")
          expect(child?.exitCode).toBeNull()
          const log = join(task.runtimeDir, `review-plan-${run.started}-startup.log`)
          expectPrivateFile(log)
          await Bun.write(join(root, "release"), "exit now")
          await exit
          const failed = await readRun(ctx, task, "plan")
          expect(failed?.state).toBe("failed")
          expect(failed?.line).toContain(
            failure === "stdout" ? "stdout-startup-refusal" : "early-startup-marker",
          )
          expect(spy).toHaveBeenCalledTimes(1)
          expect((await startReview(ctx, task, step)).state).toBe("failed")
          expect(spy).toHaveBeenCalledTimes(1)
        }
      } finally {
        spy.mockRestore()
        if (child?.pid && child.exitCode === null) {
          child.kill("SIGKILL")
          await exit
        }
        rmSync(root, { recursive: true, force: true })
      }
    },
  )
}

for (const available of [true, false]) {
  test(`review worker keeps contextual discovery ${available ? "with its admitted provider" : "without an ambient provider fallback"}`, async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-review-context-"))
    const home = join(root, "context-home"),
      ambient = join(root, "ambient-home")
    const bin = join(root, "context-bin"),
      empty = join(root, "empty-bin")
    const codex = join(root, "context-codex"),
      claude = join(root, "context-claude")
    for (const folder of [home, ambient, bin, empty, codex, claude]) mkdirSync(folder)
    fakeExecutable(bin, "codex", "console.log('codex-cli fixture')")
    const values: Record<string, string> = {
      HOME: home,
      USERPROFILE: home,
      PATH: available ? bin : empty,
      CODEX_HOME: codex,
      CLAUDE_CONFIG_DIR: claude,
      QUALITYLAYER_HOME: join(root, "context-runtime"),
      QUALITYLAYER_TASK: "context-task",
      QUALITYLAYER_REVIEW_TIMEOUT_MS: "1500",
      CLAUDE_CODE_SESSION_ID: "context-planner",
      // This test is about providers, not the session's own executable: the nearest agent process
      // of a run nested in a real agent session must not reach the worker.
      QUALITYLAYER_SESSION_BINARY: "off",
    }
    const names = [
      ...Object.keys(values),
      "CODEX_THREAD_ID",
      "CLAUDECODE",
      "CLAUDE_CODE_ENTRYPOINT",
      "CLAUDE_CODE_MESSAGING_SOCKET",
    ]
    const selected = (name: string) =>
      names.includes(name) ||
      (process.platform === "win32" && names.includes(name.toUpperCase())) ||
      name === "Path"
    const previous = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => selected(name)),
    )
    for (const name of names) process.env[name] = name === "PATH" ? bin : ambient
    process.env.Path = bin
    // Discovery also asks the login shell and the system folders: a shell that finds nothing and an
    // empty system root keep the answer to the provider the test admitted, on any machine.
    const system = join(root, "system"),
      shell = join(root, "shell-finds-nothing")
    writeFileSync(shell, "#!/bin/sh\nexit 1\n", { mode: 0o755 })
    const isolated = { SHELL: shell, QUALITYLAYER_SYSTEM_ROOT: system }
    const outside = Object.fromEntries(
      Object.keys(isolated).map((name) => [name, process.env[name]]),
    )
    Object.assign(process.env, isolated)
    const ctx = realCtx({ env: { ...values, ...isolated }, cwd: root })
    const task = { slug: "context", runtimeDir: join(root, "runtime"), repoRoot: root } as Task
    const step = {
      point: "plan",
      by: "codex",
      name: "Codex",
      model: "fixture",
      file: join(root, "plan.md"),
    } as const
    const record = join(root, "child.json"),
      release = join(root, "release")
    const spawn = childProcess.spawn
    let child: childProcess.ChildProcess | undefined, exit: Promise<unknown> | undefined
    const replace = (
      _program: string,
      _args: readonly string[],
      options: childProcess.SpawnOptions = {},
    ) => {
      // Agent discovery starts login shells and version probes through the same function: only the
      // review worker (`review plan --task … --by …`) is replaced by the recording script.
      if (!_args.includes("--by")) return spawn(_program, _args, options)
      const started = spawn(
        process.execPath,
        [
          "-e",
          `
        import { writeFileSync, renameSync, existsSync } from 'node:fs';
        import { installedAgents } from ${JSON.stringify(join(import.meta.dir, "../../src/core/review/cross.ts"))};
        import { realCtx } from ${JSON.stringify(join(import.meta.dir, "../../src/ctx.ts"))};
        // Written whole beside the marker and renamed into place: the test polls for the marker's
        // existence, and a plain write shows the file empty for a moment before its content lands.
        writeFileSync(${JSON.stringify(`${record}.partial`)}, JSON.stringify({providers:await installedAgents(realCtx()),
          values:Object.fromEntries(${JSON.stringify(names)}.map(name=>[name,process.env[name]??null])),
          pathNames:Object.keys(process.env).filter(name=>name.toUpperCase()==='PATH')}));
        renameSync(${JSON.stringify(`${record}.partial`)}, ${JSON.stringify(record)});
        while(!existsSync(${JSON.stringify(release)})) await Bun.sleep(10);
      `,
        ],
        options,
      )
      child = started
      exit = once(started, "exit")
      return started
    }
    const spy = spyOn(childProcess, "spawn").mockImplementation(
      replace as typeof childProcess.spawn,
    )
    const begun = Date.now()
    const giveUpAt = begun + 12_000
    try {
      const parent = await installedAgents(ctx)
      expect(parent).toEqual(available ? ["codex"] : [])
      const run = await startReview(ctx, task, step)
      // The worker writes this marker after its own imports and agent discovery, which a loaded
      // Windows runner can take longer over than a fixed few seconds. The wait ends when the marker
      // exists or the worker has exited, and stays inside the test's own 15 s budget.
      while (!existsSync(record) && running(child) && Date.now() < giveUpAt) await Bun.sleep(10)
      if (!existsSync(record))
        throw new Error(startupFailure(child, task.runtimeDir, run.started, Date.now() - begun))
      const observed = JSON.parse(readFileSync(record, "utf8")) as {
        providers: string[]
        values: Record<string, string | null>
        pathNames: string[]
      }
      expect(observed.providers).toEqual(parent)
      expect(observed.values).toEqual(
        Object.fromEntries(names.map((name) => [name, values[name] ?? null])),
      )
      expect(observed.pathNames.sort()).toEqual(
        process.platform === "win32" ? ["PATH"] : ["PATH", "Path"],
      )
      await Bun.write(release, "exit")
      await exit
    } finally {
      spy.mockRestore()
      if (child?.pid && child.exitCode === null) {
        child.kill("SIGKILL")
        await exit
      }
      for (const name of Object.keys(process.env)) if (selected(name)) delete process.env[name]
      Object.assign(process.env, previous)
      for (const [name, value] of Object.entries(outside))
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      rmSync(root, { recursive: true, force: true })
    }
  })
}
