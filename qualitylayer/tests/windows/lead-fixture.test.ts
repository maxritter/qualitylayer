import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { leadCaller } from "../../src/core/run/lead-process.ts"
import { createRun, readRun, updateRun } from "../../src/core/run/registry.ts"
import { ownedLead } from "../helpers/windowsLead.ts"

// Fixtures that need a lead (tests/e2e/agent-runs-*.test.ts) make this process the host and lead of
// a run in a real Job object. These tests hold the helper to what `leadCaller` accepts.

function home() {
  const root = mkdtempSync(join(tmpdir(), "ql-lead-fixture-"))
  mkdirSync(join(root, "home"))
  return { root, home: join(root, "home") }
}

function newRun(h: string, key: string) {
  return createRun(h, {
    agent: "codex",
    cwd: h,
    idempotencyKey: key,
    purpose: { kind: "new-task", request: "lead fixture" },
    nativeSession: "lead-session",
  })
}

describe("a fixture lead", () => {
  // Only a Windows run is owned through its Job; elsewhere a live lead process is enough.
  test.skipIf(process.platform !== "win32")(
    "a run's other generation and another run's lead are not accepted through the first Job",
    () => {
      const { root, home: h } = home()
      try {
        const first = newRun(h, "first")
        const second = newRun(h, "second")
        updateRun(h, first.id, 1, { ...ownedLead(h, first), status: "running" })
        const current = readRun(h, first.id)
        if (!current) throw new Error("fixture run missing")
        // The second run has no lead recorded: nothing is accepted for it.
        expect(leadCaller(h, second, process.pid)).toBeNull()
        expect(leadCaller(h, { ...current, generation: 2 }, process.pid)).toBeNull()
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
  )

  test("the lead itself and a child process of it are accepted, the child as a direct caller", async () => {
    const { root, home: h } = home()
    try {
      const run = newRun(h, "child")
      updateRun(h, run.id, 1, { ...ownedLead(h, run), status: "running" })
      const module = pathToFileURL(join(import.meta.dir, "../../src/core/run/lead-process.ts")).href
      const registry = pathToFileURL(join(import.meta.dir, "../../src/core/run/registry.ts")).href
      const child = Bun.spawn(
        [
          process.execPath,
          "-e",
          `import {leadCaller} from ${JSON.stringify(module)};import {readRun} from ${JSON.stringify(registry)};const run=readRun(${JSON.stringify(h)},${JSON.stringify(run.id)});console.log(JSON.stringify(leadCaller(${JSON.stringify(h)},run,process.pid)))`,
        ],
        { stdout: "pipe", stderr: "pipe" },
      )
      const [out, err] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(err).toBe("")
      expect(JSON.parse(out.trim())).toEqual({ direct: true })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }

    {
      const { root, home: h } = home()
      try {
        for (let at = 0; at < 3; at++) {
          const run = newRun(h, `run-${at}`)
          updateRun(h, run.id, 1, { ...ownedLead(h, run), status: "running" })
          const current = readRun(h, run.id)
          if (!current) throw new Error("fixture run missing")
          expect(leadCaller(h, current, process.pid)).toEqual({ direct: false })
        }
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    }
  })
})
