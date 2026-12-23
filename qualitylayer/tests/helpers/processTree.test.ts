import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type NativeProcess, nativeProcess } from "../../src/core/run/processes.ts"
import {
  killTree,
  killTreeAndWait,
  killTreeAndWaitSync,
  processesNaming,
  settleProcessesIn,
  stopWindowsTree,
} from "./processTree.ts"

const identity = (pid: number, parent: number, nativeStart = `fixture:${pid}`): NativeProcess => ({
  pid,
  parent,
  pgid: 1,
  uid: 1,
  nativeStart,
  processStart: "fixture",
  zombie: false,
})

test("Windows cleanup does not invoke taskkill for an already exited owned process", () => {
  let signals = 0
  expect([
    ...stopWindowsTree(10, identity(10, 1), {
      birth: () => null,
      terminate: () => {
        signals++
        return { status: 128 }
      },
      now: () => 0,
    }),
  ]).toEqual([])
  expect(signals).toBe(0)
})

for (const change of ["saved", "during-read"] as const)
  test(`Windows cleanup refuses a ${change} reused parent before taskkill`, () => {
    let reads = 0
    let signals = 0
    expect(() => [
      ...stopWindowsTree(10, identity(10, 1, "old"), {
        birth: () => (change === "saved" || ++reads > 1 ? "replacement" : "old"),
        terminate: () => {
          signals++
          return { status: 0 }
        },
        now: () => 0,
      }),
    ]).toThrow(change === "saved" ? "no longer matches" : "changed before cleanup")
    expect(signals).toBe(0)
  })

test("Windows cleanup preserves unreadable identity failure without signaling", () => {
  let signals = 0
  const denied = new Error("OpenProcess access denied")
  expect(() => [
    ...stopWindowsTree(10, undefined, {
      birth: () => {
        throw denied
      },
      terminate: () => {
        signals++
        return { status: 0 }
      },
      now: () => 0,
    }),
  ]).toThrow(denied)
  expect(signals).toBe(0)
})

for (const gone of [false, true])
  test(`Windows taskkill refusal ${gone ? "accepts a verified concurrent exit" : "keeps a live process failure"}`, () => {
    let reads = 0
    const finish = () => [
      ...stopWindowsTree(10, identity(10, 1, "old"), {
        birth: () => (++reads > 2 && gone ? null : "old"),
        terminate: () => ({ status: 128 }),
        now: () => 0,
      }),
    ]
    if (gone) expect(finish()).toEqual([])
    else expect(finish).toThrow("could not be stopped (exit 128)")
  })

test("Windows taskkill timeout does not hide an unreadable live process", () => {
  let reads = 0
  const denied = new Error("OpenProcess access denied after taskkill")
  expect(() => [
    ...stopWindowsTree(10, undefined, {
      birth: () => {
        if (++reads > 2) throw denied
        return "old"
      },
      terminate: () => ({ status: null, error: new Error("taskkill timed out") }),
      now: () => 0,
    }),
  ]).toThrow(denied)
})

test("Windows cleanup waits only for the captured birth and never signals its replacement", () => {
  let reads = 0
  const signals: number[] = []
  expect([
    ...stopWindowsTree(10, undefined, {
      birth: () => (++reads > 2 ? "replacement" : "old"),
      terminate: (pid, timeoutMs) => {
        expect(timeoutMs).toBe(5000)
        signals.push(pid)
        return { status: 0 }
      },
      now: () => 0,
    }),
  ]).toEqual([])
  expect(signals).toEqual([10])
})

test("Windows cleanup keeps its existing five-second bound for a surviving process", () => {
  let clock = 0
  let signals = 0
  expect(() => [
    ...stopWindowsTree(10, undefined, {
      birth: () => "old",
      terminate: () => {
        signals++
        return { status: 0 }
      },
      now: () => clock++ * 1000,
    }),
  ]).toThrow("did not exit")
  expect(signals).toBe(1)
  expect(clock).toBe(6)
})

test("tree cleanup never signals a descendant whose precise identity changed", async () => {
  const parent = identity(1, 0)
  const descendant = identity(2, 1)
  const replacement = identity(2, 99, "fixture:replacement")
  let childReads = 0
  let stopped = false
  const signals: number[] = []
  await killTreeAndWait(1, undefined, {
    identity: (pid) =>
      pid === 1 ? (stopped ? null : parent) : ++childReads === 1 ? descendant : replacement,
    descendants: () => [2],
    signal: (pid) => {
      signals.push(pid)
      stopped = true
    },
    alive: (pid) => pid === 2 || !stopped,
  })
  expect(signals).toEqual([1])
})

test("tree capture refuses an unrelated identity before signaling anything", async () => {
  const signals: number[] = []
  await expect(
    killTreeAndWait(1, undefined, {
      identity: (pid) => identity(pid, pid === 1 ? 0 : 99),
      descendants: () => [2],
      signal: (pid) => {
        signals.push(pid)
      },
      alive: () => true,
    }),
  ).rejects.toThrow("no longer belongs")
  expect(signals).toEqual([])
})

test("a saved owned parent identity cannot authorize a reused PID", async () => {
  const signals: number[] = []
  await expect(
    killTreeAndWait(1, identity(1, 0, "fixture:old"), {
      identity: () => identity(1, 99, "fixture:replacement"),
      descendants: () => [],
      signal: (pid) => {
        signals.push(pid)
      },
      alive: () => true,
    }),
  ).rejects.toThrow("no longer matches")
  expect(signals).toEqual([])
})

test("an inactive native identity is not kept alive by its reserved PID", async () => {
  const signals: number[] = []
  await killTreeAndWait(1, identity(1, 0), {
    identity: () => null,
    descendants: () => {
      throw new Error("inactive parent must not be traversed")
    },
    signal: (pid) => signals.push(pid),
    alive: () => true,
  })
  expect(signals).toEqual([])
})

test("an inactive descendant cannot prevent cleanup of its recorded parent", async () => {
  let stopped = false
  const parent = identity(1, 0)
  const signals: number[] = []
  await killTreeAndWait(1, parent, {
    identity: (pid) => (pid === 1 && !stopped ? parent : null),
    descendants: () => [2],
    signal: (pid) => {
      signals.push(pid)
      stopped = true
    },
    alive: () => true,
  })
  expect(signals).toEqual([1])
})

test("a descendant that exits after capture cannot make its departed ancestor an ownership error", async () => {
  const parent = identity(1, 0)
  const descendant = identity(3, 2)
  let reads = 0
  let stopped = false
  const signals: number[] = []
  await killTreeAndWait(1, parent, {
    identity: (pid) =>
      pid === 1 ? (stopped ? null : parent) : pid === 3 && ++reads === 1 ? descendant : null,
    descendants: () => [3, 2],
    signal: (pid) => {
      signals.push(pid)
      stopped = true
    },
    alive: () => true,
  })
  expect(signals).toEqual([1])
  expect(reads).toBe(2)
})

test("a census descendant already adopted by init must verifiably exit before owned cleanup continues", async () => {
  const parent = identity(10, 0)
  const adopted = identity(3, 1)
  let reads = 0
  let stopped = false
  const signals: number[] = []
  await killTreeAndWait(10, parent, {
    identity: (pid) => {
      if (pid === 10) return stopped ? null : parent
      if (pid === 3) return ++reads <= 2 ? adopted : null
      return null
    },
    descendants: () => [3, 2],
    signal: (pid) => {
      expect(reads).toBe(3)
      signals.push(pid)
      stopped = true
    },
    alive: () => true,
  })
  expect(signals).toEqual([10])
  expect(reads).toBe(3)
})

test("waiting for an adopted descendant cannot preserve a replaced parent's authority", async () => {
  const parent = identity(10, 0)
  let reads = 0
  const signals: number[] = []
  await expect(
    killTreeAndWait(10, parent, {
      identity: (pid) => {
        if (pid === 10) return reads < 3 ? parent : identity(10, 99, "replacement")
        return ++reads <= 2 ? identity(3, 1) : null
      },
      descendants: () => [3],
      signal: (pid) => signals.push(pid),
      alive: () => true,
    }),
  ).rejects.toThrow("parent changed during tree capture")
  expect(signals).toEqual([])
})

test("a reused descendant PID cannot inherit a departed ancestor's authority", async () => {
  const parent = identity(1, 0)
  const descendant = identity(3, 2)
  const replacement = identity(3, 99, "fixture:replacement")
  let reads = 0
  let stopped = false
  const signals: number[] = []
  await killTreeAndWait(1, parent, {
    identity: (pid) =>
      pid === 1
        ? stopped
          ? null
          : parent
        : pid === 3
          ? ++reads === 1
            ? descendant
            : replacement
          : null,
    descendants: () => [3, 2],
    signal: (pid) => {
      signals.push(pid)
      stopped = true
    },
    alive: () => true,
  })
  expect(signals).toEqual([1])
})

test("a live descendant with a departed ancestor remains unverified before any signal", async () => {
  for (const unreadable of [false, true]) {
    const parent = identity(1, 0)
    const descendant = identity(3, 2)
    const signals: number[] = []
    let reads = 0
    await expect(
      killTreeAndWait(1, parent, {
        identity: (pid) => {
          if (pid === 1) return parent
          if (pid === 2) return null
          if (++reads > 1 && unreadable) throw new Error("live native identity unavailable")
          return descendant
        },
        descendants: () => [3, 2],
        signal: (pid) => signals.push(pid),
        alive: () => true,
      }),
    ).rejects.toThrow(unreadable ? "live native identity unavailable" : "no longer belongs")
    expect(signals).toEqual([])
  }
})

test("live unreadable native identities fail closed before any signal", async () => {
  for (const target of [1, 2]) {
    const signals: number[] = []
    await expect(
      killTreeAndWait(1, identity(1, 0), {
        identity: (pid) => {
          if (pid === target) throw new Error("live native identity unavailable")
          return identity(pid, 0)
        },
        descendants: () => [2],
        signal: (pid) => signals.push(pid),
        alive: () => true,
      }),
    ).rejects.toThrow("live native identity unavailable")
    expect(signals).toEqual([])
  }
})

test("losing the parent during capture cannot authorize a descendant signal", async () => {
  let reads = 0
  const signals: number[] = []
  await expect(
    killTreeAndWait(1, identity(1, 0), {
      identity: (pid) => (pid === 1 ? (++reads === 1 ? identity(1, 0) : null) : identity(2, 1)),
      descendants: () => [2],
      signal: (pid) => signals.push(pid),
      alive: () => true,
    }),
  ).rejects.toThrow("parent changed during tree capture")
  expect(signals).toEqual([])
})

test.skipIf(process.platform === "win32")(
  "the inventory never counts its own ps and lsof as processes left in the folder",
  () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "ql-inventory-")))
    const before = process.cwd()
    try {
      process.chdir(folder)
      expect(processesNaming(folder)).toEqual([])
    } finally {
      process.chdir(before)
      rmSync(folder, { recursive: true, force: true })
    }
  },
)

test("a parent that exits during capture with its tree is reaped, not an error", async () => {
  let reads = 0
  let childReads = 0
  const signals: number[] = []
  await killTreeAndWait(1, identity(1, 0), {
    identity: (pid) =>
      pid === 1
        ? ++reads === 1
          ? identity(1, 0)
          : null
        : ++childReads <= 2
          ? identity(2, 1)
          : null,
    descendants: () => [2],
    signal: (pid) => signals.push(pid),
    alive: () => false,
  })
  expect(signals).toEqual([])
})

test.skipIf(process.platform !== "darwin")(
  "the native reader excludes an owned unreaped zombie while kill zero still sees its PID",
  async () => {
    const python = Bun.which("python3")
    if (python === null) throw new Error("python3 is required for the owned native zombie proof")
    const parent = Bun.spawn(
      [
        python,
        "-u",
        "-c",
        "import os, sys\npid = os.fork()\nif pid == 0: os._exit(0)\nos.waitid(os.P_PID, pid, os.WEXITED | os.WNOWAIT)\nprint(pid, flush=True)\nsys.stdin.readline()\nos.waitpid(pid, 0)",
      ],
      { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
    )
    try {
      const child = Number(new TextDecoder().decode((await parent.stdout.getReader().read()).value))
      expect(child).toBeGreaterThan(0)
      expect(alive(child)).toBe(true)
      expect(nativeProcess(child)).toBeNull()
      await killTreeAndWait(child)
      expect(alive(child)).toBe(true)
      parent.stdin.write("reap\n")
      parent.stdin.end()
      expect(await parent.exited).toBe(0)
      expect(alive(child)).toBe(false)
    } finally {
      parent.stdin.end()
      if (alive(parent.pid)) parent.kill("SIGKILL")
      await parent.exited
    }
  },
)

for (const cleanup of [killTreeAndWait, killTreeAndWaitSync]) {
  test.skipIf(process.platform === "win32")(
    `${cleanup.name} ends the profile writer before fixture deletion and preserves a bystander`,
    async () => {
      const root = mkdtempSync(join(tmpdir(), "ql-tree-reap-"))
      const profile = join(root, "ql-artifact-chrome-fixture")
      mkdirSync(profile)
      const writer = `import { mkdirSync, writeFileSync } from 'node:fs';
      const profile=${JSON.stringify(profile)};
      const write=()=>{mkdirSync(profile,{recursive:true});writeFileSync(profile+'/owned','fixture')};
      write();process.stdout.write('ready');setInterval(write,1);`
      const parentScript = `const child=Bun.spawn([process.execPath,'-e',${JSON.stringify(writer)}],{stdout:'pipe',stderr:'inherit'});
      await child.stdout.getReader().read();process.stdout.write(String(child.pid));setInterval(()=>{},1000);`
      const parent = Bun.spawn([process.execPath, "-e", parentScript], {
        stdout: "pipe",
        stderr: "pipe",
      })
      const bystander = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
        stdout: "ignore",
        stderr: "ignore",
      })
      try {
        const child = Number(
          new TextDecoder().decode((await parent.stdout.getReader().read()).value),
        )
        expect(alive(child)).toBe(true)
        await cleanup(parent.pid)
        await parent.exited
        expect(await ended(child)).toBe(true)
        expect(alive(bystander.pid)).toBe(true)
        rmSync(root, { recursive: true, force: true })
        // A turn after deletion gives queued asynchronous filesystem work the chance to surface.
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(existsSync(root)).toBe(false)
      } finally {
        if (alive(parent.pid)) await cleanup(parent.pid)
        bystander.kill("SIGKILL")
        await Promise.all([parent.exited, bystander.exited])
        rmSync(root, { recursive: true, force: true })
      }
    },
  )
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

// The killed writer was the dead parent's own child, so until init reaps it (a runner's init can
// take a moment) it stays a zombie that kill(pid, 0) still sees but that can write nothing. It
// has ended once it is gone or the native reader no longer counts it as executable.
const ended = async (pid: number) => {
  for (let i = 0; i < 100; i++) {
    if (!alive(pid) || nativeProcess(pid) === null) return true
    await Bun.sleep(50)
  }
  return false
}

test.skipIf(process.platform === "win32")(
  "killing a process takes the processes it started and nothing else",
  async () => {
    const grandchild =
      "const c = Bun.spawn([process.execPath,'-e','setInterval(()=>{},1000)']); process.stdout.write(String(c.pid)); setInterval(()=>{},1000)"
    const parent = Bun.spawn([process.execPath, "-e", grandchild], {
      stdout: "pipe",
      stderr: "ignore",
    })
    const bystander = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
      stdout: "ignore",
      stderr: "ignore",
    })
    try {
      const reader = parent.stdout.getReader()
      const child = Number(new TextDecoder().decode((await reader.read()).value))
      expect(alive(child)).toBe(true)
      killTree(parent.pid)
      await parent.exited
      for (let i = 0; i < 40 && alive(child); i++) await Bun.sleep(50)
      expect(alive(child)).toBe(false)
      expect(alive(bystander.pid)).toBe(true)
    } finally {
      bystander.kill("SIGKILL")
      parent.kill("SIGKILL")
    }
  },
)

test.skipIf(process.platform === "win32")(
  "settling a folder waits for what names it, then ends what stays, and leaves others alone",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "ql-settle-"))
    try {
      const quick = Bun.spawn(["sh", "-c", "sleep 0.3; true", "quick", folder], {
        stdout: "ignore",
        stderr: "ignore",
      })
      const stubborn = Bun.spawn(["sh", "-c", "sleep 60; true", "stubborn", folder], {
        stdout: "ignore",
        stderr: "ignore",
      })
      const bystander = Bun.spawn(["sleep", "60"], {
        stdout: "ignore",
        stderr: "ignore",
      })
      try {
        const started = Date.now()
        await settleProcessesIn(folder, 1)
        expect(Date.now() - started).toBeGreaterThanOrEqual(250)
        await Promise.all([quick.exited, stubborn.exited])
        expect(alive(quick.pid)).toBe(false)
        expect(alive(stubborn.pid)).toBe(false)
        expect(alive(bystander.pid)).toBe(true)
      } finally {
        bystander.kill()
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  },
)

test.skipIf(process.platform === "win32")(
  "settling a folder ends the Cockpit its HOME lock names at once, and still waits for the rest",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "ql-settle-lock-"))
    try {
      const server = Bun.spawn(["sh", "-c", "sleep 60; true", "serve", folder], {
        stdout: "ignore",
        stderr: "ignore",
      })
      const quick = Bun.spawn(["sh", "-c", "sleep 0.5; true", "quick", folder], {
        stdout: "ignore",
        stderr: "ignore",
      })
      mkdirSync(join(folder, "home", ".qualitylayer"), { recursive: true })
      writeFileSync(
        join(folder, "home", ".qualitylayer", "cockpit.lock"),
        JSON.stringify({ pid: server.pid, port: 1, token: "t" }),
      )
      try {
        const started = Date.now()
        // Far longer than the test lasts: the Cockpit ends by its lock, not by the wait running out.
        await settleProcessesIn(folder, 30)
        const took = Date.now() - started
        expect(took).toBeGreaterThanOrEqual(400)
        expect(took).toBeLessThan(10_000)
        await Promise.all([server.exited, quick.exited])
        expect(alive(server.pid)).toBe(false)
        expect(alive(quick.pid)).toBe(false)
      } finally {
        server.kill("SIGKILL")
        quick.kill("SIGKILL")
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  },
)
