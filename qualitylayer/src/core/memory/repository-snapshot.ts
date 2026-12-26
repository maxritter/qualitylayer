import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { gitObjectId } from "../git/object-id.ts"
import { type GitObjectReader, readGitObject } from "./git-object.ts"
import type { MemoryIndexSnapshot } from "./repository-index.ts"
import { decodeMemoryFile, type RegisteredMemoryRepository } from "./repository-io.ts"
import { MEMORY_EXCHANGE_FILES_MAX, MEMORY_RECORD_MAX_BYTES } from "./validation.ts"

const memoryRoots = ["docs/memories", ".qualitylayer/memories"]
const relevant = (path: string) =>
  memoryRoots.some((root) => path === root || path.startsWith(`${root}/`) || root.startsWith(path))
const insideMemory = (path: string) => memoryRoots.some((root) => path.startsWith(`${root}/`))
const treeMaximum = 4 * 1024 * 1024
type TreeEntry = { mode: string; name: string; oid: string }

function treeEntries(bytes: Uint8Array, oidBytes: number): TreeEntry[] {
  const source = Buffer.from(bytes)
  const entries: TreeEntry[] = []
  for (let offset = 0; offset < source.length; ) {
    const space = source.indexOf(32, offset),
      end = source.indexOf(0, space + 1)
    if (space < offset || end < space || end + 1 + oidBytes > source.length)
      throw new Error("Malformed selected memory tree")
    const mode = source.subarray(offset, space).toString("ascii").padStart(6, "0")
    let name: string | null = null
    try {
      name = decodeMemoryFile(source.subarray(space + 1, end))
    } catch {
      /* Unrepresentable names cannot be memory addresses. */
    }
    const oid = source.subarray(end + 1, end + 1 + oidBytes).toString("hex")
    if (name && !/[\\/:\p{Cc}]/u.test(name) && name !== "." && name !== "..")
      entries.push({ mode, name, oid })
    offset = end + 1 + oidBytes
  }
  return entries
}

/** Git selects paths from this owned index copy; object hashes bind all returned bytes to it. */
export class MemoryRepositorySnapshot {
  private constructor(
    private readonly ctx: Ctx,
    private readonly root: string,
    private readonly io: RegisteredMemoryRepository,
    private readonly selection: {
      index: MemoryIndexSnapshot
      scratch: string
      readObject: GitObjectReader
    },
  ) {}

  static async capture(
    ctx: Ctx,
    root: string,
    io: RegisteredMemoryRepository,
    readObject: GitObjectReader = readGitObject,
  ) {
    const index = await io.captureIndex()
    let scratch: string | undefined
    try {
      scratch = await mkdtemp(join(tmpdir(), "ql-memory-index-"))
      await mkdir(join(scratch, "objects"), { mode: 0o700 })
      await mkdir(join(scratch, "refs"), { mode: 0o700 })
      await writeFile(join(scratch, "HEAD"), "ref: refs/heads/memory-snapshot\n", { mode: 0o600 })
      await writeFile(
        join(scratch, "config"),
        `[core]\nrepositoryformatversion = ${index.algorithm === "sha256" ? 1 : 0}\nbare = false\nfsmonitor = false\n${index.algorithm === "sha256" ? "[extensions]\nobjectformat = sha256\n" : ""}`,
        { mode: 0o600 },
      )
      for (const [name, bytes] of index.files)
        await writeFile(join(scratch, name), bytes, { mode: 0o600 })
      index.assertCurrent()
      return new MemoryRepositorySnapshot(ctx, root, io, { index, scratch, readObject })
    } catch (cause) {
      index.close()
      if (scratch) await rm(scratch, { recursive: true, force: true })
      throw cause
    }
  }

  assertCurrent() {
    this.io.assertCurrent()
    this.selection.index.assertCurrent()
  }

  async listing() {
    this.assertCurrent()
    if (!this.selection.index.files.has("index")) return []
    const result = await this.ctx.git.run(
      this.selection.scratch,
      [
        "--git-dir",
        this.selection.scratch,
        "--work-tree",
        this.selection.scratch,
        "-c",
        "core.fsmonitor=false",
        "ls-files",
        "--stage",
        "--sparse",
        "-z",
        "--",
        "docs",
        ".qualitylayer",
      ],
      { childRepository: true, maxOutputBytes: 4 * 1024 * 1024 },
    )
    if (result.code !== 0) throw new Error("Could not read the pinned memory index snapshot")
    const found: string[] = []
    const budget = { trees: 0, bytes: 0 }
    for (const line of result.stdout.split("\0").filter(Boolean)) {
      const match = /^(\d{6}) ([a-f0-9]{40,64}) ([0-3])\t(.+)$/.exec(line)
      if (!match) throw new Error("Malformed pinned index listing")
      const path = match[4] as string
      if (!relevant(path)) continue
      if (match[1] === "040000" && match[3] === "0")
        await this.expand(match[2] as string, path, found, budget)
      else if (insideMemory(path)) this.append(found, line)
    }
    this.assertCurrent()
    return found
  }

  private append(found: string[], line: string) {
    if (found.length >= MEMORY_EXCHANGE_FILES_MAX)
      throw new Error("Tracked memory files exceed the 5000-file restore limit")
    found.push(line)
  }

  private async expand(
    oid: string,
    prefix: string,
    found: string[],
    budget: { trees: number; bytes: number },
  ) {
    if (++budget.trees > MEMORY_EXCHANGE_FILES_MAX)
      throw new Error("Sparse memory trees exceed their inspection limit")
    this.assertCurrent()
    const bytes = await this.object(oid, "tree", treeMaximum)
    budget.bytes += bytes.length
    if (budget.bytes > 64 * 1024 * 1024)
      throw new Error("Sparse memory trees exceed their byte limit")
    this.assertCurrent()
    for (const entry of treeEntries(bytes, this.selection.index.algorithm === "sha1" ? 20 : 32)) {
      const path = `${prefix}${entry.name}`
      if (!relevant(path)) continue
      if (entry.mode === "040000") await this.expand(entry.oid, `${path}/`, found, budget)
      else if (insideMemory(path)) this.append(found, `${entry.mode} ${entry.oid} 0\t${path}`)
    }
  }

  private async regularPath(path: string) {
    const names = await this.io.entries(
      dirname(path).split("\\").join("/"),
      MEMORY_EXCHANGE_FILES_MAX,
    )
    const name = path.split("/").at(-1)
    const entry = names?.find((item) => item.name === name)
    if (entry && entry.kind !== "file")
      throw new Error("Memory restore refuses nonregular worktree paths")
  }

  async record(oid: string, path: string) {
    this.assertCurrent()
    await this.regularPath(path)
    const bytes = await this.object(oid, "blob", MEMORY_RECORD_MAX_BYTES)
    await this.regularPath(path)
    this.assertCurrent()
    return bytes
  }

  async close() {
    this.selection.index.close()
    await rm(this.selection.scratch, { recursive: true, force: true })
  }

  private async object(oid: string, kind: "blob" | "tree", maximum: number) {
    this.assertCurrent()
    const bytes = await this.selection.readObject(this.ctx, this.root, {
      oid,
      kind,
      maximum,
      algorithm: this.selection.index.algorithm,
    })
    if (bytes.length > maximum || gitObjectId(kind, bytes, this.selection.index.algorithm) !== oid)
      throw new Error("Git memory object does not match the pinned index snapshot")
    this.assertCurrent()
    return bytes
  }
}
