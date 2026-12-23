// What an agent that ended its turn still has open, from its hook or its own record.

import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { backgroundWait } from "../../src/core/live/background-wait.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { realCtx } from "../../src/ctx.ts"

test("a helper reports back; whether an open command is waited for only the agent knows", async () => {
  const ctx = realCtx({ env: { HOME: tmpdir() } })
  const wait = (...tasks: { type: string; status?: string; command?: string }[]) =>
    backgroundWait(ctx, { runtimeDir: "/none" }, "s", {
      background_tasks: tasks.map((task) => ({ status: "running", ...task })),
    })
  const shell = (command: string, status = "running") => ({ type: "shell", status, command })
  for (const type of ["subagent", "workflow", "monitor"]) expect(await wait({ type })).toBe("work")
  expect(await wait(shell("npm run dev"), { type: "subagent" })).toBe("work")
  expect(await wait(shell("bun run test"))).toBe("unsure")
  expect(await wait({ type: "teammate" })).toBe("unsure")
  expect(await wait()).toBe("none")
  expect(await wait(shell("bun run test", "completed"))).toBe("none")
  // A wait on the person is no work in progress.
  expect(await wait(shell("~/.qualitylayer/bin/qualitylayer question poll --wait"))).toBe("none")
  expect(await wait(shell("qualitylayer gate wait --json"))).toBe("none")
})

test("an agent whose hook lists nothing is read from its own record, and an unreadable record is none", async () => {
  const home = mkdtempSync(join(tmpdir(), "ql-wait-"))
  try {
    const ctx = realCtx({ env: { HOME: home } })
    const dir = join(home, "task", "live", keyOf("s"))
    mkdirSync(dir, { recursive: true })
    const events = join(home, "events.jsonl")
    const as = (agent: string, transcript: string | null) =>
      writeFileSync(join(dir, "process.json"), JSON.stringify({ pid: 1, agent, transcript, at: 1 }))
    const wait = () => backgroundWait(ctx, { runtimeDir: join(home, "task") }, "s", {})
    const started = [
      { type: "tool.execution_start", data: { toolCallId: "c1", toolName: "bash" } },
      {
        type: "tool.execution_complete",
        data: { toolCallId: "c1", success: true, result: { content: "<shellId: 7 running>" } },
      },
    ]
    // Longer than one read of the record: the hook looks once, so it reads to the end.
    const filler = `${JSON.stringify({ type: "assistant.message", data: { content: "x".repeat(1000) } })}\n`
    const text = (rows: object[]) => rows.map((row) => `${JSON.stringify(row)}\n`).join("")
    writeFileSync(events, filler.repeat(4500) + text(started))
    as("copilot", events)
    expect(await wait()).toBe("unsure")
    const ended = {
      type: "system.notification",
      data: { kind: { type: "shell_completed", shellId: "7" } },
    }
    writeFileSync(events, text(started) + filler.repeat(4500) + text([ended]))
    expect(await wait()).toBe("none")
    rmSync(events)
    expect(await wait()).toBe("none")
    for (const agent of ["pi", "cursor"]) {
      as(agent, null)
      expect(await wait()).toBe("none")
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
