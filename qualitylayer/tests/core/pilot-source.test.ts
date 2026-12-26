import { expect, test } from "bun:test"
import { mkdir, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { hash } from "../../src/core/memory/identity.ts"
import { createMemoryService } from "../../src/core/memory/index.ts"
import { verifySources } from "../../src/core/memory/pilot-source/files.ts"
import { scanPilotSource } from "../../src/core/memory/pilot-source/scan.ts"
import type {
  PilotCancelResult,
  PilotReceipt,
  PilotReview,
  PilotScan,
} from "../../src/pilot-memory-contracts.ts"
import { PilotMemoryMigration } from "../../src/server/pilot-memory.ts"
import { present } from "../helpers/present.ts"
import { fixture } from "./memory-fixture.ts"
import { concept, pilotDatabase, sourceHashes } from "./pilot-source-fixture.ts"

test("an actual uncheckpointed WAL is read from a disposable copy and all source bytes stay unchanged", async () => {
  const f = await fixture(),
    file = join(f.temp, "pilot-memory.db"),
    db = pilotDatabase(file)
  try {
    db.query("INSERT INTO memory_project_checkouts VALUES (?,?)").run("Example", f.root)
    const before = await sourceHashes(file)
    expect(before["-wal"]).not.toBeNull()
    const source = await scanPilotSource({ kind: "database", path: file })
    expect(source.records.map((record) => record.category).sort()).toEqual([
      "learning",
      "observation",
    ])
    expect(source.records.some((record) => record.content.includes("Private request"))).toBe(false)
    expect(source.counts.excluded).toBe(1)
    expect(source.privateKnowledge).toBe(false)
    expect(await sourceHashes(file)).toEqual(before)
    db.query("INSERT INTO user_prompts VALUES (?)").run("A later prompt")
    await expect(verifySources(source.stamps)).rejects.toThrow("changed")
  } finally {
    db.close()
  }
})

test("a database with substantial excluded history is streamed without loading that history into memory", async () => {
  const f = await fixture(),
    file = join(f.temp, "pilot-memory.db"),
    db = pilotDatabase(file)
  try {
    db.query("INSERT INTO user_prompts VALUES (zeroblob(?))").run(130 * 1024 * 1024)
    const before = await sourceHashes(file)
    const source = await scanPilotSource({ kind: "database", path: file })
    expect(source.records).toHaveLength(2)
    expect(source.counts.excluded).toBe(2)
    expect(source.snapshotBytes).toBeGreaterThan(128 * 1024 * 1024)
    expect(source.bytes).toBe(0)
    expect(await sourceHashes(file)).toEqual(before)
  } finally {
    db.close()
  }
})

test("private OKF is authoritative; deleted mirrors, retired concepts and historical shared UIDs do not resurrect", async () => {
  const f = await fixture(),
    memory = join(f.temp, "pilot"),
    file = join(memory, "pilot-memory.db")
  await mkdir(memory)
  const db = pilotDatabase(file)
  try {
    const other = join(f.temp, "other", "repo")
    db.query("INSERT INTO memory_project_checkouts VALUES (?,?)").run("Example", f.root)
    db.query("INSERT INTO memory_project_checkouts VALUES (?,?)").run("Example", other)
    const bundle = hash(f.root),
      knowledge = join(memory, "knowledge", bundle)
    await mkdir(knowledge, { recursive: true })
    await mkdir(join(memory, "knowledge-sync"))
    const mirror = concept("Removed concept", "This old private mirror must stay removed.")
    await writeFile(
      join(knowledge, "invoice.md"),
      concept("Invoice knowledge", "Keep invoice changes atomic.", "source_uid: shared-invoice\n"),
    )
    await writeFile(join(knowledge, "removed.md"), mirror)
    await writeFile(
      join(knowledge, "retired.md"),
      concept("Old rule", "Do not reactivate this rule.", "status: deprecated\n"),
    )
    await writeFile(
      join(memory, "knowledge-sync", `${bundle}.json`),
      JSON.stringify({ missing: ["removed.md"], mirrored: { "removed.md": hash(mirror) } }),
    )
    const legacy = join(f.root, ".pilot", "memories")
    await mkdir(legacy, { recursive: true })
    await writeFile(
      join(legacy, "archive.jsonl"),
      JSON.stringify({
        schemaVersion: 1,
        uid: "removed-observation",
        project: "Example",
        type: "pattern",
        title: "Deleted",
        narrative: "Do not resurrect",
        facts: [],
      }),
    )
    const before = await sourceHashes(file)
    const source = await scanPilotSource({ kind: "folder", path: memory, projectFolders: [f.root] })
    expect(
      source.records
        .filter((record) => !record.excluded)
        .map((record) => record.title)
        .sort(),
    ).toEqual(["Invoice knowledge", "Session learning · Example"])
    expect([...source.groups.values()].find((group) => group.roots.length === 2)?.name).toBe(
      "Example",
    )
    expect(source.records.find((record) => record.title === "Removed concept")?.excluded).toContain(
      "removed",
    )
    expect(source.records.find((record) => record.title === "Old rule")?.state).toBe("retired")
    expect(await sourceHashes(file)).toEqual(before)
    expect(await Bun.file(join(knowledge, "removed.md")).text()).toBe(mirror)
  } finally {
    db.close()
  }
})

test("knowledge-only folders and versioned gzip backups keep private checkout knowledge without importing history", async () => {
  const f = await fixture(),
    memory = join(f.temp, "knowledge-only"),
    bundle = hash(f.root)
  await mkdir(join(memory, "knowledge", bundle), { recursive: true })
  await writeFile(
    join(memory, "knowledge", bundle, "rule.md"),
    concept("Private rule", "Keep the parser input bounded."),
  )
  const only = await scanPilotSource({ kind: "folder", path: memory })
  expect(only.records).toHaveLength(1)
  expect(only.groups.values().next().value?.roots).toEqual([])
  const path = join(f.temp, "pilot-memory-fixture.backup.gz")
  await writeFile(
    path,
    gzipSync(
      JSON.stringify({
        version: "1.1",
        createdAt: "2026-01-01T10:00:00Z",
        data: {
          observations: [],
          summaries: [
            {
              id: 1,
              project: "Example",
              learned: "Keep CSV headers explicit.",
              request: "Raw private request",
            },
          ],
          prompts: [{ prompt_text: "Raw private prompt" }],
          personalKnowledge: {
            version: 1,
            bundles: [
              {
                storageKey: bundle,
                checkouts: [{ project: "Example", projectRoot: f.root }],
                documents: [
                  {
                    path: "rule.md",
                    content: concept("Private rule", "Keep the parser input bounded."),
                  },
                ],
              },
            ],
          },
        },
      }),
    ),
  )
  const source = await scanPilotSource({ kind: "backup", path })
  expect(source.privateKnowledge).toBe(true)
  expect(source.records).toHaveLength(2)
  expect(JSON.stringify(source.records)).not.toContain("Raw private")
  expect(source.counts.excluded).toBe(1)
})

test("scan refuses links and cancellation and invalidates a preview when knowledge files are added", async () => {
  const f = await fixture(),
    memory = join(f.temp, "knowledge-only"),
    knowledge = join(memory, "knowledge", hash(f.root))
  await mkdir(knowledge, { recursive: true })
  await writeFile(join(knowledge, "rule.md"), concept("Rule", "Keep source reads bounded."))
  const source = await scanPilotSource({ kind: "folder", path: memory })
  await writeFile(join(knowledge, "new.md"), concept("New rule", "Scan changed sources again."))
  await expect(verifySources(source.stamps)).rejects.toThrow("changed")
  await symlink(join(knowledge, "rule.md"), join(knowledge, "link.md"))
  await expect(scanPilotSource({ kind: "folder", path: memory })).rejects.toThrow("symbolic")
  await expect(
    scanPilotSource({ kind: "folder", path: memory }, AbortSignal.abort()),
  ).rejects.toThrow("cancelled")
})

test("local scan, mapping, private apply and retry use the canonical catalog without overwriting a retired lesson", async () => {
  const f = await fixture(),
    file = join(f.temp, "pilot-memory.db"),
    db = pilotDatabase(file)
  try {
    const migration = new PilotMemoryMigration(() => f.ctx.clock.now()),
      signal = new AbortController().signal
    const scan = (await migration.handle(
      "scan",
      { kind: "database", path: file },
      f.service,
      signal,
    )) as PilotScan
    const group = present(scan.groups[0], "scan.groups[0]").id
    const selection = {
      scan: scan.id,
      mappings: [{ group, project: "personal" }],
      includeLearnings: false,
    }
    const review = (await migration.handle("review", selection, f.service, signal)) as PilotReview
    expect(review.toImport).toBe(1)
    const receipt = (await migration.handle("apply", selection, f.service, signal)) as PilotReceipt
    expect(receipt.imported).toBe(1)
    const rows = (await f.service.list({ source: "pilot" })).items
    expect(rows).toHaveLength(1)
    expect(rows[0]?.project).toBe("personal")
    expect(rows[0]?.visibility).toBe("private")
    expect(rows[0]?.evidence).toBeNull()
    expect(
      ((await migration.handle("apply", selection, f.service, signal)) as PilotReceipt)
        .alreadyImported,
    ).toBe(1)
    await f.service.retire(present(rows[0], "rows[0]").id, false)
    const retired = (await migration.handle("apply", selection, f.service, signal)) as PilotReceipt
    expect(retired.imported).toBe(0)
    expect(retired.failed).toBe(1)
    expect((await f.service.read(present(rows[0], "rows[0]").id)).state).toBe("retired")
    await migration.handle("cancel", { scan: scan.id }, f.service, signal)
    await expect(migration.handle("review", selection, f.service, signal)).rejects.toThrow(
      "cancelled",
    )
  } finally {
    db.close()
  }
})

test("explicit Stop aborts the owned apply between atomic records and returns a retained honest partial receipt", async () => {
  const f = await fixture(),
    file = join(f.temp, "pilot-memory.db"),
    db = pilotDatabase(file)
  let release = () => {},
    started = () => {}
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  const reached = new Promise<void>((resolve) => {
    started = resolve
  })
  const service = createMemoryService(f.ctx, {
    upsert: async () => {
      started()
      await blocked
    },
    search: async () => [],
    pin: async () => {},
    neighbours: async () => [],
    remove: async () => {},
    close: async () => {},
  })
  try {
    const before = await sourceHashes(file)
    const migration = new PilotMemoryMigration(() => f.ctx.clock.now()),
      signal = new AbortController().signal
    const scan = (await migration.handle(
      "scan",
      { kind: "database", path: file },
      service,
      signal,
    )) as PilotScan
    const selection = {
      scan: scan.id,
      mappings: [{ group: present(scan.groups[0], "scan.groups[0]").id, project: "example" }],
      includeLearnings: true,
    }
    const running = migration.handle("apply", selection, service, signal)
    await reached
    const stopping = migration.handle("cancel", { scan: scan.id }, service, signal)
    release()
    const stopped = (await stopping) as PilotCancelResult
    expect(stopped.state).toBe("stopped")
    expect(stopped.receipt?.imported).toBe(1)
    expect(stopped.receipt?.leftOut).toBe(2)
    expect(stopped.receipt?.failed).toBe(0)
    expect(await running).toEqual(stopped.receipt)
    expect(signal.aborted).toBe(false)
    expect((await service.list({ source: "pilot" })).items).toHaveLength(1)
    const retry = (await migration.handle("apply", selection, service, signal)) as PilotReceipt
    expect(retry.imported).toBe(1)
    expect(retry.alreadyImported).toBe(1)
    expect((await service.list({ source: "pilot" })).items).toHaveLength(2)
    const closed = (await migration.handle(
      "cancel",
      { scan: scan.id },
      service,
      signal,
    )) as PilotCancelResult
    expect(closed.state).toBe("complete")
    expect(await migration.handle("cancel", { scan: scan.id }, service, signal)).toEqual(closed)
    expect(await sourceHashes(file)).toEqual(before)
  } finally {
    release()
    await service.close()
    db.close()
  }
})
