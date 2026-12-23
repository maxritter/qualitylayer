import { expect, spyOn, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { lockPath } from "../../src/core/gate/lock.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { runAgentHost } from "../../src/core/run/host.ts"
import {
  connectHost,
  createRun,
  readHost,
  readRun,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { sendToRun, typedMessage } from "../../src/core/run/send-message.ts"
import { createTask } from "../../src/core/task/store.ts"
import * as context from "../../src/ctx.ts"
import { realCtx } from "../../src/ctx.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

async function until(check: () => boolean, state?: () => string) {
  const end = Date.now() + 20_000
  while (!check()) {
    if (Date.now() > end)
      throw new Error(`Timed out waiting for native input${state ? `; ${state()}` : ""}`)
    await Bun.sleep(5)
  }
}

const nativeRealCtx = realCtx

async function nativeHost(options: { afterGateWrite?: () => Promise<void> } = {}) {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error("No fixture repository")
  const task = await createTask(ctx, repo.data, "Native answer input")
  const taskId = `${task.repoId}~${task.slug}`
  const input = join(fixture.root, "input.bin")
  const executable = fakeExecutable(
    fixture.root,
    "answer-input",
    `import {appendFileSync} from "node:fs";
process.stdin.setRawMode(true);process.stdin.resume();
process.stdin.on("data", bytes => {appendFileSync(${JSON.stringify(input)},bytes);if(bytes.includes(3))process.exit(0)});
appendFileSync(${JSON.stringify(`${input}.ready`)},"ready");
process.stdout.write("Ready\\r\\n");`,
  )
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "task", task: taskId, phase: "planning" },
    idempotencyKey: "answer-input",
  })
  writeLaunch(home, run.id, {
    argv: [executable],
    cwd: fixture.repo,
    env: fixture.env,
    cols: 80,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  let held = false
  const contextSpy = options.afterGateWrite
    ? spyOn(context, "realCtx").mockImplementation((settings) => {
        const ctx = nativeRealCtx(settings)
        const withLock = ctx.fs.withLock
        ctx.fs.withLock = async (path, act, lockOptions) => {
          const result = await withLock(path, act, lockOptions)
          if (!held && path === lockPath(task) && typeof result === "number") {
            held = true
            await options.afterGateWrite?.()
          }
          return result
        }
        return ctx
      })
    : undefined
  const running = runAgentHost(home, run.id)
  await until(() => readRun(home, run.id)?.status === "running" && existsSync(`${input}.ready`))
  const connection = await connectHost(home, run.id)
  let ready = false
  const off = connection.onFrame((frame) => {
    if (frame.type === "replay-end") ready = true
  })
  connection.send({ type: "attach", generation: run.generation })
  await until(() => ready)
  off()
  const lead = readHost(home, run.id)?.lead
  if (!lead) throw new Error("No owned native process")
  updateRun(home, run.id, run.generation, {
    task: taskId,
    taskRuntimeDir: task.runtimeDir,
    nativeSession: "planner",
    lastPrompt: { generation: run.generation, sequence: 1 },
    eventSequence: 2,
    runEvents: [
      {
        generation: run.generation,
        sequence: 2,
        nativeSession: "planner",
        at: new Date().toISOString(),
        event: "Stop",
        lead: true,
        caller: lead,
        accepted: true,
      },
    ],
  })
  return {
    home,
    run,
    approve: () =>
      ctx.fs.withLock(lockPath(task), () =>
        ctx.fs.atomicWrite(
          join(task.runtimeDir, "gate.json"),
          JSON.stringify({ target: "01-plan.md", decision: "approved" }),
        ),
      ),
    withGateLock: <T>(act: () => Promise<T>) => ctx.fs.withLock(lockPath(task), act),
    writeApproval: () =>
      ctx.fs.atomicWrite(
        join(task.runtimeDir, "gate.json"),
        JSON.stringify({ target: "01-plan.md", decision: "approved" }),
      ),
    connection,
    boundary: { generation: run.generation, sequence: 2, nativeSession: "planner", task: taskId },
    input: () => (existsSync(input) ? readFileSync(input, "utf8") : ""),
    cleanup: async () => {
      try {
        if (readRun(home, run.id)?.status === "running")
          connection.send({ type: "control", action: "stop", generation: run.generation })
        await running
      } finally {
        connection.close()
        contextSpy?.mockRestore()
        fixture.cleanup()
      }
    },
  }
}

test("guarded answer input acknowledges actual native Enter, then refuses the same ended turn", async () => {
  const w = await nativeHost()
  try {
    await sendToRun({ home: w.home }, w.run, "Answers saved", { boundary: w.boundary })
    await until(() => w.input() === typedMessage("Answers saved"))
    await expect(
      sendToRun({ home: w.home }, w.run, "Duplicate", { boundary: w.boundary }),
    ).rejects.toThrow()
    expect(w.input()).toBe(typedMessage("Answers saved"))
  } finally {
    await w.cleanup()
  }
}, 15000)

for (const action of ["ordinary input", "stop"] as const)
  test(`${action} during guarded post-write lock cleanup keeps queue ownership`, async () => {
    let written!: () => void
    let release!: () => void
    const afterWrite = new Promise<void>((resolve) => {
      written = resolve
    })
    const cleanupContinues = new Promise<void>((resolve) => {
      release = resolve
    })
    const w = await nativeHost({
      afterGateWrite: async () => {
        written()
        await cleanupContinues
      },
    })
    try {
      const result = sendToRun({ home: w.home }, w.run, "Answers saved", {
        boundary: w.boundary,
      }).then(
        () => "accepted",
        () => "refused",
      )
      await afterWrite
      if (action === "ordinary input") {
        w.connection.send({ type: "input", data: Buffer.from("person wrote") })
        expect(await result).toBe("refused")
      } else {
        w.connection.send({ type: "control", action: "stop", generation: w.run.generation })
        await until(() => readRun(w.home, w.run.id)?.status !== "running")
      }
      release()
      expect(await result).toBe("refused")
      if (action === "ordinary input") {
        const paste = typedMessage("Answers saved").slice(0, -1)
        await until(
          () => w.input() === `${paste}person wrote`,
          () =>
            `post-write exact bytes: ${JSON.stringify({ expected: `${paste}person wrote`, actual: w.input() })}`,
        )
        w.connection.send({ type: "input", data: Buffer.from(" once more") })
        await until(() => w.input() === `${paste}person wrote once more`)
      } else expect(w.input()).not.toContain("\r")
    } finally {
      release()
      await w.cleanup()
    }
  }, 15000)

for (const action of ["interrupt", "stop", "approve"] as const)
  test(`${action} between guarded paste and Enter cancels submission`, async () => {
    const w = await nativeHost()
    try {
      const result = sendToRun({ home: w.home }, w.run, "Answers saved", {
        boundary: w.boundary,
      }).then(
        () => "accepted",
        () => "refused",
      )
      await until(() => w.input().includes("\x1b[201~"))
      if (action === "approve") await w.approve()
      else {
        updateRun(w.home, w.run.id, w.run.generation, {
          recovery: {
            generation: w.run.generation,
            state: "cancelled",
            at: new Date().toISOString(),
          },
        })
        w.connection.send({ type: "control", action, generation: w.run.generation })
      }
      expect(await result).toBe("refused")
      expect(w.input()).not.toContain("\r")
    } finally {
      await w.cleanup()
    }
  }, 15000)

test("approval holding the gate lock is observed before any guarded PTY input", async () => {
  const w = await nativeHost()
  try {
    let sent!: () => void
    const sending = new Promise<void>((resolve) => {
      sent = resolve
    })
    let result!: Promise<string>
    await w.withGateLock(async () => {
      result = sendToRun({ home: w.home }, w.run, "Answers saved", {
        boundary: w.boundary,
        beforeSend: () => {
          sent()
        },
      }).then(
        () => "accepted",
        () => "refused",
      )
      await sending
      await w.writeApproval()
    })
    expect(await result).toBe("refused")
    expect(w.input()).toBe("")
  } finally {
    await w.cleanup()
  }
}, 15000)
