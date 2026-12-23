import { expect, test as nativeTest } from "bun:test"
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

const test = nativeTest
async function until(check: () => boolean, what: string) {
  const end = Date.now() + 20_000
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
    await Bun.sleep(20)
  }
}

// An agent that stops at Claude Code's folder-trust question: the host names it on the run while it
// shows, and drops it once the screen moves on, so the App can say where to answer.
test("the host names the agent's start-up question on the run while its screen shows it", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const agent = fakeExecutable(
    fixture.root,
    "asks-trust",
    `
process.stdin.setRawMode(true);process.stdin.resume();
process.stdout.write("Accessing workspace:\\r\\n\\r\\n/work/hello\\r\\n\\r\\nQuick safety check: Is this a project you created or one you trust?\\r\\n\\r\\n> No, exit\\r\\n  Yes, I trust this folder\\r\\n\\r\\nEnter to confirm · Esc to cancel\\r\\n");
process.stdin.on("data",b=>{
  if(b.includes(13)){process.stdout.write("\\x1b[2J\\x1b[HClaude Code v2\\r\\n> ");}
  if(b.includes(3))process.exit(0);
});
`,
  )
  const run = createRun(home, {
    agent: "claude-code",
    cwd: fixture.repo,
    purpose: { kind: "task", task: "demo~task" },
    idempotencyKey: "asks-trust",
  })
  writeLaunch(home, run.id, {
    argv: [agent],
    cwd: fixture.repo,
    env: fixture.env,
    cols: 100,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const running = runAgentHost(home, run.id)
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  try {
    await until(() => readRun(home, run.id)?.startupPrompt === "trust", "the trust question")
    expect(readRun(home, run.id)?.firstPromptAt).toBeUndefined()
    connection = await connectHost(home, run.id)
    connection.send({ type: "attach", generation: run.generation })
    // The person answers in the terminal; the screen moves on and the question is gone.
    connection.send({ type: "input", data: Buffer.from("\r") })
    await until(() => readRun(home, run.id)?.startupPrompt === undefined, "the question to clear")
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await running
    expect(readRun(home, run.id)?.startupPrompt).toBeUndefined()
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

test("a run that has taken its first prompt is never read for a question", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const agent = fakeExecutable(
    fixture.root,
    "asks-after-prompt",
    `
process.stdin.setRawMode(true);process.stdin.resume();
setTimeout(()=>process.stdout.write("Do you trust the files in this folder?\\r\\n"),300);
process.stdin.on("data",b=>{if(b.includes(3))process.exit(0)});
`,
  )
  const run = createRun(home, {
    agent: "claude-code",
    cwd: fixture.repo,
    purpose: { kind: "task", task: "demo~task" },
    idempotencyKey: "asks-after-prompt",
  })
  writeLaunch(home, run.id, {
    argv: [agent],
    cwd: fixture.repo,
    env: fixture.env,
    cols: 100,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  updateRun(home, run.id, run.generation, { firstPromptAt: new Date().toISOString() })
  const running = runAgentHost(home, run.id)
  try {
    await until(() => readRun(home, run.id)?.status === "running", "the run")
    await Bun.sleep(1800)
    expect(readRun(home, run.id)?.startupPrompt).toBeUndefined()
  } finally {
    const stop = await connectHost(home, run.id)
    stop.send({ type: "control", action: "stop", generation: run.generation })
    await running
    stop.close()
    fixture.cleanup()
  }
}, 30000)
