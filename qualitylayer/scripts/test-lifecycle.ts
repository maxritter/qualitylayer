import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { endProcesses, processesInAsync } from "./test-reaper.ts"
import type { TestRunRecord } from "./test-run-record.ts"

export const RUN_PREFIX = "qlrun-"

export function createRunRoot(): string {
  const base = process.platform === "win32" ? realpathSync.native(tmpdir()) : tmpdir()
  const runRoot = mkdtempSync(join(base, RUN_PREFIX))
  writeFileSync(join(runRoot, "owner.pid"), `${process.pid}\n`)
  process.on("exit", () => removeRunRootOnExit(runRoot))
  return runRoot
}

function removeRunRootOnExit(runRoot: string): void {
  const deadline = Date.now() + (process.platform === "win32" ? 10_000 : 0)
  const pause = new Int32Array(new SharedArrayBuffer(4))
  for (;;) {
    try {
      rmSync(runRoot, { recursive: true, force: true })
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ""
      if (process.platform !== "win32") throw error
      if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes(code) || Date.now() >= deadline) {
        console.log(`WARNING: could not remove the run folder ${runRoot}: ${code || error}`)
        return
      }
      Atomics.wait(pause, 0, 0, 100)
    }
  }
}

/** The environment that points a process's temp directory at one folder inside the run folder. */
export function withTemp(base: NodeJS.ProcessEnv, folder: string): NodeJS.ProcessEnv {
  mkdirSync(folder, { recursive: true })
  return { ...base, TMPDIR: folder, TMP: folder, TEMP: folder }
}

async function forceStopChildren(children: Map<Bun.Subprocess, string>): Promise<void> {
  for (const [child, folder] of children) {
    try {
      endProcesses(await processesInAsync(folder), 0)
    } catch (error) {
      console.error(String(error))
    }
    if (child.exitCode === null) child.kill("SIGKILL")
  }
}

export function createRunController(record: TestRunRecord) {
  let interrupted: string | undefined
  const children = new Map<Bun.Subprocess, string>()
  const stop = (signal: string) => {
    if (interrupted) return
    interrupted = signal
    record.interrupt(signal)
    console.error(`Stopping after ${signal}; no more files will start. Draining owned workers…`)
    for (const child of children.keys()) if (child.exitCode === null) child.kill("SIGTERM")
    const deadline = setTimeout(() => {
      void forceStopChildren(children)
    }, 2000)
    deadline.unref()
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop(signal))
  const cancellation = setInterval(() => {
    if (record.cancellationRequested()) stop("cancel")
  }, 250)
  cancellation.unref()
  return {
    children,
    own(proc: Bun.Subprocess, folder: string) {
      children.set(proc, folder)
    },
    isInterrupted: () => interrupted !== undefined,
  }
}
