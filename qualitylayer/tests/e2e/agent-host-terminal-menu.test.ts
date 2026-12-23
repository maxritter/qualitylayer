import { expect, test as nativeTest } from "bun:test"
import { readFileSync, writeFileSync } from "node:fs"
import { runAgentHost } from "../../src/core/run/host.ts"
import { wakeableTurnBoundary } from "../../src/core/run/idle.ts"
import {
  connectHost,
  createRun,
  readRun,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { sendToRun } from "../../src/core/run/send-message.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const test = process.platform === "win32" ? nativeTest : nativeTest.concurrent
async function until(check: () => boolean, what: string) {
  const end = Date.now() + 20_000
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
    await Bun.sleep(20)
  }
}

// A composer that opens a menu on "m", a permission dialog on "p" and closes both on Esc, and logs what reaches each of them.
const AGENT = `
import { appendFileSync } from "node:fs";
process.stdin.setRawMode(true);process.stdin.resume();
let menu=false,ask=false;
const draw=()=>process.stdout.write(ask
  ?"\\x1b[2J\\x1b[HAllow this tool to run?\\r\\n> Yes\\r\\n  Yes, and don't ask again\\r\\n  No\\r\\nEsc to cancel · Enter to confirm"
  :menu
  ?"\\x1b[2J\\x1b[H  Select model\\r\\n  1. Opus\\r\\n\\r\\n  ↑/↓ to navigate · enter to save · esc to cancel"
  :"\\x1b[2J\\x1b[H❯ \\r\\n  ? for shortcuts");
draw();
process.stdin.on("data",b=>{
  const text=b.toString();
  if(text.includes("\\x03"))process.exit(0);
  appendFileSync(process.env.SEEN,(ask?"ask:":menu?"menu:":"composer:")+JSON.stringify(text)+"\\n");
  if(text==="m"){menu=true;draw()}
  else if(text==="p"){ask=true;draw()}
  else if(text==="\\x1b"){menu=ask=false;draw()}
});
`

test("a message waits while a menu is open in the terminal, then goes to the composer", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const seen = `${fixture.root}/seen.log`
  writeFileSync(seen, "")
  const log = () => readFileSync(seen, "utf8").trim().split("\n")
  const run = createRun(home, {
    agent: "claude-code",
    cwd: fixture.repo,
    nativeSession: "native-fixture",
    purpose: { kind: "task", task: "demo~task" },
    idempotencyKey: "terminal-menu",
  })
  writeLaunch(home, run.id, {
    argv: [fakeExecutable(fixture.root, "menu-agent", AGENT)],
    cwd: fixture.repo,
    env: { ...fixture.env, SEEN: seen },
    cols: 100,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const running = runAgentHost(home, run.id)
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  try {
    await until(() => readRun(home, run.id)?.status === "running", "the host")
    const live = readRun(home, run.id)
    if (!live?.lead) throw new Error("Missing lead")
    const row = { generation: run.generation, nativeSession: "native-fixture", caller: live.lead }
    const at = new Date().toISOString()
    updateRun(home, run.id, run.generation, {
      firstPromptAt: at,
      lastPrompt: { generation: run.generation, sequence: 1 },
      eventSequence: 2,
      runEvents: [
        { ...row, sequence: 1, at, event: "UserPromptSubmit", lead: true },
        { ...row, sequence: 2, at, event: "Stop", lead: true, accepted: true },
      ],
    })
    connection = await connectHost(home, run.id)
    connection.send({ type: "attach", generation: run.generation })
    connection.send({ type: "input", data: Buffer.from("m") })
    await until(() => readRun(home, run.id)?.terminalPrompt === "menu", "the menu")
    const open = readRun(home, run.id)
    if (!open) throw new Error("Missing run")
    // Nothing the App wants to say goes out now: the menu has the keyboard.
    expect(wakeableTurnBoundary(open)).toBeUndefined()

    const key = (text: string) => connection?.send({ type: "input", data: Buffer.from(text) })
    const prompted = (prompt: "menu" | "permission" | undefined) =>
      until(() => readRun(home, run.id)?.terminalPrompt === prompt, `${prompt ?? "no"} prompt`)
    const restsAt = () => {
      const now = readRun(home, run.id)
      return now ? wakeableTurnBoundary(now) : undefined
    }
    key("2")
    await until(() => log().includes('menu:"2"'), "the key")
    key("\x1b")
    await prompted(undefined)
    // Working a menu is no message: the turn end before it stands again, so kept wakes go out.
    expect(restsAt()).toBe(2)

    // A message that waited goes to the composer, and starts a turn: no kept wake goes out with it.
    key("m")
    await prompted("menu")
    await sendToRun({ home }, open, "Continue with the export")
    // The person's own keys still work the menu, here on to a permission dialog.
    key("p")
    await prompted("permission")
    expect(log().some((line) => line.includes("Continue"))).toBe(false)
    key("\x1b")
    await prompted(undefined)
    await until(() => log().some((line) => line.includes("Continue")), "the message")
    expect(log().filter((line) => line.includes("Continue"))).toEqual([
      expect.stringMatching(/^composer:/),
    ])
    expect(restsAt()).toBeUndefined()
  } finally {
    connection?.close()
    const stop = await connectHost(home, run.id)
    stop.send({ type: "control", action: "stop", generation: run.generation })
    await running
    stop.close()
    fixture.cleanup()
  }
}, 30000)
