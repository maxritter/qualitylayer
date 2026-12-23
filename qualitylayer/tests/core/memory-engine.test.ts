import { afterEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  lstat,
  lutimes,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import type { MemoryRecord } from "../../src/memory-contracts.ts"
import {
  createMemoryEngine,
  type MemoryEnginePayload,
  materializeMemoryEngine,
  timelineObservations,
} from "../../src/memory-engine/index.ts"
import { MEMORY_ENGINE_TOOLS, memoryEngineEnvironment } from "../../src/memory-engine/stdio.ts"
import { indexStorageLock, indexStorageUsage } from "../../src/memory-engine/storage.ts"

const homes: string[] = []
const engines: ReturnType<typeof createMemoryEngine>[] = []
async function temporary(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), "ql-memory-engine-test-"))
  homes.push(home)
  return home
}
afterEach(async () => {
  await Promise.all(engines.splice(0).map((engine) => engine.close()))
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})
function payload(bytes = Buffer.from("fixture")): MemoryEnginePayload {
  return {
    version: "test",
    target: `${process.platform}-${process.arch}`,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: async () => bytes,
  }
}
const record = (id: string, project = "project", revision = 1): MemoryRecord => ({
  schema: 1,
  id,
  project,
  revision,
  origin: "device",
  kind: "decision",
  title: "SQLite transactions",
  content: "Use transactional writes for durable indexed project memory.",
  tags: [],
  files: [],
  source: "manual",
  evidence: null,
  visibility: "private",
  state: "active",
  createdAt: 1,
  updatedAt: revision,
})
async function fake(
  home: string,
  behavior: "timeout" | "malformed" | "oversize" | "version",
): Promise<MemoryEnginePayload> {
  const script = join(home, "fake.ts")
  await writeFile(
    script,
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(join(home, "pid"))}, String(process.pid));
for await (const chunk of Bun.stdin.stream()) {
  if (${JSON.stringify(behavior)} === "malformed") console.log("invalid JSON");
  if (${JSON.stringify(behavior)} === "oversize") console.log("x".repeat(300000));
  if (${JSON.stringify(behavior)} === "version") console.log(JSON.stringify({jsonrpc:"2.0",id:1,result:{serverInfo:{version:"wrong"}}}));
}
`,
  )
  const bytes = Buffer.from(
    `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' '${script.replaceAll("'", "'\\''")}'\n`,
  )
  return payload(bytes)
}
function engine(home: string, fixture?: MemoryEnginePayload, timeoutMs = 5000, maxPending = 16) {
  const instance = createMemoryEngine({
    home,
    ...(fixture ? { payload: fixture } : {}),
    timeoutMs,
    maxPending,
  })
  engines.push(instance)
  return instance
}

describe("pinned project memory extraction", () => {
  test("extracts atomically, checks every reuse and leaves no temporary file", async () => {
    const home = await temporary()
    const fixture = payload()
    const [first, second] = await Promise.all([
      materializeMemoryEngine(home, fixture),
      materializeMemoryEngine(home, fixture),
    ])
    expect(first).toBe(second)
    expect(await readFile(first, "utf8")).toBe("fixture")
    expect((await lstat(first)).mode & 0o777).toBe(0o700)
    expect(await readdir(join(home, "memory/engine", fixture.sha256))).toEqual([
      process.platform === "win32" ? "engram.exe" : "engram",
    ])
    await writeFile(first, "tampered")
    await expect(materializeMemoryEngine(home, fixture)).rejects.toThrow("checksum mismatch")
  })
  test("refuses wrong embedded bytes, targets and linked engine files", async () => {
    const home = await temporary()
    const fixture = payload()
    await expect(
      materializeMemoryEngine(home, { ...fixture, bytes: async () => Buffer.from("wrong") }),
    ).rejects.toThrow("checksum mismatch")
    await expect(materializeMemoryEngine(home, { ...fixture, target: "foreign" })).rejects.toThrow(
      "does not match",
    )
    const path = await materializeMemoryEngine(home, fixture)
    await rm(path)
    await symlink(join(home, "elsewhere"), path)
    await expect(materializeMemoryEngine(home, fixture)).rejects.toThrow(
      "Invalid memory engine file",
    )
  })
  test("removes other versions unused for a day, keeps fresh ones and never follows a link", async () => {
    const home = await temporary()
    const fixture = payload()
    const engines = join(home, "memory/engine")
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
    const folder = async (name: string, at?: Date) => {
      await mkdir(join(engines, name), { recursive: true })
      await writeFile(join(engines, name, "engram"), name)
      if (at) await utimes(join(engines, name), at, at)
    }
    const [stale1, stale2, fresh] = ["a", "b", "c"].map((c) => c.repeat(64)) as [
      string,
      string,
      string,
    ]
    await folder(stale1, old)
    await folder(stale2, old)
    await folder(fresh)
    // A link named like a version, pointing at a folder outside: neither it nor its target goes.
    const outside = join(home, "outside")
    await mkdir(outside)
    await writeFile(join(outside, "keep"), "x")
    await symlink(outside, join(engines, "d".repeat(64)))
    await lutimes(join(engines, "d".repeat(64)), old, old)
    // A folder that is not a version stays, however old.
    await folder("notes", old)
    await materializeMemoryEngine(home, fixture)
    expect((await readdir(engines)).sort()).toEqual(
      [fixture.sha256, fresh, "d".repeat(64), "notes"].sort(),
    )
    expect(await readFile(join(outside, "keep"), "utf8")).toBe("x")
  })
  test("does not silently fall back to an engine from PATH", async () => {
    const home = await temporary()
    const unavailable = {
      ...payload(),
      bytes: async (): Promise<Uint8Array> => {
        throw new Error("The pinned project memory engine is not embedded in this build")
      },
    }
    await expect(engine(home, unavailable).search("project", "sqlite", 3)).rejects.toThrow(
      "not embedded",
    )
    expect(await readdir(home)).toEqual(["memory"])
  })
  test("clean child environment never inherits credentials, cloud config, or search paths", () => {
    const env = memoryEngineEnvironment("/owned/runtime", "/owned/index", "project")
    expect(env).toEqual({
      HOME: "/owned/runtime",
      USERPROFILE: "/owned/runtime",
      TMPDIR: "/owned/runtime",
      TMP: "/owned/runtime",
      TEMP: "/owned/runtime",
      LANG: "C.UTF-8",
      ENGRAM_DATA_DIR: "/owned/index",
      ENGRAM_PROJECT: "project",
      ENGRAM_CLOUD_AUTOSYNC: "0",
      ENGRAM_CLOUD_SYNC: "0",
      GOMAXPROCS: "2",
      QUALITYLAYER_MEMORY_DB_BYTES: "16777216",
    })
    expect(MEMORY_ENGINE_TOOLS).toEqual([
      "mem_save",
      "mem_search",
      "mem_update",
      "mem_delete",
      "mem_pin",
      "mem_unpin",
      "mem_timeline",
    ])
  })
  test("reads observation numbers from the pinned commit's timeline reply, in order", async () => {
    const reply = await readFile(
      join(import.meta.dir, "../fixtures/memory/timeline-reply.txt"),
      "utf8",
    )
    expect(timelineObservations(reply)).toEqual([1, 2, 3])
    expect(timelineObservations("Found no observations.")).toEqual([])
    expect(timelineObservations({ result: reply })).toEqual([])
    expect(
      timelineObservations("#0 [x] zero\n  #-4 [x] negative\n#99999999999999999 [x] huge"),
    ).toEqual([])
    expect(timelineObservations("  #3 [a] x\n  #2 [a] y\n  #3 [a] z\n  #9 [a] w")).toEqual([3, 9])
  })
})

describe.skipIf(process.platform === "win32")("private subprocess limits", () => {
  for (const behavior of ["timeout", "malformed", "oversize", "version"] as const) {
    test(`rejects ${behavior}, reaps the process and accepts no idle process`, async () => {
      const home = await temporary()
      const instance = engine(home, await fake(home, behavior), 1500)
      await expect(instance.search("project", "sqlite", 3)).rejects.toThrow()
      const pid = Number(await readFile(join(home, "pid"), "utf8"))
      expect(() => process.kill(pid, 0)).toThrow()
    })
  }
  test("bounds pending work, validates input before spawning and closes queued requests", async () => {
    const home = await temporary()
    const instance = engine(home, await fake(home, "timeout"), 1000, 1)
    await expect(instance.upsert("foreign", record("id"))).rejects.toThrow("owner")
    await expect(instance.search("project", "x".repeat(2049), 3)).rejects.toThrow("query")
    const first = instance.search("project", "sqlite", 3)
    await expect(instance.search("project", "sqlite", 3)).rejects.toThrow("busy")
    await instance.close()
    await expect(first).rejects.toThrow("closed")
    await expect(instance.search("project", "sqlite", 3)).rejects.toThrow("closed")
  })
  test("closing an active request kills and reaps the child", async () => {
    const home = await temporary()
    const instance = engine(home, await fake(home, "timeout"), 10000)
    const pending = instance.search("project", "sqlite", 3)
    const pidPath = join(home, "pid")
    const deadline = Date.now() + 20_000
    let pid = 0
    while (Date.now() < deadline) {
      try {
        const text = await readFile(pidPath, "utf8")
        if (/^[1-9]\d*$/.test(text) && Number.isSafeInteger(Number(text))) {
          pid = Number(text)
          break
        }
      } catch {}
      await Bun.sleep(10)
    }
    expect(pid).toBeGreaterThan(0)
    await instance.close()
    await expect(pending).rejects.toThrow("closed")
    expect(() => process.kill(pid, 0)).toThrow()
  })
})

describe("real pinned private Engram shim", () => {
  test("serializes storage reservations and releases its lock without an idle connection", async () => {
    const home = await temporary()
    const release = await indexStorageLock(home, 100)
    await expect(indexStorageLock(home, 100)).rejects.toThrow("busy")
    release()
    const second = await indexStorageLock(home, 100)
    second()
    expect((await lstat(join(home, "index-lock.db"))).size).toBeLessThanOrEqual(65536)
  })
  test("rejects aggregate and per-project capacity before writes, preserving all existing files", async () => {
    const home = await temporary()
    const store = join(home, "memory/indexes/foreign")
    await mkdir(store, { recursive: true })
    const existing = join(store, "existing")
    await writeFile(existing, Buffer.alloc(3 * 1024 * 1024, 7))
    const instance = createMemoryEngine({
      home,
      maxProjectBytes: 2 * 1024 * 1024,
      maxTotalBytes: 4 * 1024 * 1024,
    })
    engines.push(instance)
    await expect(instance.upsert("project", record("new"))).rejects.toThrow("storage limit")
    expect((await lstat(existing)).size).toBe(3 * 1024 * 1024)
    expect((await readFile(existing))[0]).toBe(7)
    expect((await indexStorageUsage(join(home, "memory/indexes"))).total).toBe(3 * 1024 * 1024)
  })
  test("a real capped database refuses growth while existing records remain searchable", async () => {
    const home = await temporary()
    const instance = createMemoryEngine({
      home,
      maxProjectBytes: 2 * 1024 * 1024,
      maxTotalBytes: 4 * 1024 * 1024,
    })
    engines.push(instance)
    await instance.upsert("project", record("kept"))
    let rejected = false
    for (let revision = 1; revision <= 20; revision++) {
      try {
        await instance.upsert("project", {
          ...record("large", "project", revision),
          content: `${crypto.randomUUID().repeat(1000)} ${revision}`,
        })
      } catch (error) {
        expect((error as Error).message).toContain("storage limit")
        rejected = true
        break
      }
    }
    expect(rejected).toBe(true)
    const usage = await indexStorageUsage(join(home, "memory/indexes"))
    expect(usage.total).toBeLessThanOrEqual(2 * 1024 * 1024)
    expect((await instance.search("project", "transactions", 10)).map((hit) => hit.id)).toContain(
      "kept",
    )
  }, 20000)
  test("refuses an oversized project directory without removing its records", async () => {
    const home = await temporary()
    const key = createHash("sha256").update("project").digest("hex")
    const store = join(home, "memory/indexes", key)
    await mkdir(store, { recursive: true })
    const preserved = join(store, "existing")
    await writeFile(preserved, Buffer.alloc(1536 * 1024, 9))
    const instance = createMemoryEngine({
      home,
      maxProjectBytes: 1024 * 1024,
      maxTotalBytes: 4 * 1024 * 1024,
    })
    engines.push(instance)
    await expect(instance.search("project", "sqlite", 3)).rejects.toThrow("storage limit")
    expect((await lstat(preserved)).size).toBe(1536 * 1024)
  })
  test("keeps stable identities, equal-content records, project scope, revisions and deletions", async () => {
    const home = await temporary()
    const target = `${process.platform}-${process.arch}`
    const directory = join(import.meta.dir, "../../src/memory-engine/payloads")
    const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")) as {
      pin: { version: string }
      artifacts: Record<string, { sha256: string }>
    }
    const selected = manifest.artifacts[target]
    if (!selected) throw new Error(`Missing pinned engine fixture for ${target}`)
    const fixture: MemoryEnginePayload = {
      version: manifest.pin.version,
      target,
      sha256: selected.sha256,
      bytes: async () => gunzipSync(await readFile(join(directory, `${target}.gz`))),
    }
    const instance = engine(home)
    await instance.upsert("project", record("one"))
    await instance.upsert("project", record("two"))
    await instance.upsert("other", record("three", "other"))
    expect(
      (await instance.search("project", "transactions", 10)).map((hit) => hit.id).sort(),
    ).toEqual(["one", "two"])
    const revised = {
      ...record("one", "project", 2),
      content: "Use bounded queues for private subprocesses.",
    }
    await instance.upsert("project", revised)
    await instance.upsert("project", record("one"))
    expect((await instance.search("project", "queues", 10)).map((hit) => hit.id)).toEqual(["one"])
    await instance.remove("project", "one")
    expect(await instance.search("project", "queues", 10)).toEqual([])
    expect((await instance.search("other", "transactions", 10)).map((hit) => hit.id)).toEqual([
      "three",
    ])
    await instance.close()
    const reopened = engine(home, fixture)
    expect((await reopened.search("project", "transactions", 10)).map((hit) => hit.id)).toEqual([
      "two",
    ])
  }, 20000)
  test("pins through mem_pin and reads neighbours through mem_timeline by identity", async () => {
    const home = await temporary()
    const instance = engine(home)
    for (const id of ["first", "second", "third"]) await instance.upsert("project", record(id))
    await instance.upsert("other", record("elsewhere", "other"))
    await instance.pin("project", "second", true)
    await instance.pin("project", "second", false)
    await expect(instance.pin("project", "missing", true)).rejects.toThrow("not indexed")
    expect(await instance.neighbours("project", "second", 1)).toEqual(["first", "third"])
    expect(await instance.neighbours("project", "first", 3)).toEqual(["second", "third"])
    expect(await instance.neighbours("project", "missing", 1)).toEqual([])
    await expect(instance.neighbours("project", "second", 4)).rejects.toThrow("neighbourhood")
  }, 20000)
})
