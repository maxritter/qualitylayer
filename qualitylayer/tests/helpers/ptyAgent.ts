import { readFileSync } from "node:fs"
import { fakeExecutable } from "./fakeExecutable.ts"

/** Managed fixtures verify their launch integration before emitting it; older clients use installed hooks. */
export function fixtureHookArguments(
  subcommand: string,
  event: string,
  argv: readonly string[] = process.argv,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  if (!env.QUALITYLAYER_SESSION_HOOKS) return ["hook", subcommand]
  if (env.QUALITYLAYER_SESSION_HOOKS === "pi" || env.QUALITYLAYER_SESSION_HOOKS === "opencode") {
    const agent = env.QUALITYLAYER_SESSION_HOOKS
    const at = argv.indexOf("-e")
    const file =
      agent === "pi"
        ? at < 0
          ? undefined
          : argv[at + 1]
        : env.OPENCODE_CONFIG_DIR
          ? join(env.OPENCODE_CONFIG_DIR, "plugins", "qualitylayer", "index.ts")
          : undefined
    if (!file) throw new Error(`Managed ${agent} fixture received no launch integration`)
    const source = readFileSync(file, "utf8")
    if (
      !/const LAUNCH(?:\s*:\s*boolean)?\s*=\s*true\b/.test(source) ||
      !source.includes('"--launch"') ||
      !source.includes(JSON.stringify(event))
    )
      throw new Error(`Managed ${agent} fixture received no ${event} launch hook`)
    return ["hook", subcommand, "--launch"]
  }
  if (env.QUALITYLAYER_SESSION_HOOKS !== "claude-code")
    throw new Error("This native fixture needs an adapter for its launch hooks")
  const at = argv.indexOf("--settings")
  if (at < 0) throw new Error("Managed Claude fixture received no launch settings")
  // The settings are inline JSON, or the path of a file that holds them (Windows).
  const given = argv[at + 1] ?? "{}"
  const settings = JSON.parse(
    given.trimStart().startsWith("{") ? given : readFileSync(given, "utf8"),
  ) as {
    hooks?: Record<string, { hooks?: { command?: string }[] }[]>
  }
  const configured = settings.hooks?.[event]?.some((group) =>
    group.hooks?.some((hook) => hook.command?.endsWith(` hook ${subcommand} --launch`)),
  )
  if (!configured) throw new Error(`Managed Claude fixture received no ${event} launch hook`)
  return ["hook", subcommand, "--launch"]
}

/** A synthetic agent only; every hook and byte stays in the temp test home. */
export function fakePtyAgent(dir: string, name = "codex") {
  return fakeExecutable(
    dir,
    name,
    `import { Database } from "bun:sqlite";\nimport { readFileSync } from "node:fs";\n${fixtureHookArguments.toString()}\n${readFileSync(import.meta.filename, "utf8").split("// executable source\n")[1] ?? ""}`,
  )
}

import { Database } from "bun:sqlite"
// executable source
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

if (import.meta.main) {
  const name = (process.argv[1] ?? "")
    .split(/[\\/]/)
    .at(-1)
    ?.replace(/\.exe$/, "")
  if (process.argv.includes("--version")) {
    console.log(
      name === "pi"
        ? "1.2.0"
        : name === "opencode"
          ? "opencode v2.0.29"
          : process.argv[1]?.includes("claude")
            ? "Claude Code 2.1.296"
            : "codex-cli 0.162.1",
    )
    process.exit(0)
  }
  const mode = process.argv.includes("--alt")
  const events = process.env.QL_FAKE_EVENTS
  const native = name === "pi" || name === "opencode"
  const sessionFlag = process.argv.includes("--session-id") ? "--session-id" : "--session"
  const session = native
    ? process.argv[process.argv.indexOf(sessionFlag) + 1] || "synthetic-native"
    : "synthetic-native"
  if (name === "pi") {
    process.env.PI_SESSION_ID = session
    const dir =
      process.env.PI_CODING_AGENT_SESSION_DIR ||
      join(
        process.env.HOME as string,
        ".pi",
        "agent",
        "sessions",
        `--${process
          .cwd()
          .replace(/^[/\\]/, "")
          .replace(/[/\\:]/g, "-")}--`,
      )
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, `2026-10-15_${session}.jsonl`),
      `${JSON.stringify({ type: "session", id: session, cwd: process.cwd() })}\n`,
    )
  } else if (name === "opencode") {
    process.env.OPENCODE_SESSION_ID = session
    const dir = join(process.env.HOME as string, ".local", "share", "opencode")
    mkdirSync(dir, { recursive: true })
    const db = new Database(join(dir, "opencode.db"))
    db.exec("CREATE TABLE IF NOT EXISTS session_v2(id TEXT PRIMARY KEY, directory TEXT)")
    db.query("INSERT OR IGNORE INTO session_v2 VALUES (?,?)").run(session, process.cwd())
    db.close()
  }
  function hook(event: string, extra: Record<string, unknown> = {}) {
    if (
      process.env.QL_FAKE_HOOK_BIN &&
      ["UserPromptSubmit", "Stop", "PermissionRequest", "Notification"].includes(event)
    ) {
      const payload = JSON.stringify({
        hook_event_name: event,
        session_id: session,
        cwd: process.cwd(),
        ...extra,
      })
      Bun.spawnSync(
        [
          process.env.QL_FAKE_HOOK_BIN,
          ...fixtureHookArguments(event === "UserPromptSubmit" ? "prompt" : "live", event),
        ],
        { env: process.env, stdin: Buffer.from(payload), stdout: "ignore", stderr: "ignore" },
      )
    }
    if (events)
      appendFileSync(
        events,
        `${JSON.stringify({ event, session_id: "synthetic-native", run: process.env.QUALITYLAYER_RUN, pid: process.pid, ...extra })}\n`,
      )
  }
  let trusted = process.argv.includes("--trusted")
  let line = ""
  let timer: ReturnType<typeof setInterval> | undefined
  let floodReply: string | undefined
  const readyReply = "\x1b[0n"
  const print = (text: string) => process.stdout.write(text)
  /** The emulator returns device status after processing all preceding PTY output. */
  const checkFloodApplied = () => {
    floodReply = ""
    print("\x1b[5n")
  }
  const ready = () => {
    if (mode) print("\x1b[?1049h")
    print("\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h\x1b[?2004h\x1b[>7u")
    print(`\r\nREADY RUN:${process.env.QUALITYLAYER_RUN} PID:${process.pid}\r\n`)
    print("\x1b[?u\x1b[6n\x1b]10;?\x07\x1b]11;?\x07\x1b[c\x1b[>0q")
  }
  const finishTurn = () => {
    hook("Stop", { turn_id: "turn-1" })
    print("\r\nTURN DONE\r\n")
  }
  const command = (value: string) => {
    if (value === "!turn" || value === "!turn-now") {
      hook("UserPromptSubmit", { turn_id: "turn-1" })
      if (value === "!turn-now") {
        finishTurn()
        return
      }
      let tick = 0
      timer = setInterval(() => {
        print(`\rworking ${++tick}`)
        if (tick === 2) {
          clearInterval(timer)
          timer = undefined
          finishTurn()
        }
      }, 1000)
    } else if (value === "!permission") {
      hook("PermissionRequest")
      print("\r\nPERMISSION?\r\n")
    } else if (value === "!attention") print("\x1b]9;synthetic attention\x07\x07")
    else if (value === "!scroll") {
      for (let i = 0; i < 150; i++) print(`SCROLL ${i}: short fixture output\r\n`)
      print("SCROLL DONE\r\n")
      hook("synthetic-scroll-ready")
    } else if (["!noise", "!noise-sync", "!replay", "!replay-sync"].includes(value)) {
      const replay = value.startsWith("!replay")
      let producerBytes = 0
      for (let i = 0; i < (replay ? 400 : 600); i++) {
        const output = `${String(i).padStart(4, "0")}:${"x".repeat(4090)}\r\n`
        print(output)
        producerBytes += Buffer.byteLength(output)
      }
      print("\r\nNOISE DONE\r\n")
      hook(replay ? "synthetic-replay-ready" : "synthetic-noise-ready", { producerBytes })
      if (value.endsWith("-sync")) checkFloodApplied()
    } else if (value === "!trickle" || value === "!paced-noise-sync") {
      // Send the same bytes as replay or noise in 32 KiB steps so a live viewer
      // can acknowledge them while a paused viewer still crosses the full cap.
      const noise = value === "!paced-noise-sync"
      const lines = noise ? 600 : 400
      let line = 0
      let producerBytes = 0
      const step = () => {
        for (let n = 0; n < 8 && line < lines; n++, line++) {
          const output = `${String(line).padStart(4, "0")}:${"x".repeat(4090)}\r\n`
          print(output)
          producerBytes += Buffer.byteLength(output)
        }
        if (line < lines) setTimeout(step, 10)
        else if (noise) {
          print("\r\nNOISE DONE\r\n")
          hook("synthetic-noise-ready", { producerBytes })
          checkFloodApplied()
        } else {
          print("\r\nTRICKLE DONE\r\n")
          hook("synthetic-trickle-ready")
        }
      }
      step()
    } else if (value === "!redraw") {
      const redraw = () => {
        // A full-screen agent's output: mostly control bytes, which JSON spells as six each.
        for (let i = 0; i < 400; i++) print(`${"\x1b7\x1b8".repeat(1020)}\r\n`)
        process.stdout.write("\r\nREDRAW DONE\r\n", (error) => {
          if (!error) {
            hook("synthetic-redraw-flushed")
            checkFloodApplied()
          }
        })
      }
      if (process.argv.includes("--delayed-redraw")) {
        hook("synthetic-redraw-ready")
        setTimeout(redraw, 500)
      } else {
        redraw()
        hook("synthetic-redraw-ready")
      }
    } else if (value === "!split") {
      print("\x1b[31")
      setTimeout(() => {
        print("mSPLIT:")
        process.stdout.write(Buffer.from([0xf0, 0x9f]))
        setTimeout(() => {
          process.stdout.write(Buffer.from([0x92, 0xa9]))
          print("\x1b[0m\r\n")
        }, 100)
      }, 100)
    } else if (value.startsWith("!exit")) process.exit(Number(value.split(" ")[1] ?? 7))
    else if (value === "!children") {
      const child = Bun.spawn(
        [
          process.execPath,
          "-e",
          'const fs=require("node:fs");process.on("SIGINT",()=>fs.appendFileSync(process.env.QL_CHILD_READY,"INT\\n"));process.on("SIGHUP",()=>fs.appendFileSync(process.env.QL_CHILD_READY,"HUP\\n"));process.on("SIGTERM",()=>fs.appendFileSync(process.env.QL_CHILD_READY,"TERM\\n"));fs.writeFileSync(process.env.QL_CHILD_READY,String(process.pid));setInterval(()=>{},1000)',
        ],
        {
          stdin: "inherit",
          stdout: "inherit",
          stderr: "inherit",
          // A compiled fake agent (Windows) is its own `process.execPath`: without BUN_BE_BUN the
          // spawned copy would ignore `-e` and run the fake agent again, never writing the ready file.
          env: { ...process.env, BUN_BE_BUN: "1", QL_CHILD_READY: `${events}.child` },
        },
      )
      print(`\r\nCHILD:${child.pid}\r\n`)
    } else if (value === "!escape") {
      // A POSIX grandchild leaves the lead's session (setsid) and keeps the PTY. Windows has no
      // sessions: its grandchild is detached from the console and the process group, which is as far
      // as a Job's member goes.
      const python =
        'import os,signal,time\npid=os.fork()\nif pid==0:\n os.setsid()\n signal.signal(signal.SIGTERM,lambda *_:None)\n open(os.environ["QL_ESCAPED_READY"],"w").write(str(os.getpid()))\n time.sleep(10000)\nelse:\n signal.signal(signal.SIGTERM,lambda *_:None)\n open(os.environ["QL_CHILD_READY"],"w").write(str(os.getpid()))\n time.sleep(10000)'
      const grandchild =
        'require("node:fs").writeFileSync(process.env.QL_ESCAPED_READY,String(process.pid));setInterval(()=>{},1000)'
      const parent = `const fs=require("node:fs");fs.writeFileSync(process.env.QL_CHILD_READY,String(process.pid));require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(grandchild)}],{stdio:"ignore",detached:true,env:process.env}).unref();setInterval(()=>{},1000)`
      const child = Bun.spawn(
        process.platform === "win32" ? [process.execPath, "-e", parent] : ["python3", "-c", python],
        {
          stdin: "inherit",
          stdout: "inherit",
          stderr: "inherit",
          env: {
            ...process.env,
            BUN_BE_BUN: "1",
            QL_CHILD_READY: `${events}.child`,
            QL_ESCAPED_READY: `${events}.escaped`,
          },
        },
      )
      print(`\r\nESCAPE PARENT:${child.pid}\r\n`)
    }
  }
  process.stdin.setRawMode?.(true)
  process.stdin.resume()
  process.stdin.on("data", (bytes: Buffer) => {
    hook("synthetic-input", { bytes: Array.from(bytes) })
    if (!trusted) {
      if (bytes.includes(13) || bytes.includes(10)) {
        trusted = true
        ready()
      }
      return
    }
    if (floodReply !== undefined) {
      const received = floodReply + bytes.toString()
      if (received.includes(readyReply)) {
        floodReply = undefined
        hook("synthetic-flood-applied")
      } else {
        floodReply = received.slice(-(readyReply.length - 1))
      }
      return
    }
    if (bytes.includes(27) && timer) {
      clearInterval(timer)
      timer = undefined
      print("\r\nINTERRUPTED\r\n")
      return
    }
    print(`\r\nINPUT:${JSON.stringify(Array.from(bytes))}\r\n`)
    print(`\r\nREPLY:${JSON.stringify(bytes.toString())}\r\n`)
    for (const byte of bytes) {
      if (byte === 13 || byte === 10) {
        command(line)
        line = ""
      } else if (byte >= 32 && byte <= 126) line += String.fromCharCode(byte)
    }
  })
  // The terminal's size after a resize: `stty` on POSIX; Windows has neither SIGWINCH nor `stty`, and
  // the console reports the new size on the stream.
  if (process.platform === "win32")
    process.stdout.on("resize", () =>
      print(`\r\nSIZE:${process.stdout.columns},${process.stdout.rows}\r\n`),
    )
  else
    process.on("SIGWINCH", () => {
      const size = Bun.spawnSync(["stty", "size"], { stdin: "inherit", stdout: "pipe" })
        .stdout.toString()
        .trim()
        .split(/\s+/)
      print(`\r\nSIZE:${size[1]},${size[0]}\r\n`)
    })
  if (trusted) ready()
  else print("TRUST? Press Enter\r\n")
  hook("synthetic-ready")
}
