import { afterEach, expect, test } from "bun:test"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { MemoryConflict, MemoryRecord } from "../../src/memory-contracts.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const fixtures: TmpRepo[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0).reverse()) fixture.cleanup()
})

async function machine(cloneOf?: string) {
  const fixture = await tmpRepo({ cloneOf })
  fixtures.push(fixture)
  return fixture
}
async function command(fixture: TmpRepo, ...args: string[]) {
  const result = await fixture.run(["memory", ...args])
  if (result.code !== 0 || result.json.ok !== true)
    throw new Error(`memory ${args[0]} failed: ${result.stdout}\n${result.stderr}`)
  return result.json
}
async function store(fixture: TmpRepo, title: string, content: string, flags: string[] = []) {
  return (await command(fixture, "store", "--title", title, "--content", content, ...flags))
    .record as MemoryRecord
}
async function commit(fixture: TmpRepo) {
  await fixture.git(["add", "--", "docs/memories"])
  await fixture.git(["commit", "-qm", "Portable project lessons"])
}
const pathOf = (record: MemoryRecord) => `docs/memories/${record.origin}/${record.id}.json`

test("compiled CLI explicitly restores A to B to C and reconciles concurrent portable edits", async () => {
  await ensureBuilt()
  const a = await machine()
  const editable = await store(a, "Parser cache", "Use schema hashes in parser cache keys.")
  const retired = await store(a, "Old parser", "The parser used the previous schema.")
  const replaced = await store(a, "Old transport", "The transport used the old framing.")
  await command(a, "share", "on")
  expect((await command(a, "export")).written).toBe(3)
  const initial = await readFile(join(a.repo, pathOf(editable)), "utf8")
  await mkdir(join(a.repo, ".qualitylayer"), { recursive: true })
  await rename(join(a.repo, "docs/memories"), join(a.repo, ".qualitylayer/memories"))
  const moved = await command(a, "export")
  expect(moved.migrated).toContain("docs/memories/")
  expect(await readFile(join(a.repo, pathOf(editable)), "utf8")).toBe(initial)
  expect(await a.git(["diff", "--cached", "--name-only"])).toBe("")
  expect((await command(a, "export")).migrated).toBeUndefined()
  await commit(a)

  const b = await machine(a.repo)
  expect((await command(b, "list")).total).toBe(0)
  await command(b, "share", "on")
  expect((await command(b, "export")).imported).toBe(0)
  expect((await command(b, "list")).total).toBe(0)
  const sync = await b.run(["memory", "sync"])
  expect(sync.code).not.toBe(0)
  expect(sync.stdout).toContain("retired")
  expect((await command(b, "import")).imported).toBe(3)
  const changed = await store(
    b,
    "Parser cache revisions",
    "Check schema hashes before parser cache reuse.",
    ["--id", editable.id, "--revision", "1"],
  )
  expect(changed.id).toBe(editable.id)
  expect(changed.origin).toBe(editable.origin)
  expect(changed.revision).toBe(2)
  await command(b, "retire", retired.id, "--reason", "The schema changed.")
  const replacement = await store(b, "Current transport", "Use the current framing.", [
    "--replaces",
    replaced.id,
  ])
  expect((await command(b, "export")).conflicts).toBe(0)
  await commit(b)

  const c = await machine(b.repo)
  expect((await command(c, "list")).total).toBe(0)
  expect((await command(c, "import")).imported).toBe(4)
  expect((await command(c, "read", retired.id)).state).toBe("retired")
  expect((await command(c, "read", replaced.id)).state).toBe("retired")
  expect((await command(c, "read", replacement.id)).replaces).toBe(replaced.id)
  expect((await command(c, "read", editable.id)).content).toBe(changed.content)
  expect((await command(c, "import")).imported).toBe(0)
  await command(c, "share", "on")
  expect((await command(c, "export")).written).toBe(0)

  const local = await store(c, "Parser cache revisions", "Keep the local parser candidate.", [
    "--id",
    editable.id,
    "--revision",
    "2",
  ])
  const incoming = await store(
    b,
    "Parser cache revisions",
    "Keep the repository parser candidate.",
    ["--id", editable.id, "--revision", "2"],
  )
  await command(b, "export")
  const incomingBytes = await readFile(join(b.repo, pathOf(incoming)))
  await writeFile(join(c.repo, pathOf(incoming)), incomingBytes)
  await c.git(["add", "--", pathOf(incoming)])
  expect((await command(c, "import")).conflicts).toBe(1)
  expect((await command(c, "read", editable.id)).content).toBe(local.content)
  expect((await command(c, "export")).conflicts).toBe(1)
  expect(await readFile(join(c.repo, pathOf(incoming)), "utf8")).toBe(incomingBytes.toString())
  const conflicts = (await command(c, "conflicts")).conflicts as MemoryConflict[]
  expect(conflicts.length).toBe(1)
  const stale = await c.run([
    "memory",
    "reconcile",
    editable.id,
    "--revision",
    "2",
    "--candidate",
    "local",
  ])
  expect(stale.code).not.toBe(0)
  const reconciled = await command(
    c,
    "reconcile",
    editable.id,
    "--revision",
    "3",
    "--candidate",
    "local",
  )
  expect(reconciled.revision).toBe(4)
  expect(reconciled.content).toBe(local.content)
  expect((await command(c, "conflicts")).conflicts).toEqual([])
  expect((await command(c, "export")).conflicts).toBe(0)
  expect((await command(c, "read", editable.id)).origin).toBe(editable.origin)

  await c.git(["rm", "-f", "--", pathOf(editable)])
  await command(c, "import")
  expect((await command(c, "read", editable.id)).state).toBe("active")
  expect(
    await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*").scan({ cwd: c.env.QUALITYLAYER_HOME }),
    ),
  ).toEqual([])
})
