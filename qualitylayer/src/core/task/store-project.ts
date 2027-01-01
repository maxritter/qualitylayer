import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { projectRuntimeDir, type RepoRef } from "../paths.ts"

/** Notes this checkout in the project's runtime folder, where the App finds its tasks. */
export async function registerProject(ctx: Ctx, repo: RepoRef): Promise<void> {
  const dir = projectRuntimeDir(ctx, repo.id)
  await ctx.fs.mkdir(dir)
  const path = join(dir, "project.json")
  // Two Boards may register their copies of it at once.
  await ctx.fs.withLock(`${path}.lock`, async () => {
    let paths: string[] = []
    let remoteCheckouts: Record<string, string> | undefined
    if (await ctx.fs.exists(path)) {
      try {
        const current = JSON.parse(await ctx.fs.readFile(path)) as {
          paths?: string[]
          remoteCheckouts?: Record<string, string>
        }
        paths = current.paths ?? []
        if (current.remoteCheckouts && typeof current.remoteCheckouts === "object")
          remoteCheckouts = current.remoteCheckouts
      } catch {
        paths = []
      }
    }
    if (!paths.includes(repo.root)) paths.push(repo.root)
    const name = repo.id.replace(/-[0-9a-f]{12}$/, "")
    const project = {
      id: repo.id,
      name,
      commonDir: repo.commonDir,
      paths,
      lastSeen: ctx.clock.now(),
      ...(remoteCheckouts ? { remoteCheckouts } : {}),
    }
    await ctx.fs.atomicWrite(path, `${JSON.stringify(project, null, 2)}\n`)
  })
}
