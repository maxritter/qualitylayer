import { expect, spyOn, test } from "bun:test"
import { existsSync } from "node:fs"
import * as fsPromises from "node:fs/promises"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { atomicWrite, withFileLock } from "../../src/file-lock.ts"

test("atomic native config replacement preserves its supplied mode and keeps the old file on failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-native-config-"))
  const file = join(root, "config.toml")
  try {
    await writeFile(file, "original\n", { mode: 0o640 })
    const originalMode = (await fsPromises.stat(file)).mode & 0o777
    await atomicWrite(file, 'approval_policy = "never"\nsandbox_mode = "danger-full-access"\n', {
      mode: originalMode,
    })
    expect((await fsPromises.stat(file)).mode & 0o777).toBe(originalMode)
    const previous = await readFile(file, "utf8")
    const rename = spyOn(fsPromises, "rename").mockRejectedValue(
      Object.assign(new Error("replacement refused"), { code: "EACCES" }),
    )
    try {
      await expect(atomicWrite(file, "incomplete\n", { mode: originalMode })).rejects.toThrow(
        "replacement refused",
      )
    } finally {
      rename.mockRestore()
    }
    expect(await readFile(file, "utf8")).toBe(previous)
    expect((await fsPromises.readdir(root)).sort()).toEqual(["config.toml"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test.skipIf(process.platform === "win32")(
  "native atomic replacement follows a file alias without replacing it, including a failed publish",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "ql-native-alias-"))
    const target = join(root, "chosen.toml"),
      alias = join(root, "config.toml")
    try {
      await writeFile(target, "original\n", { mode: 0o640 })
      await fsPromises.symlink("chosen.toml", alias)
      await atomicWrite(alias, "complete pair\n", { mode: 0o640, followSymlink: true })
      expect((await fsPromises.lstat(alias)).isSymbolicLink()).toBe(true)
      expect(await readFile(target, "utf8")).toBe("complete pair\n")
      expect((await fsPromises.stat(target)).mode & 0o777).toBe(0o640)
      const rename = spyOn(fsPromises, "rename").mockRejectedValue(
        Object.assign(new Error("alias publish refused"), { code: "EACCES" }),
      )
      try {
        await expect(atomicWrite(alias, "broken\n", { followSymlink: true })).rejects.toThrow(
          "alias publish refused",
        )
      } finally {
        rename.mockRestore()
      }
      expect((await fsPromises.lstat(alias)).isSymbolicLink()).toBe(true)
      expect(await readFile(target, "utf8")).toBe("complete pair\n")
      expect((await fsPromises.readdir(root)).sort()).toEqual(["chosen.toml", "config.toml"])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)

test("a lock that may not create its folder fails on a removed folder and brings nothing back", async () => {
  const root = await mkdtemp(join(tmpdir(), "qualitylayer-lock-"))
  const home = join(root, "home")
  try {
    // A late retention sweep whose home was removed after it checked: the lock must not recreate it.
    const error = await withFileLock(join(home, "retention.lock"), async () => "ran", {
      waitMs: 0,
      createParent: false,
    }).catch((cause: NodeJS.ErrnoException) => cause)
    expect((error as NodeJS.ErrnoException).code).toBe("ENOENT")
    expect(existsSync(home)).toBe(false)
    // The default still makes the folder it needs.
    expect(await withFileLock(join(home, "gate.lock"), async () => "held")).toBe("held")
    expect(existsSync(home)).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("workflow transactions serialize across actual processes", async () => {
  const root = await mkdtemp(join(tmpdir(), "qualitylayer-lock-"))
  try {
    const home = join(root, "home")
    await mkdir(home)
    const counter = join(root, "count")
    await writeFile(counter, "0")
    const module = join(import.meta.dir, "../../src/file-lock.ts")
    const source = `import {withFileLock} from ${JSON.stringify(module)};
      for (let i=0;i<5;i++) await withFileLock(process.argv[1], async () => {
        const n=Number(await Bun.file(process.argv[2]).text());
        await new Promise(r=>setTimeout(r,3));
        await Bun.write(process.argv[2],String(n+1));
      });`
    const children = Array.from({ length: 4 }, () =>
      Bun.spawn([process.execPath, "-e", source, join(root, "gate.lock"), counter], {
        env: { HOME: home, PATH: "/usr/bin:/bin" },
        stdout: "pipe",
        stderr: "pipe",
      }),
    )
    const outcomes = await Promise.all(
      children.map(async (child) => ({
        code: await child.exited,
        error: await new Response(child.stderr).text(),
      })),
    )
    expect(outcomes).toEqual(Array.from({ length: 4 }, () => ({ code: 0, error: "" })))
    expect(await readFile(counter, "utf8")).toBe("20")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/**
 * A live process that holds `lock` until the file `release` appears. Time itself is the only thing
 * the tests below move: the holder, the lock folder and its pid check are real.
 */
async function holder(root: string, lock: string, label?: string) {
  const release = join(root, "release")
  const module = join(import.meta.dir, "../../src/file-lock.ts")
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import {withFileLock} from ${JSON.stringify(module)};
       import {existsSync} from "node:fs";
       await withFileLock(process.argv[1], async()=>{console.log("held"); while(!existsSync(process.argv[2])) await new Promise(r=>setTimeout(r,10))}, ${label === undefined ? "{}" : `{label:${JSON.stringify(label)}}`});`,
      lock,
      release,
    ],
    { env: { HOME: join(root, "home"), PATH: "/usr/bin:/bin" }, stdout: "pipe", stderr: "pipe" },
  )
  const reader = child.stdout.getReader()
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("held")
  return { child, release: () => writeFile(release, "") }
}

/** The wait is measured with Date.now(): this moves it forward without waiting that long. */
function skewedClock() {
  const real = Date.now.bind(Date)
  let skew = 0
  const spy = spyOn(Date, "now").mockImplementation(() => real() + skew)
  return {
    advance: (ms: number) => {
      skew += ms
    },
    restore: () => spy.mockRestore(),
  }
}

test("a long wait outlasts a lock held past the default wait by a live process and names the holder once", async () => {
  const root = await mkdtemp(join(tmpdir(), "qualitylayer-lock-long-"))
  const clock = skewedClock()
  try {
    await mkdir(join(root, "home"))
    const lock = join(root, "check.lock")
    const held = await holder(root, lock, "check task T55")
    const lines: string[] = []
    const started = Date.now()
    let settled = false
    const waiting = withFileLock(lock, async () => "acquired", {
      waitMs: 60_000,
      onWait: (line) => lines.push(line),
    }).finally(() => {
      settled = true
    })
    // The holder is seen and named; then 12 seconds pass, longer than the default wait gives.
    for (let i = 0; i < 400 && lines.length === 0; i++) await Bun.sleep(10)
    expect(lines).toHaveLength(1)
    clock.advance(12_000)
    await Bun.sleep(150)
    expect(settled).toBe(false)
    await held.release()
    expect(await waiting).toBe("acquired")
    expect(Date.now() - started).toBeGreaterThan(10_000)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain("check task T55")
    expect(lines[0]).toContain(String(held.child.pid))
    expect(await held.child.exited).toBe(0)
  } finally {
    clock.restore()
    await rm(root, { recursive: true, force: true })
  }
})

test("the default wait still gives up after 10 seconds", async () => {
  const root = await mkdtemp(join(tmpdir(), "qualitylayer-lock-short-"))
  const clock = skewedClock()
  try {
    await mkdir(join(root, "home"))
    const lock = join(root, "check.lock")
    const held = await holder(root, lock)
    let settled = false
    const waiting = withFileLock(lock, async () => "acquired").then(
      () => "acquired",
      (cause: Error) => cause.message,
    )
    void waiting.then(() => {
      settled = true
    })
    // Once the wait has begun: just under 10 seconds it still waits; just over, it gives up.
    await Bun.sleep(100)
    clock.advance(8_000)
    await Bun.sleep(150)
    expect(settled).toBe(false)
    clock.advance(2_500)
    expect(await waiting).toContain("busy")
    await held.release()
    expect(await held.child.exited).toBe(0)
  } finally {
    clock.restore()
    await rm(root, { recursive: true, force: true })
  }
})

test("a crashed owner does not strand the next workflow transaction", async () => {
  const root = await mkdtemp(join(tmpdir(), "qualitylayer-lock-crash-"))
  try {
    const home = join(root, "home")
    await mkdir(home)
    const lock = join(root, "gate.lock")
    const module = join(import.meta.dir, "../../src/file-lock.ts")
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `import {withFileLock} from ${JSON.stringify(module)}; await withFileLock(process.argv[1], async()=>process.exit(17));`,
        lock,
      ],
      { env: { HOME: home, PATH: "/usr/bin:/bin" }, stdout: "pipe", stderr: "pipe" },
    )
    expect(await child.exited).toBe(17)
    expect(await withFileLock(lock, async () => "recovered")).toBe("recovered")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("on Windows a refused rename of the lock is contention to wait out, not a failed command", async () => {
  const root = await mkdtemp(join(tmpdir(), "qualitylayer-lock-win-"))
  const platform = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor
  const real = fsPromises.rename
  let refused = 0
  // Windows says EPERM while another process holds the lock directory or has just let go of it;
  // here the lock is already gone when the refusal is looked at, which once ended the command.
  const spy = spyOn(fsPromises, "rename").mockImplementation(async (from, to) => {
    if (refused < 3) {
      refused++
      throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" })
    }
    return real(from, to)
  })
  Object.defineProperty(process, "platform", { ...platform, value: "win32" })
  try {
    expect(await withFileLock(join(root, "gate.lock"), async () => "held")).toBe("held")
    expect(refused).toBe(3)
  } finally {
    Object.defineProperty(process, "platform", platform)
    spy.mockRestore()
    await rm(root, { recursive: true, force: true })
  }
})

test("an empty lock directory is recovered when Windows will not replace it", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-lock-empty-win-"))
  const lock = join(root, "gate.lock")
  await mkdir(lock)
  const platform = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor
  const realRename = fsPromises.rename
  const rename = spyOn(fsPromises, "rename").mockImplementation(async (from, to) => {
    if (to === lock && existsSync(lock))
      throw Object.assign(new Error("Windows cannot replace the lock directory"), { code: "EPERM" })
    return realRename(from, to)
  })
  Object.defineProperty(process, "platform", { ...platform, value: "win32" })
  try {
    expect(await withFileLock(lock, async () => "recovered", { waitMs: 30 })).toBe("recovered")
    expect(await fsPromises.readdir(root)).toEqual([])
  } finally {
    Object.defineProperty(process, "platform", platform)
    rename.mockRestore()
    await rm(root, { recursive: true, force: true })
  }
})

test("an empty lock reaper leaves a live owner that arrives before removal", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-lock-reaper-race-"))
  const lock = join(root, "gate.lock")
  const owner = join(lock, "00000000-0000-4000-8000-000000000000.json")
  await mkdir(lock)
  const platform = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor
  const realRename = fsPromises.rename
  const realRmdir = fsPromises.rmdir
  let raced = false
  const rename = spyOn(fsPromises, "rename").mockImplementation(async (from, to) => {
    if (to === lock && existsSync(lock))
      throw Object.assign(new Error("Windows cannot replace the lock directory"), {
        code: "EACCES",
      })
    return realRename(from, to)
  })
  const remove = spyOn(fsPromises, "rmdir").mockImplementation(async (path) => {
    if (path === lock && !raced) {
      raced = true
      await writeFile(owner, JSON.stringify({ pid: process.pid, label: "racing live owner" }))
    }
    return realRmdir(path)
  })
  Object.defineProperty(process, "platform", { ...platform, value: "win32" })
  let ran = false
  try {
    await expect(
      withFileLock(
        lock,
        async () => {
          ran = true
        },
        { waitMs: 30 },
      ),
    ).rejects.toThrow("busy")
    expect(raced).toBe(true)
    expect(ran).toBe(false)
    expect(JSON.parse(await readFile(owner, "utf8")).pid).toBe(process.pid)
  } finally {
    Object.defineProperty(process, "platform", platform)
    remove.mockRestore()
    rename.mockRestore()
    await rm(root, { recursive: true, force: true })
  }
})

test("candidate initialization failure preserves its error and removes its directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-lock-candidate-failure-"))
  const lock = join(root, "gate.lock")
  const failure = Object.assign(new Error("candidate fixture is out of space"), { code: "ENOSPC" })
  const realWrite = fsPromises.writeFile
  const write = spyOn(fsPromises, "writeFile").mockImplementation(async (file, data, options) => {
    if (typeof file === "string" && file.startsWith(`${lock}.candidate-`)) throw failure
    return realWrite(file, data, options)
  })
  let ran = false
  try {
    await expect(
      withFileLock(lock, async () => {
        ran = true
      }),
    ).rejects.toBe(failure)
    expect(ran).toBe(false)
    expect(await fsPromises.readdir(root)).toEqual([])
  } finally {
    write.mockRestore()
    await rm(root, { recursive: true, force: true })
  }
})
