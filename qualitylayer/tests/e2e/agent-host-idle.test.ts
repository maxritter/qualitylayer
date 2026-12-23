import { expect, test as nativeTest } from "bun:test"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { runAgentHost } from "../../src/core/run/host.ts"
import { nativeProcess } from "../../src/core/run/processes.ts"
import {
  connectHost,
  createRun,
  identityState,
  processIdentity,
  readHost,
  readRun,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { windowsJobMembers } from "../../src/core/run/windows.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { budget } from "../helpers/windowsBudget.ts"

const test = nativeTest
async function until(check: () => boolean) {
  const end = Date.now() + budget(5000)
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out waiting for idle host evidence")
    await Bun.sleep(10)
  }
}

test("detached completed host releases the native process tree and preserves its resumable record", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const childFile = join(fixture.root, "native-child")
  const agent = fakeExecutable(
    fixture.root,
    "idle-native",
    `
import {writeFileSync} from "node:fs";
const childProgram="console.log('child-ready');setInterval(()=>{},1000)";
const child=Bun.spawn([process.execPath,"-e",childProgram],{stdin:"ignore",stdout:"pipe",stderr:"pipe",env:{...process.env,BUN_BE_BUN:"1"}});
let stderr="";void(async()=>{for await(const bytes of child.stderr){stderr=(stderr+new TextDecoder().decode(bytes)).slice(0,4096);writeFileSync(${JSON.stringify(`${childFile}.stderr`)},stderr);if(stderr.length===4096)break}})();
const reader=child.stdout.getReader();const ready=await reader.read();reader.releaseLock();
writeFileSync(${JSON.stringify(`${childFile}.ready`)},JSON.stringify({program:childProgram,done:ready.done,text:ready.value?new TextDecoder().decode(ready.value):null}));
if(ready.done||new TextDecoder().decode(ready.value).trim()!=="child-ready")throw Error("Native child did not acknowledge readiness");
writeFileSync(${JSON.stringify(childFile)},String(child.pid));
process.stdin.setRawMode(true);process.stdin.resume();
process.stdin.on("data",b=>{if(b.includes(3))process.exit(0)});
process.stdout.write("Ready\\r\\n");
`,
  )
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "terminal" },
    idempotencyKey: "idle-native",
  })
  const dir = join(fixture.home, ".codex", "sessions", "2026", "10", "21")
  mkdirSync(dir, { recursive: true })
  const transcript = join(dir, "rollout-fixture-idle-native-session.jsonl")
  writeFileSync(transcript, '{"kept":true}\n')
  writeLaunch(home, run.id, {
    argv: [agent],
    cwd: fixture.repo,
    env: fixture.env,
    cols: 40,
    rows: 10,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const running = runAgentHost(home, run.id, { idleTimeoutMs: 80 })
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  try {
    await until(() => readRun(home, run.id)?.status === "running" && existsSync(childFile))
    const lead = readHost(home, run.id)?.lead
    if (!lead) throw new Error("No owned lead")
    const child = processIdentity(Number(readFileSync(childFile, "utf8")), "descendant")
    // Owned: a child of the lead on POSIX; a member of the lead's Job on Windows, which has no parents.
    const owned =
      process.platform === "win32"
        ? Boolean(
            child &&
              lead.windowsJob &&
              windowsJobMembers(lead.windowsJob).some((member) => member.pid === child.pid),
          )
        : nativeProcess((child as { pid: number }).pid)?.parent === lead.pid
    if (!child || !owned) throw new Error("No owned native child")
    // The output-driven host roster can be stale; retain the actual child's birth witness.
    expect(identityState(child)).toBe("live")
    connection = await connectHost(home, run.id)
    let attached = false
    const stopListening = connection.onFrame((frame) => {
      if (frame.type === "replay-end") attached = true
    })
    connection.send({ type: "attach", generation: run.generation })
    await until(() => attached)
    stopListening()
    updateRun(home, run.id, run.generation, {
      nativeSession: "idle-native-session",
      lastPrompt: { generation: run.generation, sequence: 1 },
      runEvents: [
        {
          generation: run.generation,
          sequence: 2,
          at: new Date().toISOString(),
          nativeSession: "idle-native-session",
          event: "Stop",
          caller: lead,
          lead: true,
          accepted: true,
        },
      ],
      eventSequence: 2,
    })
    expect(identityState(child)).toBe("live")
    expect(readRun(home, run.id)?.status).toBe("running")
    connection.close()
    connection = undefined
    expect(await running).toBe(0)
    const saved = readRun(home, run.id)
    expect(saved?.status).toBe("stopped")
    expect(saved?.cleanup?.complete).toBe(true)
    expect(saved?.nativeSession).toBe("idle-native-session")
    expect(identityState(lead)).toBe("dead")
    expect(identityState(child)).toBe("dead")
    expect(saved?.cleanup?.remaining).toEqual([])
    expect(saved?.cleanup?.unverified).toEqual([])
    expect(readFileSync(transcript, "utf8")).toBe('{"kept":true}\n')
    expect(existsSync(readHost(home, run.id)?.socket ?? "")).toBe(false)
  } catch (error) {
    const host = readHost(home, run.id)
    const child = existsSync(childFile)
      ? processIdentity(Number(readFileSync(childFile, "utf8")), "descendant")
      : null
    console.error(
      "Idle fixture evidence",
      JSON.stringify({
        run: readRun(home, run.id)?.status,
        host: host?.status,
        child: child ? { pid: child.pid, state: identityState(child) } : null,
        readiness: existsSync(`${childFile}.ready`)
          ? JSON.parse(readFileSync(`${childFile}.ready`, "utf8"))
          : null,
        stderr: existsSync(`${childFile}.stderr`)
          ? readFileSync(`${childFile}.stderr`, "utf8")
          : null,
        descendants: host?.descendants?.map((process) => ({
          pid: process.pid,
          state: identityState(process),
        })),
      }),
    )
    throw error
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
})
