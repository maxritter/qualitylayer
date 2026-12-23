import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pidAlive } from "../../src/core/self.ts"
import { ownedProcessOutput } from "../helpers/ownedProcessOutput.ts"
import { removeOwnedFixtureDirectory } from "../helpers/tmpRepo.ts"

// Bun colours its stderr when the parent shell sets FORCE_COLOR; the assertions compare exact text.
const plainOutput = { NO_COLOR: "1", FORCE_COLOR: "0" }

for (const code of [0, 1]) {
  // The descendant is detached: on Windows a Bun child otherwise ends with its Bun parent, and the
  // case here is a descendant (an agent's helper) that outlives the parent holding its pipes.
  test(`capture returns owned parent exit ${code} while its descendant keeps inherited pipes`, async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-output-owner-"))
    const pidFile = join(root, "descendant.pid")
    const ready = join(root, "descendant.ready")
    const release = join(root, "descendant.release")
    const descendant = `require('node:fs').writeFileSync(${JSON.stringify(ready)},'ready');while(!require('node:fs').existsSync(${JSON.stringify(release)})) await Bun.sleep(10)`
    const script = `const fs=require('node:fs');const child=Bun.spawn([process.execPath,'-e',${JSON.stringify(descendant)}],{stdin:'ignore',stdout:'inherit',stderr:'inherit',detached:true});child.unref();fs.writeFileSync(${JSON.stringify(pidFile)},String(child.pid));while(!fs.existsSync(${JSON.stringify(ready)})) await Bun.sleep(10);console.log('early output ü');console.error('early error');process.exit(${code})`
    const parent = Bun.spawn([process.execPath, "-e", script], {
      cwd: root,
      env: { ...process.env, HOME: root, USERPROFILE: root, ...plainOutput },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    let streamed = ""
    const output = ownedProcessOutput(parent, {
      onStdout: (text) => {
        streamed += text
      },
    })
    try {
      for (let n = 0; n < 1000 && parent.exitCode === null; n++) await Bun.sleep(10)
      expect(parent.exitCode).toBe(code)
      const captured = await output.done
      expect(captured.code).toBe(code)
      expect(captured.stdout).toBe("early output ü\n")
      expect(captured.stderr).toBe("early error\n")
      expect(streamed).toBe(captured.stdout)
      expect(pidAlive(Number(readFileSync(pidFile, "utf8")))).toBe(true)
    } finally {
      writeFileSync(release, "release")
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, "utf8"))
        for (let n = 0; n < 100 && pidAlive(pid); n++) await Bun.sleep(10)
        if (pidAlive(pid)) process.kill(pid, "SIGKILL")
      }
      if (parent.exitCode === null) parent.kill("SIGKILL")
      await parent.exited
      removeOwnedFixtureDirectory(root)
    }
  })
}

test("a running owned parent is not reported finished before its release", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-output-running-"))
  const release = join(root, "parent.release")
  const parent = Bun.spawn(
    [
      process.execPath,
      "-e",
      `console.log('parent ready');while(!require('node:fs').existsSync(${JSON.stringify(release)})) await Bun.sleep(10);console.log('parent finished')`,
    ],
    {
      cwd: root,
      env: { ...process.env, HOME: root, USERPROFILE: root, ...plainOutput },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  let ready!: () => void
  const heard = new Promise<void>((resolve) => {
    ready = resolve
  })
  const output = ownedProcessOutput(parent, {
    onStdout: (text) => {
      if (text.includes("parent ready")) ready()
    },
  })
  let completed = false
  void output.done.then(() => {
    completed = true
  })
  try {
    await heard
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(parent.exitCode).toBeNull()
    expect(completed).toBe(false)
    writeFileSync(release, "release")
    const captured = await output.done
    expect(captured.code).toBe(0)
    expect(captured.stdout).toContain("parent finished")
  } finally {
    if (parent.exitCode === null) parent.kill("SIGKILL")
    await parent.exited
    removeOwnedFixtureDirectory(root)
  }
})
