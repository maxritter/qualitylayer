import { expect, test as nativeTest } from "bun:test"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { runAttention } from "../../src/core/run/bind.ts"
import { runAgentHost } from "../../src/core/run/host.ts"
import {
  connectHost,
  createRun,
  readRun,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

// Each case runs a host in this process. On Windows a host owns a Job that this process joins, and a
// process owns one at a time: the cases follow each other there.
const test = process.platform === "win32" ? nativeTest : nativeTest.concurrent
async function until(check: () => boolean, what: string) {
  const end = Date.now() + 20_000
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
    await Bun.sleep(20)
  }
}

for (const agent of NATIVE_AGENTS) {
  test(`${agent}: a live permission dialog after the first prompt is actionable and never auto-answered`, async () => {
    const fixture = await tmpRepo()
    const home = fixture.env.QUALITYLAYER_HOME as string
    const executable = fakeExecutable(
      fixture.root,
      "permission-dialog",
      `
process.stdin.setRawMode(true);process.stdin.resume();
process.stdout.write("Allow this tool to run?\\r\\n> Yes\\r\\n  Yes, and don't ask again for this tool\\r\\n  No\\r\\nEsc to cancel · Enter to confirm\\r\\n");
process.stdin.on("data",b=>{
  if(b.includes(13))process.stdout.write("\\x1b[2J\\x1b[HTool finished\\r\\n> Ask anything");
  if(b.includes(3))process.exit(0);
});
`,
    )
    const run = createRun(home, {
      agent,
      cwd: fixture.repo,
      nativeSession: "native-fixture",
      purpose: { kind: "task", task: "demo~task" },
      idempotencyKey: `permission-${agent}`,
    })
    updateRun(home, run.id, run.generation, { firstPromptAt: new Date().toISOString() })
    writeLaunch(home, run.id, {
      argv: [executable],
      cwd: fixture.repo,
      env: fixture.env,
      cols: 100,
      rows: 24,
      colors: { fg: 0, bg: 0xffffff, cursor: 0 },
    })
    const running = runAgentHost(home, run.id)
    let connection: Awaited<ReturnType<typeof connectHost>> | undefined
    try {
      await until(() => readRun(home, run.id)?.terminalPrompt === "permission", "permission prompt")
      const waiting = readRun(home, run.id)
      if (!waiting) throw new Error("Missing fixture run")
      expect(runAttention(waiting)).toBe("waiting")
      expect(waiting.startupPrompt).toBeUndefined()
      expect(waiting.runEvents?.some((event) => event.event === "TerminalInput")).not.toBe(true)
      connection = await connectHost(home, run.id)
      connection.send({ type: "attach", generation: run.generation })
      // Only the person's explicit terminal answer advances this native dialog.
      connection.send({ type: "input", data: Buffer.from("\r") })
      await until(() => readRun(home, run.id)?.terminalPrompt === undefined, "permission to clear")
      connection.send({ type: "control", action: "stop", generation: run.generation })
      await running
      expect(readRun(home, run.id)?.terminalPrompt).toBeUndefined()
    } finally {
      connection?.close()
      if (readRun(home, run.id)?.status === "running") {
        const stop = await connectHost(home, run.id)
        stop.send({ type: "control", action: "stop", generation: run.generation })
        await running
        stop.close()
      }
      fixture.cleanup()
    }
  }, 30000)
}
