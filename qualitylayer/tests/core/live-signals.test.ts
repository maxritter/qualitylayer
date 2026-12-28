// What the hooks and the CLI leave for the live status, read back as signals: a tool call that
// runs until its PostToolUse, the process and transcript a session names, the end of a turn, the
// owner of the step, and QualityLayer's own refusals counted in a row.

import { toArrayBuffer } from "bun:ffi"
import { afterAll, describe, expect, spyOn, test } from "bun:test"
import * as childProcess from "node:child_process"
import * as nodeFs from "node:fs"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join, sep } from "node:path"
import { readCompressedHead } from "../../src/core/agents/codex-rollout.ts"
import { folderDoc, LAYOUT } from "../../src/core/docs/names.ts"
import { pinNativeRoot } from "../../src/core/filesystem/anchored-root.ts"
import * as windowsNative from "../../src/core/filesystem/anchored-windows.ts"
import { api as posixApi } from "../../src/core/filesystem/posix-system.ts"
import * as windowsSystem from "../../src/core/filesystem/windows-system.ts"
import { notificationsOf } from "../../src/core/interaction-shell/notifications.ts"
import { shellStatus } from "../../src/core/interaction-shell/status.ts"
import { normalizeHookPayload } from "../../src/core/live/hook-payload.ts"
import { livenessOf, QUIET_MS } from "../../src/core/live/liveness.ts"
import {
  interruptedIn,
  type Probe,
  QUESTION_HEARTBEAT,
  readLive,
  readRefusal,
  realProbe,
} from "../../src/core/live/read.ts"
import {
  agentProcess,
  ownTranscript,
  recordCall,
  recordHook,
  toolWords,
} from "../../src/core/live/record.ts"
import { repoIdFrom, taskRuntimeDir } from "../../src/core/paths.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { err, ok } from "../../src/ctx.ts"
import { liveNoticeOf } from "../../src/ui/live-notify.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { summary } from "../helpers/uiFixtures.ts"

const SLUG = "2026-10-06-live"
const HOME = nodeFs.realpathSync(mkdtempSync(join(tmpdir(), "ql-live-signals-home-")))
afterAll(() => rmSync(HOME, { recursive: true, force: true }))
const TRANSCRIPT = join(HOME, ".codex", "sessions", "2026", "10", "06", "rollout-1-thread.jsonl")
nodeFs.mkdirSync(dirname(TRANSCRIPT), { recursive: true })
nodeFs.writeFileSync(TRANSCRIPT, "{}\n")

function setup(env: Record<string, string> = {}) {
  const mem = memCtx({ env: { QUALITYLAYER_TASK: SLUG, HOME, USERPROFILE: HOME, ...env } })
  const runtimeDir = taskRuntimeDir(mem.ctx, repoIdFrom(mem.commonDir), SLUG)
  const dir = join(mem.repoRoot, "docs", "plans", SLUG)
  mem.fs.dirs.add(dir)
  mem.fs.files.set(
    join(dir, folderDoc("plan")),
    `---\nlayout: ${LAYOUT}\nstage: plan\ntitle: Live fixture\nverification_failures: 0\n---\n`,
  )
  return { ...mem, task: { runtimeDir, dir } }
}

function probe(
  files: Record<string, number>,
  alive: Set<number>,
  tails: Record<string, string> = {},
): Probe {
  return {
    mtime: (path) => files[path] ?? null,
    alive: (pid) => alive.has(pid),
    tail: (path) => tails[path] ?? "",
  }
}

const pre = (id: string, command: string) => ({
  hook_event_name: "PreToolUse",
  session_id: "thread-1",
  turn_id: "turn-1",
  tool_name: "exec_command",
  tool_use_id: id,
  tool_input: { command: ["bash", "-lc", command] },
  transcript_path: TRANSCRIPT,
})

const processSnapshot = (reply: Partial<childProcess.SpawnSyncReturns<string>>) =>
  spyOn(childProcess, "spawnSync").mockReturnValue({
    pid: 1,
    status: 0,
    signal: null,
    output: [null, "", ""],
    stdout: "",
    stderr: "",
    ...reply,
  } as childProcess.SpawnSyncReturns<string>)

describe("live signals", () => {
  test.each([
    ["D:\\client\\sessions\\record.jsonl", "\\\\?\\D:\\", ["client", "sessions", "record.jsonl"]],
    [
      "\\\\server\\share\\sessions\\record.jsonl",
      "\\\\?\\UNC\\server\\share\\",
      ["sessions", "record.jsonl"],
    ],
    ["\\\\?\\UNC\\server\\share\\record.jsonl", "\\\\?\\UNC\\server\\share\\", ["record.jsonl"]],
    ["\\\\?\\D:\\client\\record.jsonl", "\\\\?\\D:\\", ["client", "record.jsonl"]],
  ])(
    "read-only Windows probes support canonical filesystem path %s without writer-volume requirements",
    (path, volume, names) => {
      const held = new Map<bigint, boolean>(),
        opened: string[] = [],
        reads: number[] = []
      let next = 1n,
        position = 0,
        refusal = ""
      const fake = {
        CreateFileW: (name: Buffer) => {
          opened.push(name.toString("utf16le").replace(/\0.*$/s, ""))
          held.set(next, true)
          return next++
        },
        NtCreateFile: (
          out: Buffer,
          desired: number,
          attributes: Buffer,
          _iosb: Buffer,
          _size: unknown,
          _attributes: number,
          sharing: number,
          disposition: number,
          options: number,
        ) => {
          expect(held.get(attributes.readBigUInt64LE(8))).toBe(true)
          expect(desired & (windowsSystem.access.write | windowsSystem.access.delete)).toBe(0)
          expect(sharing & windowsSystem.share.delete).toBe(0)
          expect(disposition).toBe(1)
          expect(attributes.readUInt32LE(24) & 0x1000).toBe(0x1000)
          expect(options & 0x200000).toBe(0x200000)
          const unicode = Buffer.from(toArrayBuffer(Number(attributes.readBigUInt64LE(16)), 0, 16))
          const name = Buffer.from(
            toArrayBuffer(Number(unicode.readBigUInt64LE(8)), 0, unicode.readUInt16LE()),
          ).toString("utf16le")
          opened.push(name)
          if (name === "record.jsonl" && refusal === "open") return -1
          held.set(next, name !== "record.jsonl")
          out.writeBigUInt64LE(next++)
          return 0
        },
        GetFileInformationByHandleEx: (handle: bigint, kind: number, bytes: Buffer) => {
          expect(kind).not.toBe(18)
          if (kind === 0) {
            bytes.writeBigInt64LE(116444736000000000n + 12340000n, 16)
            if (!held.get(handle) && refusal === "reparse") bytes.writeUInt32LE(0x400, 32)
          }
          if (kind === 1) {
            bytes.writeBigInt64LE(8n, 8)
            bytes.writeUInt32LE(2, 16)
            bytes[21] = Number(held.get(handle) || refusal === "directory")
          }
          return 1
        },
        GetFileType: (handle: bigint) => (!held.get(handle) && refusal === "pipe" ? 3 : 1),
        RtlNtStatusToDosError: () => 5,
        GetLastError: () => 5,
        GetVolumeInformationByHandleW: () => {
          throw new Error("Writer-only volume query")
        },
        SetFilePointerEx: (_handle: bigint, offset: bigint) => {
          position = Number(offset)
          return 1
        },
        ReadFile: (_handle: bigint, bytes: Buffer, maximum: number, count: Buffer) => {
          if (refusal === "read") return 0
          reads.push(maximum)
          Buffer.from("LOG:TAIL").copy(bytes, 0, position, position + maximum)
          count.writeUInt32LE(maximum)
          return 1
        },
        CloseHandle: (handle: bigint) => {
          expect(held.delete(handle)).toBe(true)
          return 1
        },
      }
      const injected = spyOn(windowsSystem, "api").mockReturnValue(
        fake as unknown as ReturnType<typeof windowsSystem.api>,
      )
      try {
        const result = windowsNative.probeWindowsFile(path as string, 4)
        expect(Buffer.from(result.bytes).toString()).toBe("TAIL")
        expect(result.size).toBe(8)
        expect(result.mtimeMs).toBe(1234)
        expect(opened).toEqual([volume, ...(names as string[])])
        expect(reads).toEqual([4])
        expect(held.size).toBe(0)
        expect(windowsNative.probeWindowsFile(path as string, 0).bytes.length).toBe(0)
        expect(reads).toEqual([4])
        expect(held.size).toBe(0)
        expect(() => windowsNative.probeWindowsFile(path as string, -1)).toThrow("byte cap")
        expect(held.size).toBe(0)
        for (const failure of ["open", "reparse", "directory", "pipe", "read"]) {
          refusal = failure
          expect(() => windowsNative.probeWindowsFile(path as string, 4)).toThrow()
          expect(held.size).toBe(0)
        }
      } finally {
        injected.mockRestore()
      }
    },
  )

  test.each([
    "record.jsonl",
    "D:record.jsonl",
    "\\\\.\\pipe\\record",
    "\\\\?\\GLOBALROOT\\Device\\record",
    "\\\\server\\share",
    "\\\\server\\share\\..\\record.jsonl",
    "\\\\server\\share\\record.jsonl:stream",
  ])("Windows transcript probe refuses non-filesystem or noncanonical path %s", (path) => {
    expect(() => windowsNative.probeWindowsFile(path, 4)).toThrow()
  })

  test.each(["leaf", "ancestor"])(
    "native probe refuses a replaced canonical %s",
    async (replacement) => {
      const root = nodeFs.realpathSync(mkdtempSync(join(tmpdir(), "ql-probe-replace-")))
      try {
        const directory = join(root, "sessions"),
          outside = join(root, "outside")
        nodeFs.mkdirSync(directory)
        nodeFs.mkdirSync(outside)
        const path = join(directory, "rollout-thread.jsonl")
        const line = '{"type":"turn_aborted"}\n'
        nodeFs.writeFileSync(path, "{}\n")
        nodeFs.writeFileSync(join(outside, basename(path)), line)
        const { ctx, task } = setup({ CODEX_HOME: root })
        await recordHook(
          ctx,
          { ...pre("contained", "true"), transcript_path: path },
          "PreToolUse",
          () => 42,
        )
        if (replacement === "leaf") {
          nodeFs.unlinkSync(path)
          nodeFs.symlinkSync(join(outside, basename(path)), path)
        } else {
          nodeFs.renameSync(directory, `${directory}-original`)
          nodeFs.symlinkSync(outside, directory, "junction")
        }
        expect(realProbe.mtime(path)).toBeNull()
        expect(realProbe.size?.(path)).toBeNull()
        expect(realProbe.tail(path, 8192)).toBe("")
        const live = await readLive(ctx, task)
        expect(live?.transcript).toBeNull()
        expect(live?.end).toBeNull()
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
  )

  test("native metadata and tail reads stay bounded for large growing records and close handles", async () => {
    const root = nodeFs.realpathSync(mkdtempSync(join(tmpdir(), "ql-probe-tail-")))
    const path = join(root, "large.jsonl")
    try {
      const fd = nodeFs.openSync(path, "w")
      nodeFs.ftruncateSync(fd, 64 * 1024 * 1024)
      nodeFs.writeSync(fd, Buffer.from("TAIL"), 0, 4, 64 * 1024 * 1024 - 4)
      nodeFs.closeSync(fd)
      const held = await pinNativeRoot(root)
      const reads = process.platform === "win32" ? null : spyOn(nodeFs, "readSync")
      try {
        const sample = held.probe("large.jsonl", 4)
        expect(sample?.size).toBe(64 * 1024 * 1024)
        expect(Math.abs((sample?.mtimeMs ?? 0) - nodeFs.statSync(path).mtimeMs)).toBeLessThan(1)
        expect(Buffer.from(sample?.bytes ?? []).toString()).toBe("TAIL")
        if (reads) {
          expect(reads.mock.calls.map((call) => (call as readonly unknown[])[3])).toEqual([4])
          reads.mockClear()
        }
        expect(held.probe("large.jsonl", 0)?.bytes.length).toBe(0)
        if (reads) expect(reads).not.toHaveBeenCalled()
        expect(() => held.probe("large.jsonl", -1)).toThrow()
        expect(() => held.probe("large.jsonl", Infinity)).toThrow()
        expect(held.probe("missing.jsonl", 4)).toBeNull()
        expect(() => held.probe(".", 4)).toThrow()
      } finally {
        reads?.mockRestore()
        held.close()
        held.close()
      }
      expect(() => held.probe("large.jsonl", 4)).toThrow("closed")
      expect(realProbe.tail(path, 4)).toBe("TAIL")
      expect(realProbe.size?.(path)).toBe(64 * 1024 * 1024)
      expect(realProbe.tail(path, -1)).toBe("")
      nodeFs.appendFileSync(path, "MORE")
      expect(realProbe.tail(path, 4)).toBe("MORE")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test.skipIf(process.platform === "win32").each(["leaf", "ancestor"])(
    "native tail cannot follow a %s retarget during open and releases every descriptor",
    (replacement) => {
      const root = nodeFs.realpathSync(mkdtempSync(join(tmpdir(), "ql-probe-race-")))
      const directory = join(root, "sessions"),
        outside = join(root, "outside")
      nodeFs.mkdirSync(directory)
      nodeFs.mkdirSync(outside)
      nodeFs.writeFileSync(join(directory, "record.jsonl"), "SAFE")
      nodeFs.writeFileSync(join(outside, "record.jsonl"), "OUTSIDE")
      const nativeOpen = posixApi().openat
      const nativeClose = posixApi().close
      const descriptors = new Set<number>()
      let moved = false
      const injected = spyOn(posixApi(), "openat").mockImplementation(
        Object.assign((...args: Parameters<typeof nativeOpen>) => {
          const name = Buffer.from(args[1] as Uint8Array)
            .toString()
            .replace(/\0.*$/s, "")
          if (name === "record.jsonl" && !moved) {
            moved = true
            if (replacement === "ancestor") {
              nodeFs.renameSync(directory, `${directory}-original`)
              nodeFs.symlinkSync(outside, directory)
            } else {
              nodeFs.unlinkSync(join(directory, name))
              nodeFs.symlinkSync(join(outside, name), join(directory, name))
            }
          }
          const fd = nativeOpen(...args)
          if (fd >= 0) descriptors.add(fd)
          return fd
        }, nativeOpen),
      )
      const closing = spyOn(posixApi(), "close").mockImplementation(
        Object.assign((fd: number) => {
          descriptors.delete(fd)
          return nativeClose(fd)
        }, nativeClose),
      )
      try {
        expect(realProbe.tail(join(directory, "record.jsonl"), 8192)).toBe(
          replacement === "ancestor" ? "SAFE" : "",
        )
        expect(moved).toBe(true)
        expect(descriptors.size).toBe(0)
        expect(realProbe.tail(join(directory, "record.jsonl"), 8192)).toBe("")
        expect(realProbe.tail(join(directory, "missing.jsonl"), 8192)).toBe("")
        expect(descriptors.size).toBe(0)
      } finally {
        injected.mockRestore()
        closing.mockRestore()
        rmSync(root, { recursive: true, force: true })
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "default agent discovery takes one bounded snapshot and rechecks the next call",
    () => {
      const start = process.ppid,
        wrapper = start + 1,
        lead = start + 2
      const snapshot = processSnapshot({
        stdout: `${start} ${wrapper} /bin/zsh\n${wrapper} ${lead} /Applications/My Agent/runner\n${lead} 1 /Users/test/Agent Tools/claude\n`,
      })
      try {
        expect(agentProcess()).toBe(lead)
        expect(snapshot).toHaveBeenCalledTimes(1)
        const call: readonly unknown[] | undefined = snapshot.mock.calls[0]
        expect(call).toEqual([
          ["/bin/ps", "/usr/bin/ps", "/run/current-system/sw/bin/ps"].find(nodeFs.existsSync),
          ["-axo", "pid=,ppid=,comm="],
          {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 200,
            killSignal: "SIGKILL",
            maxBuffer: 1024 * 1024,
          },
        ])
        // The executable can be a versioned file; authority still uses ps's comm name.
        snapshot.mockReturnValue({
          pid: 1,
          status: 0,
          signal: null,
          output: [null, "", ""],
          stdout: `${start} 1 /opt/claude/versions/2.1.316\n`,
          stderr: "",
        })
        expect(agentProcess()).toBeNull()
        expect(snapshot).toHaveBeenCalledTimes(2)
      } finally {
        snapshot.mockRestore()
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "only an existing OS-managed ps path can establish a process snapshot",
    () => {
      const snapshot = processSnapshot({ stdout: `${process.ppid} 1 claude\n` })
      const exists = spyOn(nodeFs, "existsSync").mockImplementation(
        (path) => path === "/run/current-system/sw/bin/ps",
      )
      try {
        expect(agentProcess()).toBe(process.ppid)
        expect(snapshot.mock.calls[0]?.[0]).toBe("/run/current-system/sw/bin/ps")
        snapshot.mockClear()
        exists.mockReturnValue(false)
        expect(agentProcess()).toBeNull()
        expect(snapshot).not.toHaveBeenCalled()
      } finally {
        exists.mockRestore()
        snapshot.mockRestore()
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "a poisoned PATH cannot replace the hook's process observer",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "ql-live-ps-path-"))
      const marker = join(dir, "unexpected-ps")
      const previousPath = process.env.PATH
      const actualSpawn = childProcess.spawnSync
      const commands: string[] = []
      const observer = spyOn(childProcess, "spawnSync").mockImplementation(((
        command: string,
        args: readonly string[],
        options: childProcess.SpawnSyncOptions,
      ) => {
        commands.push(command)
        return actualSpawn(command, args, options)
      }) as typeof childProcess.spawnSync)
      try {
        fakeExecutable(dir, "ps", `await Bun.write(${JSON.stringify(marker)}, "executed")\n`)
        process.env.PATH = dir
        agentProcess()
        expect(commands).toHaveLength(1)
        expect(["/bin/ps", "/usr/bin/ps", "/run/current-system/sw/bin/ps"]).toContain(
          commands[0] as string,
        )
        expect(nodeFs.existsSync(marker)).toBe(false)
      } finally {
        observer.mockRestore()
        if (previousPath === undefined) delete process.env.PATH
        else process.env.PATH = previousPath
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "incomplete or malformed process snapshots never establish an agent",
    () => {
      const valid = `${process.ppid} 1 claude\n`
      const failures: Partial<childProcess.SpawnSyncReturns<string>>[] = [
        { status: 1, stdout: valid },
        { status: null, signal: "SIGKILL", stdout: valid, error: new Error("ETIMEDOUT") },
        { stdout: valid, error: new Error("ENOBUFS") },
        { stdout: `${valid}${"x".repeat(1024 * 1024)}` },
        { stdout: `${valid}${valid}` },
        { stdout: `${valid}not a process row\n` },
        { stdout: `${valid}9007199254740992 1 claude\n` },
        { stdout: `${valid}2 9007199254740992 claude\n` },
        { stdout: `${valid}0 1 claude\n` },
        { stdout: `${valid}2 1 ${" ".repeat(128 * 1024)}x\u2028invalid\n` },
        { stdout: Array.from({ length: 32769 }, (_, i) => `${i + 1} 0 node`).join("\n") },
        { stdout: "" },
      ]
      for (const failure of failures) {
        const snapshot = processSnapshot(failure)
        try {
          expect(agentProcess()).toBeNull()
          expect(snapshot).toHaveBeenCalledTimes(1)
        } finally {
          snapshot.mockRestore()
        }
      }
      const snapshot = processSnapshot({ stdout: valid })
      try {
        snapshot.mockImplementation(() => {
          throw new Error("ps could not start")
        })
        expect(agentProcess()).toBeNull()
        expect(snapshot).toHaveBeenCalledTimes(1)
      } finally {
        snapshot.mockRestore()
      }
    },
  )

  test.skipIf(process.platform === "win32")(
    "a hanging or flooding ps is killed and reaped within the snapshot bounds",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "ql-live-ps-"))
      try {
        for (const mode of ["hang", "flood"]) {
          const fake = fakeExecutable(
            dir,
            "ps",
            `import { writeSync } from "node:fs"\n` +
              (mode === "hang"
                ? "setInterval(() => {}, 10000)\n"
                : 'const chunk = Buffer.alloc(128 * 1024, "x"); for (;;) writeSync(1, chunk)\n'),
          )
          const actualSpawn = childProcess.spawnSync
          let child: childProcess.SpawnSyncReturns<string | Buffer> | undefined
          const observer = spyOn(childProcess, "spawnSync").mockImplementation(((
            command: string,
            args: readonly string[],
            options: childProcess.SpawnSyncOptions,
          ) => {
            expect(["/bin/ps", "/usr/bin/ps", "/run/current-system/sw/bin/ps"]).toContain(command)
            child = actualSpawn(fake, args, options)
            return child
          }) as typeof childProcess.spawnSync)
          try {
            expect(agentProcess()).toBeNull()
            expect(observer).toHaveBeenCalledTimes(1)
          } finally {
            observer.mockRestore()
          }
          expect(child?.signal).toBe("SIGKILL")
          const pid = child?.pid ?? 0
          expect(Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid).toBe(true)
          let alive = true
          try {
            process.kill(pid, 0)
          } catch {
            alive = false
          }
          expect(alive).toBe(false)
        }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )

  test("agent discovery keeps its cycle and sixteen-parent bounds", () => {
    let reads = 0
    expect(
      agentProcess(true, {
        start: 30,
        parent: (pid) => {
          reads++
          return { pid: pid === 30 ? 20 : 30, name: "node" }
        },
      }),
    ).toBeNull()
    expect(reads).toBe(2)
    reads = 0
    expect(
      agentProcess(true, {
        start: 30,
        parent: (pid) => {
          reads++
          return { pid: pid + 1, name: "node" }
        },
      }),
    ).toBeNull()
    expect(reads).toBe(16)
  })

  test("a hook reuses a missing process lookup only within that call", async () => {
    for (const event of ["SessionStart", "UserPromptSubmit"]) {
      const { ctx, task, fs } = setup({ CLAUDE_CODE_SESSION_ID: "thread-1" })
      let reads = 0
      const payload = { session_id: "thread-1", hook_event_name: event }
      await recordHook(ctx, payload, "", () => {
        reads++
        return null
      })
      expect(reads).toBe(1)
      expect([...fs.files.keys()].some((path) => basename(path) === "hook.json")).toBe(true)
      expect([...fs.files.keys()].some((path) => basename(path) === "process.json")).toBe(false)
      await recordHook(ctx, payload, "", () => {
        reads++
        return 4242
      })
      expect(reads).toBe(2)
      expect((await readLive(ctx, task, probe({}, new Set([4242]))))?.process).toBe("alive")
    }
  })

  test("stale CLI and hook selectors never recreate a removed task's live files", async () => {
    const { ctx, task, fs } = setup({ CODEX_THREAD_ID: "thread-1" })
    await fs.remove(task.dir)
    await fs.remove(task.runtimeDir)
    await recordCall(ctx, "wait", [], ok({ event: "removed", stop: true }), () => 4242)
    await recordHook(ctx, pre("late-tool", "git status"), "PreToolUse", () => 4242)
    expect(await fs.exists(task.runtimeDir)).toBe(false)
  })
  test.skipIf(process.platform === "win32")(
    "a hook finds its agent by asking about each process, never for the table of every process",
    async () => {
      const { ctx } = setup({ CODEX_THREAD_ID: "thread-1" })
      const asked: string[][] = []
      const spawn = spyOn(childProcess, "spawnSync").mockImplementation(((
        _command: string,
        args: readonly string[],
      ) => {
        asked.push([...args])
        return { status: 0, stdout: `${args.at(-1)} 1 /opt/bin/codex\n`, stderr: "" }
      }) as unknown as typeof childProcess.spawnSync)
      try {
        // A prompt is where a hook looks for its agent; the default way of looking is under test.
        await recordHook(
          ctx,
          { session_id: "thread-1", hook_event_name: "UserPromptSubmit" },
          "UserPromptSubmit",
        )
        expect(asked.filter((args) => args.includes("-axo"))).toEqual([])
      } finally {
        spawn.mockRestore()
      }
    },
  )
  test("hook identity ignores empty inherited markers but retains payload evidence", async () => {
    for (const blank of ["", " \t "]) {
      for (const [env, payload, expected] of [
        [{ CODEX_THREAD_ID: blank, CLAUDE_CODE_SESSION_ID: "s" }, {}, "claude-code"],
        [{ CODEX_THREAD_ID: "t", CLAUDE_CODE_SESSION_ID: blank }, {}, "codex"],
        [{ CODEX_THREAD_ID: blank, CLAUDE_CODE_SESSION_ID: "s" }, { turn_id: "turn" }, "codex"],
        [
          { CODEX_THREAD_ID: "t", CLAUDE_CODE_SESSION_ID: blank },
          { transcript_path: join(HOME, ".claude", "projects", "repo", "s.jsonl") },
          "claude-code",
        ],
      ] as const) {
        const { ctx, task } = setup(env)
        await recordHook(
          ctx,
          { session_id: "identity", hook_event_name: "SessionStart", ...payload },
          "SessionStart",
          () => 4242,
        )
        expect((await readLive(ctx, task, probe({}, new Set([4242]))))?.agent).toBe(expected)
      }
    }
  })

  test("a CLI call records the agent beyond its shell and tool runner, and sees it gone", async () => {
    const { ctx, task, fs } = setup({ CODEX_THREAD_ID: "cli-only" })
    const parents = new Map([
      [30, { pid: 20, name: "zsh" }],
      [20, { pid: 10, name: "node" }],
      [10, { pid: 1, name: "/opt/bin/codex" }],
    ])
    await recordCall(ctx, "next", [], ok({}), () =>
      agentProcess(true, { start: 30, parent: (pid) => parents.get(pid) ?? null }),
    )
    const path = [...fs.files.keys()].find((p) => basename(p) === "process.json") as string
    expect(JSON.parse(await ctx.fs.readFile(path)).pid).toBe(10)
    expect((await readLive(ctx, task, probe({}, new Set([10]))))?.process).toBe("alive")
    expect((await readLive(ctx, task, probe({}, new Set())))?.process).toBe("gone")
  })

  test("a CLI call of a hook-file agent keeps that agent's own session id, never Claude Code's", async () => {
    const { ctx, task, fs } = setup({ CURSOR_CONVERSATION_ID: "cursor-conversation" })
    await recordCall(ctx, "next", [], ok({}), () => 42)
    const path = [...fs.files.keys()].find((p) => basename(p) === "process.json") as string
    const row = JSON.parse(await ctx.fs.readFile(path))
    expect(row.agent).toBe("cursor")
    expect(row.sessionId).toBe("cursor-conversation")
    expect(task).toBeDefined()
  })

  test("hook process authority skips Windows command/check wrappers to the native lead", () => {
    const parents = new Map([
      [50, { pid: 40, name: "cmd.exe" }],
      [40, { pid: 30, name: "powershell.exe" }],
      [30, { pid: 20, name: "node.exe" }],
      [20, { pid: 1, name: "C:\\Users\\test\\Claude.EXE" }],
    ])
    expect(agentProcess(undefined, { start: 50, parent: (pid) => parents.get(pid) ?? null })).toBe(
      20,
    )
    expect(agentProcess(undefined, { start: 50, parent: () => null })).toBeNull()
  })

  test("managed native identity supersedes a legacy dead wrapper without hiding a real lead exit", async () => {
    const home = mkdtempSync(join(tmpdir(), "ql-live-owner-"))
    const fixture = setup({ CLAUDE_CODE_SESSION_ID: "thread-1" })
    fixture.task.runtimeDir = taskRuntimeDir(
      { ...fixture.ctx, home },
      repoIdFrom(fixture.commonDir),
      SLUG,
    )
    try {
      const lead = {
        pid: 20,
        processStart: "native-birth",
        pidDomain: "fixture",
        knownBy: "lead",
      } as const
      const run = createRun(home, {
        agent: "claude-code",
        cwd: fixture.repoRoot,
        purpose: { kind: "terminal" },
        idempotencyKey: "native-owner",
      })
      updateRun(home, run.id, run.generation, {
        nativeSession: "thread-1",
        taskRuntimeDir: fixture.task.runtimeDir,
        lead,
      })
      const ctx = {
        ...fixture.ctx,
        home,
        env: {
          ...fixture.ctx.env,
          get: (name: string) => (name === "QUALITYLAYER_RUN" ? run.id : fixture.ctx.env.get(name)),
        },
      }
      // The old release recorded the short-lived hook wrapper instead of this native lead.
      await recordHook(
        ctx,
        {
          session_id: "thread-1",
          hook_event_name: "PreToolUse",
          tool_name: "Bash",
          tool_use_id: "check",
          tool_input: { command: "MSBuild.exe" },
        },
        "",
        () => 50,
        true,
      )
      const now = fixture.clock.now()
      const project = (signals: Awaited<ReturnType<typeof readLive>>) =>
        summary({
          stage: "verify",
          action: null,
          openItems: 0,
          live: { signals, progress: null, needs: [], refusal: null, question: null },
        })
      for (const alive of [new Set([20]), new Set([20, 40, 50])]) {
        const signals = await readLive(ctx, fixture.task, {
          ...probe({}, alive),
          identity: (identity) =>
            identity.pid === 20 && identity.processStart === "native-birth" ? "live" : "dead",
        })
        expect(signals?.process).toBe("alive")
        expect(shellStatus(project(signals), now).state).toBe("working")
        expect(notificationsOf([project(signals)], now)).toEqual([])
        expect(liveNoticeOf(project(signals), now)).toBeNull()
      }
      for (const event of ["SubagentStart", "SubagentStop"])
        await recordHook(
          ctx,
          { session_id: "thread-1", hook_event_name: event, agent_id: "helper-check" },
          "",
          () => 40,
          true,
        )
      const afterHelper = await readLive(ctx, fixture.task, {
        ...probe({}, new Set([20])),
        identity: () => "live",
      })
      expect(afterHelper?.agents[0]?.stopped).toBe(now)
      expect(liveNoticeOf(project(afterHelper), now)).toBeNull()
      const dead = await readLive(ctx, fixture.task, {
        ...probe({}, new Set([20, 50])),
        identity: () => "dead",
      })
      expect(dead?.process).toBe("gone")
      expect(shellStatus(project(dead), now).state).toBe("stopped")
      expect(notificationsOf([project(dead)], now)[0]?.target.itemId).toBe("continue")
      // Confirmed-only OS notifications wait for the 2-second debounce hold before firing.
      expect(liveNoticeOf(project(dead), now)).toBeNull()
      expect(liveNoticeOf(project(dead), now + 2_000)?.title).toBe("Claude Code quit unexpectedly")
      const unknown = await readLive(ctx, fixture.task, {
        ...probe({}, new Set([50])),
        identity: () => "unverified",
      })
      expect(unknown?.process).toBe("unknown")
      updateRun(home, run.id, run.generation, { nativeSession: "different-session" })
      const unrelated = await readLive(ctx, fixture.task, {
        ...probe({}, new Set([20])),
        identity: () => "live",
      })
      expect(unrelated?.process).toBe("gone")
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  test("a CLI call outside an agent never records a terminal or tool process", async () => {
    const { ctx, fs } = setup({ CODEX_THREAD_ID: "inherited-session", TERM_SESSION_ID: "terminal" })
    await recordCall(ctx, "next", [], ok({}), () =>
      agentProcess(true, { start: 30, parent: () => ({ pid: 1, name: "zsh" }) }),
    )
    expect([...fs.files.keys()].some((p) => basename(p) === "process.json")).toBe(false)
  })

  test("a CLI call without native session variables still observes its owning agent", async () => {
    const { ctx, task } = setup()
    await recordCall(ctx, "progress", ["build"], ok({}), () =>
      agentProcess(true, { start: 10, parent: () => ({ pid: 1, name: "claude-code" }) }),
    )
    expect((await readLive(ctx, task, probe({}, new Set([10]))))?.process).toBe("alive")
    expect((await readLive(ctx, task, probe({}, new Set())))?.process).toBe("gone")
  })

  test("a CLI-only resumed session replaces stale process records with its current client", async () => {
    const { ctx, clock, task, fs } = setup({ CODEX_THREAD_ID: "cli-resume" })
    await recordCall(ctx, "next", [], ok({}), () => 42)
    const path = [...fs.files.keys()].find((p) => basename(p) === "process.json") as string
    const first = JSON.parse(await ctx.fs.readFile(path))
    await ctx.fs.writeFile(path, JSON.stringify({ ...first, pid: 2_147_483_647 }))
    await clock.sleep(1000)
    await recordCall(ctx, "question", ["poll"], ok({}), () => 42)
    const resumed = JSON.parse(await ctx.fs.readFile(path))
    expect(resumed.pid).toBe(first.pid)
    expect(resumed.at).toBe(clock.now())
    expect((await readLive(ctx, task, probe({}, new Set([first.pid]))))?.process).toBe("alive")

    await ctx.fs.writeFile(path, JSON.stringify({ ...resumed, pid: process.pid }))
    await recordCall(ctx, "comments", ["take"], ok({}), () => 42)
    expect(JSON.parse(await ctx.fs.readFile(path)).pid).toBe(42)
  })

  test("a tool call runs from PreToolUse to PostToolUse, and the process and transcript are kept", async () => {
    const { ctx, clock, task } = setup()
    await recordHook(ctx, pre("call_1", "bun test tests/builder/state"), "PreToolUse", () => 4242)
    let live = await readLive(ctx, task, probe({ [TRANSCRIPT]: clock.now() }, new Set([4242])))
    expect(live?.agent).toBe("codex")
    expect(live?.tool?.words).toBe("Running bun test tests/builder/state")
    expect(live?.hook?.words).toBe("bun test tests/builder/state started")
    expect(live?.process).toBe("alive")
    expect(live?.transcript).toBe(clock.now())

    // Ten minutes into the test run nothing else happened: not quiet, a command runs.
    await clock.sleep(10 * 60_000)
    live = await readLive(ctx, task, probe({}, new Set([4242])))
    expect(livenessOf(live as NonNullable<typeof live>, clock.now()).state).toBe("working")

    await recordHook(
      ctx,
      { ...pre("call_1", "bun test"), hook_event_name: "PostToolUse" },
      "PostToolUse",
    )
    live = await readLive(ctx, task, probe({}, new Set([4242])))
    expect(live?.tool).toBeNull()
    await clock.sleep(QUIET_MS + 1000)
    expect(livenessOf(live as NonNullable<typeof live>, clock.now()).state).toBe("quiet")
    // The process went away: stopped, not quiet.
    live = await readLive(ctx, task, probe({}, new Set()))
    expect(livenessOf(live as NonNullable<typeof live>, clock.now())).toMatchObject({
      state: "stopped",
      why: "crashed",
    })
  })

  test("the question's heartbeat names its `ask`: when, whether it waits and whether it lives", async () => {
    const { ctx, clock, task } = setup()
    const at = clock.now()
    await ctx.fs.mkdir(task.runtimeDir)
    await ctx.fs.writeFile(
      join(task.runtimeDir, QUESTION_HEARTBEAT),
      JSON.stringify({ at, id: "q7", pid: 515, waiting: true }),
    )
    let live = await readLive(ctx, task, probe({}, new Set([515])))
    expect(live?.question).toBe(at)
    expect(live?.ask).toEqual({ at, waiting: true, alive: true })
    live = await readLive(ctx, task, probe({}, new Set()))
    expect(live?.ask).toEqual({ at, waiting: true, alive: false })
  })

  test("Stop, SessionEnd and a permission prompt end the turn; a later tool call takes it back", async () => {
    const { ctx, clock, task } = setup()
    await recordHook(ctx, pre("c1", "ls"), "PreToolUse", () => 7)
    await recordHook(
      ctx,
      { session_id: "thread-1", hook_event_name: "PermissionRequest", tool_name: "exec_command" },
      "",
    )
    let live = await readLive(ctx, task, probe({}, new Set([7])))
    expect(live?.end?.kind).toBe("permission")
    expect(livenessOf(live as NonNullable<typeof live>, clock.now()).state).toBe("permission")
    await clock.sleep(5000)
    await recordHook(ctx, { ...pre("c1", "ls"), hook_event_name: "PostToolUse" }, "PostToolUse")
    live = await readLive(ctx, task, probe({}, new Set([7])))
    expect(live?.end).toBeNull()
    await recordHook(ctx, { session_id: "thread-1", hook_event_name: "Stop" }, "")
    live = await readLive(ctx, task, probe({}, new Set([7])))
    expect(live?.end?.kind).toBe("turn-end")
    await recordHook(
      ctx,
      { session_id: "thread-1", hook_event_name: "SessionEnd", reason: "exit" },
      "",
    )
    live = await readLive(ctx, task, probe({}, new Set()))
    expect(livenessOf(live as NonNullable<typeof live>, clock.now())).toMatchObject({
      state: "stopped",
      why: "ended",
    })
  })

  test.each([true, false])(
    "Codex's own record ends the turn when its Stop hook was slow or never ran (hook: %s)",
    async (hooked) => {
      const { ctx, clock, task } = setup()
      const row = (type: string) => JSON.stringify({ type: "event_msg", payload: { type } })
      await recordHook(ctx, pre("c1", "ls"), "PreToolUse", () => 7)
      await recordHook(ctx, { ...pre("c1", "ls"), hook_event_name: "PostToolUse" }, "", () => 7)
      if (hooked) await recordHook(ctx, { session_id: "thread-1", hook_event_name: "Stop" }, "")
      await clock.sleep(12_000)
      const at = clock.now()
      const stateOf = async (...rows: string[]) => {
        const tail = `${rows.join("\n")}\n`
        const seen = probe({ [TRANSCRIPT]: at }, new Set([7]), { [TRANSCRIPT]: tail })
        const live = await readLive(ctx, task, seen)
        return livenessOf(live as NonNullable<typeof live>, clock.now())
      }
      expect(await stateOf(row("task_complete"), row("token_count"))).toMatchObject({
        state: "turn-end",
        at,
      })
      expect((await stateOf(row("task_complete"), row("task_started"))).state).toBe("working")
      expect((await stateOf(row("task_started"), row("agent_message"))).state).toBe("working")
      // The person's next message takes the turn back before the record grows.
      await clock.sleep(1000)
      await recordHook(
        ctx,
        { session_id: "thread-1", hook_event_name: "UserPromptSubmit" },
        "",
        () => 7,
      )
      expect((await stateOf(row("task_complete"))).state).toBe("working")
    },
  )

  test("a status notification mentioning permission does not ask the person to act", async () => {
    const { ctx, task } = setup()
    await recordHook(
      ctx,
      {
        hook_event_name: "Notification",
        session_id: "s1",
        notification_type: "idle_prompt",
        message: "Waiting for your input after updating permissions",
      },
      "",
      () => 9,
    )
    const live = await readLive(ctx, task, probe({}, new Set([9])))
    expect(live?.end?.kind).toBe("turn-end")
  })

  test("the agent's own question dialog is no permission request, whatever its hooks call it", async () => {
    const { ctx, task } = setup()
    const say = (payload: Record<string, unknown>) =>
      recordHook(ctx, { session_id: "s1", ...payload }, "", () => 9)
    const end = async () => (await readLive(ctx, task, probe({}, new Set([9]))))?.end ?? null
    await say({
      hook_event_name: "PreToolUse",
      tool_name: "AskUserQuestion",
      tool_use_id: "ask-1",
      tool_input: {},
    })
    const prompt = { hook_event_name: "Notification", notification_type: "permission_prompt" }
    await say({ ...prompt, message: "Claude needs your permission to use AskUserQuestion" })
    expect(await end()).toBeNull()
    await say({ ...prompt, message: "Claude Code needs your attention" })
    expect(await end()).toBeNull()
    await say({ hook_event_name: "PermissionRequest", tool_name: "AskUserQuestion" })
    expect(await end()).toBeNull()
    // Another tool's permission still counts, also beside an open question.
    await say({ ...prompt, message: "Claude needs your permission to use Bash" })
    expect((await end())?.kind).toBe("permission")
  })

  test("a generic notification preserves an active permission until the tool resumes", async () => {
    const { ctx, task, clock } = setup()
    await recordHook(ctx, { session_id: "s1", hook_event_name: "PermissionRequest" }, "", () => 9)
    await clock.sleep(1000)
    await recordHook(
      ctx,
      {
        session_id: "s1",
        hook_event_name: "Notification",
        notification_type: "status",
        message: "Updated permissions while waiting for your input.",
      },
      "",
      () => 9,
    )
    let live = await readLive(ctx, task, probe({}, new Set([9])))
    expect(live?.end?.kind).toBe("permission")
    await clock.sleep(1000)
    await recordHook(
      ctx,
      {
        session_id: "s1",
        hook_event_name: "PostToolUse",
        tool_name: "Bash",
        tool_input: { command: "qualitylayer progress 'working' --for T1" },
      },
      "",
      () => 9,
    )
    live = await readLive(ctx, task, probe({}, new Set([9])))
    expect(live?.end).toBeNull()
  })

  test.each([false, true])(
    "Claude Code's Notification and Esc transcript with custom config root %s",
    async (custom) => {
      const claudeRoot = custom ? join(HOME, "profiles", "Claude custom") : join(HOME, ".claude")
      const { ctx, task } = setup(custom ? { CLAUDE_CONFIG_DIR: claudeRoot } : {})
      const claudeTranscript = join(claudeRoot, "projects", "-repo", "s1.jsonl")
      nodeFs.mkdirSync(dirname(claudeTranscript), { recursive: true })
      nodeFs.writeFileSync(claudeTranscript, "{}\n")
      await recordHook(
        ctx,
        {
          hook_event_name: "Notification",
          session_id: "s1",
          transcript_path: claudeTranscript,
          notification_type: "permission_prompt",
          message: "Claude needs your permission to use Bash",
        },
        "",
        () => 9,
      )
      let live = await readLive(ctx, task, probe({}, new Set([9])))
      expect(live?.agent).toBe("claude-code")
      expect(live?.end?.kind).toBe("permission")
      const tail = `${JSON.stringify({ type: "user", message: { content: [{ type: "text", text: "[Request interrupted by user for tool use]" }] } })}\n`
      live = await readLive(
        ctx,
        task,
        probe({ [claudeTranscript]: ctx.clock.now() + 2000 }, new Set([9]), {
          [claudeTranscript]: tail,
        }),
      )
      expect(live?.end?.kind).toBe("interrupted")
      expect(
        interruptedIn(
          `${JSON.stringify({ type: "event_msg", payload: { type: "turn_aborted" } })}\n`,
        ),
      ).toBe(true)
      expect(interruptedIn(`${tail}${JSON.stringify({ type: "assistant", message: {} })}\n`)).toBe(
        false,
      )
    },
  )

  test("a CLI call finds Claude's configured transcript and detects its interruption", async () => {
    const root = join(HOME, "profiles", "Claude custom")
    const { ctx, fs, clock, task } = setup({
      CLAUDE_CONFIG_DIR: root,
      CLAUDE_CODE_SESSION_ID: "custom-session",
    })
    const transcript = join(
      root,
      "projects",
      ctx.env.cwd().replace(/[^a-zA-Z0-9]/g, "-"),
      "custom-session.jsonl",
    )
    nodeFs.mkdirSync(dirname(transcript), { recursive: true })
    nodeFs.writeFileSync(transcript, "{}\n")
    fs.files.set(transcript, "{}\n")
    await recordCall(ctx, "next", [], ok({}), () => 42)
    const at = clock.now() + 2000
    const tail = `${JSON.stringify({ type: "user", message: { content: [{ type: "text", text: "[Request interrupted by user for tool use]" }] } })}\n`
    const live = await readLive(
      ctx,
      task,
      probe({ [transcript]: at }, new Set([42]), { [transcript]: tail }),
    )
    expect(live?.agent).toBe("claude-code")
    expect(live?.transcript).toBe(at)
    expect(live?.end?.kind).toBe("interrupted")
  })

  test.each([false, true])(
    "a CLI call discovers a retained Codex rollout and prefers plain when present: %s",
    async (plain) => {
      const home = mkdtempSync(join(tmpdir(), "ql-live-codex-zst-"))
      try {
        const { ctx, fs } = setup({ CODEX_THREAD_ID: "retained-thread", CODEX_HOME: home })
        const directory = join(home, "sessions", "2026", "11", "11")
        nodeFs.mkdirSync(directory, { recursive: true })
        await fs.mkdir(directory)
        const original = join(directory, "rollout-2026-11-11T10-00-00-retained-thread.jsonl")
        const compressed = `${original}.zst`
        const header = `${JSON.stringify({ type: "session_meta", payload: { id: "retained-thread", cwd: ctx.env.cwd() } })}\n`
        nodeFs.writeFileSync(compressed, Bun.zstdCompressSync(Buffer.from(header)))
        await fs.writeFile(compressed, "only the directory entry is observed by recordCall")
        if (plain) {
          nodeFs.writeFileSync(original, header)
          await fs.writeFile(original, header)
        }
        await recordCall(ctx, "next", [], ok({}), () => 42)
        const path = [...fs.files.keys()].find(
          (name) => basename(name) === "process.json",
        ) as string
        const process = JSON.parse(await fs.readFile(path))
        expect(process.transcript).toBe(nodeFs.realpathSync(plain ? original : compressed))
        expect(process.sessionId).toBe("retained-thread")
        expect(process.agent).toBe("codex")
        expect((await readCompressedHead(compressed, 4096))?.text).toBe(header)
        expect(ownTranscript(ctx, compressed)).toBe(nodeFs.realpathSync(compressed))
        expect(
          ownTranscript(
            ctx,
            join(HOME, ".claude", "projects", "rollout-retained-thread.jsonl.zst"),
          ),
        ).toBeNull()
        expect(ownTranscript(ctx, join(home, "sessions", "not-a-rollout.jsonl.zst"))).toBeNull()
      } finally {
        rmSync(home, { recursive: true, force: true })
      }
    },
  )

  test.each([".jsonl", ".jsonl.zst"])(
    "hook and CLI discovery reject an escaping native leaf: %s",
    async (extension) => {
      const root = nodeFs.realpathSync(mkdtempSync(join(tmpdir(), "ql-live-escape-")))
      try {
        const client = join(root, "client"),
          directory = join(client, "sessions", "2026", "11", "11")
        nodeFs.mkdirSync(directory, { recursive: true })
        const outside = join(root, "outside.jsonl")
        nodeFs.writeFileSync(outside, '{"type":"event_msg","payload":{"type":"turn_aborted"}}\n')
        const linked = join(directory, `rollout-2026-11-11T10-00-00-escape-thread${extension}`)
        nodeFs.symlinkSync(outside, linked)
        const hooked = setup({ CODEX_HOME: client, CODEX_THREAD_ID: "escape-thread" })
        expect(ownTranscript(hooked.ctx, linked)).toBeNull()
        await recordHook(
          hooked.ctx,
          { ...pre("escaped", "true"), session_id: "escape-thread", transcript_path: linked },
          "PreToolUse",
          () => 42,
        )
        const hookRecord = JSON.parse(
          await hooked.fs.readFile(
            join(hooked.task.runtimeDir, "live", keyOf("escape-thread"), "process.json"),
          ),
        )
        expect(hookRecord.transcript).toBeNull()
        const called = setup({ CODEX_HOME: client, CODEX_THREAD_ID: "escape-thread" })
        await called.fs.mkdir(directory)
        await called.fs.writeFile(linked, "directory entry only")
        await recordCall(called.ctx, "next", [], ok({}), () => 43)
        const cliRecord = JSON.parse(
          await called.fs.readFile(
            join(called.task.runtimeDir, "live", keyOf("escape-thread"), "process.json"),
          ),
        )
        expect(cliRecord.transcript).toBeNull()
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
  )

  test("canonical native paths retain valid client aliases and resist later alias retargeting", async () => {
    const root = nodeFs.realpathSync(mkdtempSync(join(tmpdir(), "ql-live-alias-")))
    try {
      const client = join(root, "client"),
        sessions = join(client, "sessions")
      nodeFs.mkdirSync(sessions, { recursive: true })
      const alias = join(root, "client-alias")
      nodeFs.symlinkSync(client, alias)
      const canonical = join(sessions, "rollout-contained.jsonl")
      nodeFs.writeFileSync(canonical, '{"type":"session_meta"}\n')
      const linked = join(alias, "sessions", "rollout-thread-1.jsonl")
      nodeFs.symlinkSync(canonical, linked)
      const fixture = setup({ CODEX_HOME: alias })
      expect(ownTranscript(fixture.ctx, linked)).toBe(canonical)
      await recordHook(
        fixture.ctx,
        { ...pre("alias", "true"), transcript_path: linked },
        "PreToolUse",
        () => 42,
      )
      const row = JSON.parse(
        await fixture.fs.readFile(
          join(fixture.task.runtimeDir, "live", keyOf("thread-1"), "process.json"),
        ),
      )
      expect(row.transcript).toBe(canonical)
      const outside = join(root, "outside.jsonl")
      nodeFs.writeFileSync(outside, '{"type":"event_msg","payload":{"type":"turn_aborted"}}\n')
      nodeFs.unlinkSync(linked)
      nodeFs.symlinkSync(outside, linked)
      expect(ownTranscript(fixture.ctx, linked)).toBeNull()
      expect(realProbe.tail(row.transcript, 8192)).toBe('{"type":"session_meta"}\n')
      expect(
        ownTranscript(fixture.ctx, join(root, "client-sibling", "sessions", "other.jsonl")),
      ).toBeNull()
      expect(ownTranscript(fixture.ctx, join(sessions, "..", "..", "outside.jsonl"))).toBeNull()
      expect(ownTranscript(fixture.ctx, join(sessions, "missing.jsonl"))).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a transcript outside the agent's own folder is never read", async () => {
    const { ctx, task } = setup()
    await recordHook(ctx, { ...pre("c", "ls"), transcript_path: "/etc/passwd.jsonl" }, "", () => 1)
    const seen: string[] = []
    await readLive(ctx, task, {
      mtime: (path) => {
        seen.push(path)
        return null
      },
      alive: () => true,
      tail: () => "",
    })
    expect(seen.some((p) => p.includes("passwd"))).toBe(false)
  })

  test("subagents are listed with their start and stop", async () => {
    const { ctx, clock, task } = setup()
    await recordHook(
      ctx,
      { session_id: "s", hook_event_name: "SubagentStart", agent_id: "a1", agent_type: "Explore" },
      "",
      () => 3,
    )
    await clock.sleep(60_000)
    await recordHook(ctx, { session_id: "s", hook_event_name: "SubagentStop", agent_id: "a1" }, "")
    const live = await readLive(ctx, task, probe({}, new Set([3])))
    expect(live?.agents).toEqual([
      { id: "a1", words: "Explore", started: clock.now() - 60_000, stopped: clock.now() },
    ])
  })

  test("Copilot: a helper's agentStop lists the helper as stopped and leaves the lead's turn open", async () => {
    const { ctx, task } = setup()
    const copilot = (extra: Record<string, unknown>) =>
      normalizeHookPayload(
        { sessionId: "thread-1", cwd: "/home/user/repo", stopReason: "end_turn", ...extra },
        "agentStop",
      ) as Record<string, unknown>
    await recordHook(ctx, pre("c1", "ls"), "PreToolUse", () => 7)
    await recordHook(
      ctx,
      copilot({ agentId: "helper-1", agentType: "explore", parentAgentId: "lead-1" }),
      "",
    )
    let live = await readLive(ctx, task, probe({}, new Set([7])))
    expect(live?.end).toBeNull()
    expect(live?.agents.map((agent) => agent.id)).toEqual(["helper-1"])
    expect(typeof live?.agents[0]?.stopped).toBe("number")
    await recordHook(ctx, copilot({}), "")
    live = await readLive(ctx, task, probe({}, new Set([7])))
    expect(live?.end?.kind).toBe("turn-end")
  })

  test("Cursor: its helper's subagentStart and subagentStop list the helper, and its Shell runs until it fails", async () => {
    const { ctx, clock, task } = setup()
    const cursor = (extra: Record<string, unknown>) =>
      normalizeHookPayload({
        conversation_id: "chat-1",
        session_id: "chat-1",
        workspace_roots: ["/home/user/repo"],
        ...extra,
      }) as Record<string, unknown>
    await recordHook(
      ctx,
      cursor({
        hook_event_name: "preToolUse",
        tool_name: "Shell",
        tool_input: { command: "bun test", cwd: "" },
        tool_use_id: "tool-1",
        cwd: "",
      }),
      "",
      () => 9,
    )
    await recordHook(
      ctx,
      cursor({
        hook_event_name: "subagentStart",
        subagent_id: "helper-1",
        subagent_type: "explore",
      }),
      "",
    )
    let live = await readLive(ctx, task, probe({}, new Set([9])))
    expect(live?.tool?.words).toContain("bun test")
    expect(live?.agents).toEqual([
      { id: "helper-1", words: "explore", started: clock.now(), stopped: null },
    ])
    await clock.sleep(1000)
    await recordHook(
      ctx,
      cursor({ hook_event_name: "subagentStop", subagent_id: "helper-1", status: "completed" }),
      "",
    )
    await recordHook(
      ctx,
      cursor({
        hook_event_name: "postToolUseFailure",
        tool_name: "Shell",
        tool_input: { command: "bun test", cwd: "" },
        tool_use_id: "tool-1",
        error_message: "Command failed",
      }),
      "",
    )
    live = await readLive(ctx, task, probe({}, new Set([9])))
    expect(live?.tool).toBeNull()
    expect(live?.agents[0]?.stopped).toBe(clock.now())
    expect(live?.end).toBeNull()
  })

  test("a session that is bound to no task leaves nothing", async () => {
    const mem = memCtx({ env: { HOME } })
    await recordHook(mem.ctx, pre("c", "ls"), "PreToolUse", () => 1)
    expect([...mem.fs.files.keys()].some((k) => k.includes(`${sep}live${sep}`))).toBe(false)
  })

  test("a workflow call owns the step; a helper's progress keeps it alive without taking it", async () => {
    const { ctx, clock, task } = setup({ CODEX_THREAD_ID: "owner-thread" })
    await recordCall(ctx, "next", [], ok({}), () => 42)
    const helper = {
      ...ctx,
      env: {
        ...ctx.env,
        get: (n: string) => (n === "CODEX_THREAD_ID" ? "helper" : ctx.env.get(n)),
      },
    }
    await clock.sleep(1000)
    await recordCall(helper, "progress", ["s3-abc", "writing the test"], ok({}))
    const owner = JSON.parse(await ctx.fs.readFile(join(task.runtimeDir, "live", "owner.json")))
    const live = await readLive(ctx, task, probe({}, new Set()))
    expect(live?.cli).toEqual({ at: clock.now(), command: "progress s3-abc" })
    expect(owner.at).toBe(clock.now() - 1000)
  })

  test.each(["question", "need", "wait", "comments", "validate"])(
    "a named %s visitor leaves the workflow owner and activity intact",
    async (command) => {
      const { ctx, clock, task, fs } = setup({ CODEX_THREAD_ID: "owner-thread" })
      await recordCall(ctx, "next", [], ok({}), () => 42)
      const ownerPath = join(task.runtimeDir, "live", "owner.json")
      const before = await fs.readFile(ownerPath)
      const visitor = {
        ...ctx,
        visitsTask: true,
        env: {
          ...ctx.env,
          get: (name: string) =>
            name === "CODEX_THREAD_ID" ? "visiting-coordinator" : ctx.env.get(name),
        },
      }
      await clock.sleep(1000)
      await recordCall(visitor, command, ["list"], ok({}), () => 43)
      expect(await fs.readFile(ownerPath)).toBe(before)
      expect(JSON.parse(await fs.readFile(join(task.runtimeDir, "live", "cli.json")))).toEqual({
        at: clock.now(),
        command: `${command} list`,
      })
      const visitingProcess = JSON.parse(
        await fs.readFile(
          join(task.runtimeDir, "live", keyOf("visiting-coordinator"), "process.json"),
        ),
      )
      expect(visitingProcess.pid).toBe(43)
      expect(visitingProcess.sessionId).toBe("visiting-coordinator")
      await fs.remove(ownerPath)
      await recordCall(visitor, command, [], ok({}), () => 43)
      expect(await fs.exists(ownerPath)).toBe(false)
    },
  )

  test("the recorded build lead takes over from a stopped planner without a process probe", async () => {
    const { ctx, task } = setup({ CODEX_THREAD_ID: "planner-thread" })
    await recordCall(ctx, "next", [], ok({}), () => 42)
    const builder = {
      ...ctx,
      env: {
        ...ctx.env,
        get: (name: string) => (name === "CODEX_THREAD_ID" ? "fresh-builder" : ctx.env.get(name)),
      },
    }
    const owner = async () =>
      JSON.parse(await ctx.fs.readFile(join(task.runtimeDir, "live", "owner.json"))).key
    await recordCall(builder, "build", ["start"], ok({}), () => null)
    expect(await owner()).toBe(keyOf("planner-thread"))
    const { noteBuildLead } = await import("../../src/core/next/build-lead.ts")
    await noteBuildLead(builder, task)
    await recordCall(builder, "build", ["start"], ok({}), () => null)
    expect(await owner()).toBe(keyOf("fresh-builder"))
  })

  test("a fresh build session takes the step with build start, after the planner ended", async () => {
    const { ctx, clock, task } = setup({ CODEX_THREAD_ID: "planner-thread" })
    await recordCall(ctx, "next", [], ok({}), () => 42)
    const builder = {
      ...ctx,
      env: {
        ...ctx.env,
        get: (n: string) => (n === "CODEX_THREAD_ID" ? "builder-thread" : ctx.env.get(n)),
      },
    }
    await clock.sleep(1000)
    await recordCall(builder, "build", ["start"], ok({}), () => 43)
    const owner = JSON.parse(await ctx.fs.readFile(join(task.runtimeDir, "live", "owner.json")))
    expect(owner.at).toBe(clock.now())
    // Its later calls that own nothing on their own keep it the owner.
    await clock.sleep(1000)
    await recordCall(builder, "check", ["slice", "1"], ok({}), () => 43)
    const kept = JSON.parse(await ctx.fs.readFile(join(task.runtimeDir, "live", "owner.json")))
    expect(kept.at).toBe(clock.now() - 1000)
  })

  test("a terminal call never takes ownership away from the agent", async () => {
    const { ctx, task } = setup({ CODEX_THREAD_ID: "owner-thread" })
    await recordCall(ctx, "comments", ["list"], ok({}), () => 42)
    const terminal = {
      ...ctx,
      env: {
        ...ctx.env,
        get: (name: string) =>
          name === "CODEX_THREAD_ID"
            ? undefined
            : name === "TERM_SESSION_ID"
              ? "terminal"
              : ctx.env.get(name),
      },
    }
    await recordCall(terminal, "comments", ["list"], ok({}), () => null)
    expect((await readLive(ctx, task, probe({}, new Set([42]))))?.process).toBe("alive")
  })

  test("a refusal is counted in a row, and the same call going through settles it", async () => {
    const { ctx, task } = setup()
    const refused = err({
      code: "validation_failed",
      message: "03-plan.md has errors",
      errors: [
        {
          line: 3,
          rule: "slices",
          message: "Slices 3 and 4 both change src/builder/worker.ts",
          fix_hint: "",
          severity: "error",
        },
      ],
    })
    await recordCall(ctx, "gate", ["open", "03-plan.md"], refused)
    expect(await readRefusal(ctx, task)).toMatchObject({
      lead: "Plan refused",
      words: "Slices 3 and 4 both change src/builder/worker.ts",
      count: 1,
    })
    await recordCall(ctx, "gate", ["open", "03-plan.md"], refused)
    expect((await readRefusal(ctx, task))?.count).toBe(2)
    // A bad argument is the agent's typo, not a refusal to count.
    await recordCall(ctx, "gate", ["open", "x"], err({ code: "bad_args", message: "no" }))
    expect((await readRefusal(ctx, task))?.count).toBe(2)
    await recordCall(ctx, "gate", ["open", "03-plan.md"], ok({}))
    expect(await readRefusal(ctx, task)).toBeNull()
  })

  test("a refusal keeps the number of errors the latest one named, whatever its count", async () => {
    const { ctx, task } = setup()
    const rule = (message: string, severity: "error" | "warning") => ({
      line: 3,
      rule: "slices",
      message,
      fix_hint: "",
      severity,
    })
    const refused = (messages: string[]) =>
      err({
        code: "validation_failed",
        message: "03-plan.md has errors",
        errors: [
          ...messages.map((m) => rule(m, "error")),
          rule("a warning is not an error to fix", "warning"),
        ],
      })
    const twice = refused(["first", "second"])
    for (let i = 0; i < 3; i++) await recordCall(ctx, "gate", ["open", "03-plan.md"], twice)
    expect(await readRefusal(ctx, task)).toMatchObject({ count: 3, errors: 2 })
    await recordCall(ctx, "gate", ["open", "03-plan.md"], refused(["only"]))
    expect(await readRefusal(ctx, task)).toMatchObject({ count: 4, errors: 1 })
    await recordCall(ctx, "gate", ["open", "x"], err({ code: "wrong_checkout", message: "no" }))
    expect(await readRefusal(ctx, task)).toMatchObject({ errors: 1 })
  })

  test("tool words", () => {
    expect(toolWords("Bash", { command: "bun test tests/a" }, "start")).toEqual({
      now: "Running bun test tests/a",
      hook: "bun test tests/a started",
    })
    expect(toolWords("Read", { file_path: "/r/src/pg/client.ts" }, "end").hook).toBe(
      "read client.ts",
    )
    expect(toolWords("Task", { description: "Kare IAM tokens" }, "start").hook).toBe(
      "started an agent, Kare IAM tokens",
    )
  })

  test("shell status describes the command without its environment or executable folder", () => {
    expect(
      toolWords(
        "exec_command",
        {
          cmd: "HOME='/tmp/isolated home' QUALITYLAYER_HOME=/tmp/state /tmp/bin/qualitylayer question poll",
        },
        "start",
      ),
    ).toEqual({
      now: "Running qualitylayer question poll",
      hook: "qualitylayer question poll started",
    })
    expect(toolWords("Bash", { command: "env TOKEN=private bun test tests/a" }, "end")).toEqual({
      now: "Running bun test tests/a",
      hook: "bun test tests/a ran",
    })
    expect(
      toolWords("Bash", { command: 'Q=/tmp/bin/qualitylayer; "$Q" next --json' }, "start"),
    ).toEqual({ now: "Running a command", hook: "a command" })
    expect(
      toolWords(
        "Bash",
        {
          command:
            'export SWC_NATIVE_BINDING_CACHE="/tmp/cache with spaces"; /tmp/bin/qualitylayer commit slice 4',
        },
        "start",
      ),
    ).toEqual({
      now: "Running qualitylayer commit slice 4",
      hook: "qualitylayer commit slice 4 started",
    })
    expect(
      toolWords(
        "Bash",
        { command: "export TOKEN='private' && export CACHE=/tmp; bun test" },
        "end",
      ),
    ).toEqual({ now: "Running bun test", hook: "bun test ran" })
    expect(
      toolWords(
        "bash",
        { command: "cd /private/var/folders/trip-split && qualitylayer plan draft --json" },
        "start",
      ),
    ).toEqual({
      now: "Running qualitylayer plan draft --json",
      hook: "qualitylayer plan draft --json started",
    })
    expect(toolWords("bash", { command: 'cd "/tmp/my repo"; python3 -m unittest' }, "end")).toEqual(
      { now: "Running python3 -m unittest", hook: "python3 -m unittest ran" },
    )
    expect(toolWords("update_steps", {}, "end")).toEqual({
      now: "Updating its task list",
      hook: "updated its task list",
    })
  })

  test("Antigravity hooks map read/search/subagent tools, update_steps todos, and PreInvocation modelWaiting", async () => {
    const readPayload = normalizeHookPayload(
      {
        conversationId: "ag-session-1",
        toolCall: { id: "c1", name: "read_file", args: { Path: "/repo/trip_split/ledger.py" } },
      },
      "PreToolUse",
    )
    expect(readPayload?.tool_name).toBe("read")
    expect((readPayload?.tool_input as Record<string, unknown>)?.file_path).toBe(
      "/repo/trip_split/ledger.py",
    )
    const subagentPayload = normalizeHookPayload(
      {
        conversationId: "ag-session-1",
        toolCall: { id: "c2", name: "invoke_subagent", args: { Role: "Verify judge" } },
      },
      "PreToolUse",
    )
    expect(subagentPayload?.tool_name).toBe("agent")
    expect(
      toolWords(String(subagentPayload?.tool_name), subagentPayload?.tool_input, "start"),
    ).toEqual({
      now: "Starting an agent: Verify judge",
      hook: "started an agent, Verify judge",
    })

    const { ctx, repoRoot, task } = setup({ ANTIGRAVITY_CONVERSATION_ID: "ag-session-1" })
    const stepsPayload = normalizeHookPayload(
      {
        conversationId: "ag-session-1",
        workspacePaths: [repoRoot],
        toolCall: {
          id: "steps-1",
          name: "update_steps",
          args: {
            steps: [
              { title: "Inspect repo", status: "done" },
              { title: "Draft the Plan", status: "in_progress" },
              { title: "Skip me", status: "skipped" },
              { title: "Open gate", status: "pending" },
            ],
          },
        },
        result: { output: "OK" },
      },
      "PostToolUse",
    )
    await recordHook(ctx, stepsPayload as never, "PostToolUse", () => 4242)
    await recordHook(
      ctx,
      {
        session_id: "ag-session-1",
        cwd: repoRoot,
        hook_event_name: "PreInvocation",
      },
      "PreInvocation",
      () => 4242,
    )
    const live = await readLive(ctx, task, probe({}, new Set([4242])))
    expect(live?.modelWaiting).toBe(true)
    expect(live?.todo?.items).toEqual([
      { text: "Inspect repo", state: "done" },
      { text: "Draft the Plan", state: "now" },
      { text: "Open gate", state: "next" },
    ])
  })

  test("a planned restart advancing generation never reports quit unexpectedly (QL-52)", async () => {
    const home = mkdtempSync(join(tmpdir(), "ql-live-restart-"))
    const fixture = setup({ COPILOT_CLI: "1", QUALITYLAYER_SESSION: "copilot-s1" })
    fixture.task.runtimeDir = taskRuntimeDir(
      { ...fixture.ctx, home },
      repoIdFrom(fixture.commonDir),
      SLUG,
    )
    try {
      const lead1 = {
        pid: 101,
        processStart: "gen1",
        pidDomain: "fixture",
        knownBy: "lead",
      } as const
      const run = createRun(home, {
        agent: "copilot",
        cwd: fixture.repoRoot,
        purpose: { kind: "task", task: SLUG },
        idempotencyKey: "copilot-restart",
      })
      updateRun(home, run.id, run.generation, {
        nativeSession: "copilot-s1",
        taskRuntimeDir: fixture.task.runtimeDir,
        lead: lead1,
        status: "running",
      })
      const ctx = {
        ...fixture.ctx,
        home,
        env: {
          ...fixture.ctx.env,
          get: (name: string) => (name === "QUALITYLAYER_RUN" ? run.id : fixture.ctx.env.get(name)),
        },
      }
      await recordHook(
        ctx,
        { session_id: "copilot-s1", hook_event_name: "PreToolUse", tool_name: "bash" },
        "",
        () => 101,
        true,
      )
      // Simulate planned restart moving to generation 2 while generation 1's PID is already gone.
      updateRun(home, run.id, run.generation, {
        status: "stopped",
        guardedRestart: { sequence: 1, valid: true },
      })
      const { nextGeneration } = await import("../../src/core/run/registry.ts")
      nextGeneration(home, run.id, run.generation, { status: "starting" })
      const now = fixture.clock.now()
      const duringRestart = await readLive(ctx, fixture.task, {
        ...probe({}, new Set()),
        identity: () => "dead",
      })
      expect(duringRestart?.process).toBe("alive")
      const liveness = livenessOf(duringRestart as NonNullable<typeof duringRestart>, now)
      expect(liveness.state).toBe("working")
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})
