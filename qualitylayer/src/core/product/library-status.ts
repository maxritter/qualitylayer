import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { listCopies, nameOf } from "./library-copies.ts"
import {
  CONTEXT_PATH,
  fingerprint,
  managedDesign,
  parseContext,
  readProductFiles,
  readWorkspaceFile,
  type WorkspaceFiles,
} from "./library-files.ts"
import { libraryDir, readSourcePath } from "./library-source.ts"
import type { ProductLibraryStatus } from "./library-types.ts"
import { readProductSnapshot } from "./lock.ts"

const held = (message: string) => err({ code: "held", message })

export function contextOf(files: WorkspaceFiles) {
  return parseContext(files.get(CONTEXT_PATH) ?? null)
}

export async function status(
  ctx: Ctx,
  repo: RepoRef,
  files: WorkspaceFiles,
): Promise<ProductLibraryStatus> {
  const dir = await libraryDir(ctx, repo)
  const name = nameOf(files)
  const context = contextOf(files)
  const copies = await listCopies(ctx, dir)
  const sourceDir = await readSourcePath(ctx, dir, context)
  return {
    active:
      name === null
        ? null
        : {
            name,
            origin: context?.origin ?? (managedDesign(files) ? "legacy" : "local"),
            identity: context?.id ?? "legacy",
            ...(context?.mode === "linked" ? { mode: context.mode } : {}),
            ...(sourceDir ? { sourceDir } : {}),
          },
    revision: fingerprint([...files]),
    copies,
  }
}

export function libraryStatus(ctx: Ctx, repo: RepoRef): Promise<Result<ProductLibraryStatus>> {
  return readProductSnapshot(repo.root, async () => {
    try {
      return ok(await status(ctx, repo, await readProductFiles(repo.root)))
    } catch (error) {
      return held(error instanceof Error ? error.message : String(error))
    }
  })
}

export async function activeProductSource(ctx: Ctx, repo: RepoRef) {
  const status = await libraryStatus(ctx, repo)
  return status.ok ? status.data.active?.sourceDir : undefined
}

export async function readProductContextId(root: string): Promise<string | null> {
  const context = await readProductSnapshot(root, async () =>
    ok(parseContext(await readWorkspaceFile(root, CONTEXT_PATH))),
  )
  if (!context.ok) throw new Error(context.error.message)
  return context.data?.id ?? null
}

export async function productIsLinked(root: string) {
  return parseContext(await readWorkspaceFile(root, CONTEXT_PATH))?.mode === "linked"
}
