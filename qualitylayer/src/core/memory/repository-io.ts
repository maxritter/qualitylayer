import { createHash } from "node:crypto"
import { join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { withFileLock } from "../../file-lock.ts"
import type { ProjectRow } from "../../memory-store/catalog.ts"
import { openRegisteredRoot } from "../filesystem/anchored-root.ts"
import { WorkflowStateBusy } from "../lock-busy.ts"
import { segment } from "./identity.ts"
import { captureMemoryIndex, type MemoryIndexSnapshot } from "./repository-index.ts"
import { MEMORY_EXCHANGE_FILES_MAX } from "./validation.ts"

/** A project-root capability supplied by trusted native code, never by repository content. */
export type MemoryRepositoryIO = {
  read(path: string, maximum: number): Promise<Uint8Array | null>
  write(path: string, bytes: Uint8Array, replace: boolean): Promise<void>
  entries(
    path: string,
    maximum?: number,
  ): Promise<{ name: string; kind: "file" | "directory" | "other" }[] | null>
  moveExclusive(from: string, to: string): Promise<void>
  removeEmptyDirectory(path: string): Promise<void>
  lock<T>(name: string, action: () => Promise<T>): Promise<T>
  close(): void
}

export type RegisteredMemoryRepository = MemoryRepositoryIO & {
  captureIndex(): Promise<MemoryIndexSnapshot>
  assertCurrent(): void
}

export function decodeMemoryFile(bytes: Uint8Array): string {
  return new TextDecoder("utf8", { fatal: true }).decode(bytes)
}

/** The service passes its trusted catalog row; repository records and request flags cannot choose it. */
export async function openMemoryRepository(
  ctx: Ctx,
  project: ProjectRow,
): Promise<RegisteredMemoryRepository> {
  const root = await openRegisteredRoot(project.root, async () => {
    const [top, common] = await Promise.all([
      ctx.git.topLevel(project.root),
      ctx.git.commonDir(project.root),
    ])
    if (
      !project.git ||
      top === null ||
      resolve(top) !== project.root ||
      common !== project.commonDir
    )
      throw new Error(
        "The registered memory repository changed; register its current checkout before exporting",
      )
  })
  return {
    captureIndex: () => captureMemoryIndex(root, project),
    assertCurrent: () => root.assertCurrentRoot(),
    read: async (path, maximum) => {
      root.assertCurrentRoot()
      return root.read(path, maximum)
    },
    write: async (path, bytes, replace) => {
      root.assertCurrentRoot()
      root.write(path, bytes, replace)
      root.assertCurrentRoot()
    },
    entries: async (path, maximum = MEMORY_EXCHANGE_FILES_MAX) => {
      root.assertCurrentRoot()
      return root.entries(path, maximum)
    },
    moveExclusive: async (from, to) => {
      root.assertCurrentRoot()
      root.moveExclusive(from, to)
      root.assertCurrentRoot()
    },
    removeEmptyDirectory: async (path) => {
      root.assertCurrentRoot()
      root.removeEmptyDirectory(path)
      root.assertCurrentRoot()
    },
    lock: async (name, action) => {
      if (!segment(name)) throw new Error("Invalid memory repository lock")
      root.assertCurrentRoot()
      // The lock lives in the QualityLayer home, keyed by this checkout, so the work tree keeps no stray file.
      const key = createHash("sha256").update(project.root).digest("hex").slice(0, 32)
      try {
        return await withFileLock(
          join(ctx.home, "memory", `${name}-${key}.lock`),
          async () => {
            root.assertCurrentRoot()
            const result = await action()
            root.assertCurrentRoot()
            return result
          },
          { waitMs: 10_000, label: "a project memory export" },
        )
      } catch (cause) {
        if (cause instanceof WorkflowStateBusy)
          throw new Error("Another process is exporting project memories")
        throw cause
      }
    },
    close: () => root.close(),
  }
}
