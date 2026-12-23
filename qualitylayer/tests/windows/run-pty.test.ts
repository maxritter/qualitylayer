import { describe, expect, test } from "bun:test"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { HostFrame } from "../../src/core/run/protocol.ts"
import { connectHost, createRun, readHost, writeLaunch } from "../../src/core/run/registry.ts"
import { TerminalReceiver } from "../../src/ui/agent-window/transport.ts"
import { BINARY, ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

if (process.env.QUALITYLAYER_REQUIRE_WINDOWS_NATIVE === "1" && process.platform !== "win32")
  throw new Error("Required Windows qualification cannot run on another OS")

async function until(check: () => boolean) {
  const deadline = Date.now() + 15000
  while (!check()) {
    if (Date.now() > deadline) throw new Error("ConPTY evidence timed out")
    await Bun.sleep(25)
  }
}
function decodedReplay(frames: HostFrame[]) {
  let text = ""
  const sizes: Array<[number, number]> = []
  const receiver = new TerminalReceiver({
    write: (value) => {
      text += value
    },
    resize: (cols, rows) => {
      sizes.push([cols, rows])
    },
  })
  for (const frame of frames) receiver.receive(frame)
  return { text, sizes }
}
test("ConPTY reconnect assertions decode split journal writes and UTF-8 through the App receiver", () => {
  const journal = JSON.stringify({
    kind: "restty-headless-replay",
    version: 1,
    initialCols: 80,
    initialRows: 24,
    cols: 101,
    rows: 37,
    events: [
      { type: "write", data: "TTY:[true,true" },
      { type: "write", data: "]\r\n" },
      { type: "write", data: "ARGV:spaces & symbols | $ (safe" },
      { type: "write", data: ")\r\n" },
      { type: "write", data: "RECEIVED:Grüße 日本語 " },
      { type: "write", data: "😀\r\n" },
      { type: "resize", cols: 101, rows: 37 },
      { type: "write", data: "SIZE:101x3" },
      { type: "write", data: "7\r\n" },
    ],
    truncated: false,
  })
  const frames: HostFrame[] = [
    {
      type: "replay-begin",
      epoch: 1,
      cols: 80,
      rows: 24,
      kind: "replay",
      truncated: false,
      upTo: 0,
    },
  ]
  const bytes = new TextEncoder().encode(journal)
  for (let offset = 0; offset < bytes.length; offset++)
    frames.push({ type: "replay-chunk", epoch: 1, data: bytes.slice(offset, offset + 1) })
  frames.push({ type: "replay-end", epoch: 1 })
  expect(journal).not.toContain("TTY:[true,true]")
  const decoded = decodedReplay(frames)
  expect(decoded.text).toContain(
    "TTY:[true,true]\r\nARGV:spaces & symbols | $ (safe)\r\nRECEIVED:Grüße 日本語 😀\r\nSIZE:101x37",
  )
  expect(decoded.sizes).toEqual([
    [80, 24],
    [101, 37],
  ])
})
describe.skipIf(process.platform !== "win32")("native Windows ConPTY", () => {
  test("runtime and compiled PE match the required native architecture", async () => {
    await ensureBuilt()
    const expected = process.env.QUALITYLAYER_EXPECT_ARCH ?? process.arch
    expect(String(process.arch)).toBe(expected)
    const bytes = readFileSync(BINARY),
      offset = bytes.readUInt32LE(0x3c)
    expect(bytes.subarray(offset, offset + 4).toString("hex")).toBe("50450000")
    const machine = bytes.readUInt16LE(offset + 4)
    expect(machine).toBe(expected === "arm64" ? 0xaa64 : 0x8664)
    console.info(
      JSON.stringify({
        kind: "native-windows-terminal",
        bun: Bun.version,
        platform: process.platform,
        arch: process.arch,
        machine,
        binary: BINARY,
        sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
      }),
    )
  })
  test("TTY, Unicode submission, literal argv, resize and reconnect use the compiled host", async () => {
    await ensureBuilt()
    const fixture = await tmpRepo(),
      script = join(fixture.root, "agent with spaces.js")
    const literal = "spaces & symbols | $ (safe)"
    writeFileSync(
      script,
      `console.log('TTY:'+JSON.stringify([process.stdin.isTTY,process.stdout.isTTY]));console.log('ARGV:'+process.argv[2]);process.stdin.setRawMode(true);console.log('READY');let line='';const decoder=new TextDecoder();process.stdin.on('data',bytes=>{for(const c of decoder.decode(bytes,{stream:true})){if(c==='\\r'){if(line==='size') console.log('SIZE:'+process.stdout.columns+'x'+process.stdout.rows);else console.log('RECEIVED:'+line);line=''}else line+=c}});setInterval(()=>{},1000)`,
    )
    const run = createRun(fixture.home, {
      agent: "other",
      cwd: fixture.repo,
      purpose: { kind: "new-task", request: "ConPTY" },
      idempotencyKey: "pty",
    })
    writeLaunch(fixture.home, run.id, {
      argv: [process.execPath, script, literal],
      cwd: fixture.repo,
      env: fixture.env,
      cols: 80,
      rows: 24,
      colors: { fg: 0xffffff, bg: 0, cursor: 0xffffff },
    })
    const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
      env: { ...fixture.env, QUALITYLAYER_HOME: fixture.home },
      cwd: fixture.repo,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    })
    let connection: Awaited<ReturnType<typeof connectHost>> | undefined, second: typeof connection
    try {
      await until(() => readHost(fixture.home, run.id)?.status === "running")
      connection = await connectHost(fixture.home, run.id)
      const frames: HostFrame[] = []
      connection.onFrame((frame) => frames.push(frame))
      const text = () =>
        frames
          .filter((f): f is Extract<HostFrame, { type: "output" }> => f.type === "output")
          .map((f) => new TextDecoder().decode(f.data))
          .join("")
      connection.send({ type: "attach", generation: run.generation })
      await until(() => frames.some((f) => f.type === "replay-end"))
      connection.send({ type: "input", data: new TextEncoder().encode("Grüße 日本語 😀\r") })
      await until(() => text().includes("RECEIVED:Grüße 日本語 😀"))
      expect(text().split("RECEIVED:Grüße 日本語 😀")).toHaveLength(2)
      connection.send({ type: "resize", cols: 101, rows: 37 })
      await until(() => frames.some((f) => f.type === "status" && f.cols === 101 && f.rows === 37))
      connection.send({ type: "input", data: new TextEncoder().encode("size\r") })
      await until(() => text().includes("SIZE:101x37"))
      connection.close()
      second = await connectHost(fixture.home, run.id)
      const replay: HostFrame[] = []
      second.onFrame((frame) => replay.push(frame))
      second.send({ type: "attach", generation: run.generation })
      await until(() => replay.some((f) => f.type === "replay-end"))
      expect(replay.some((frame) => frame.type === "replay-begin")).toBe(true)
      const decoded = decodedReplay(replay)
      expect(decoded.text).toContain("TTY:[true,true]")
      expect(decoded.text).toContain(`ARGV:${literal}`)
      expect(decoded.text).toContain("RECEIVED:Grüße 日本語 😀")
      expect(decoded.text).toContain("SIZE:101x37")
      expect(decoded.sizes.at(-1)).toEqual([101, 37])
      second.send({ type: "control", action: "stop", generation: run.generation })
      expect(await host.exited).toBe(0)
      expect(readHost(fixture.home, run.id)?.cleanup?.complete).toBe(true)
    } finally {
      connection?.close()
      second?.close()
      if (host.exitCode === null) host.kill("SIGKILL")
      await host.exited
      fixture.cleanup()
    }
  })
})
