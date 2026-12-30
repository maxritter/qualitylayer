import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { jsonBytes } from "../../src/core/records/contract.ts"
import { deriveRecordOwner } from "../../src/core/records/owner.ts"
import { realCtx } from "../../src/ctx.ts"
import { memCtx } from "./memCtx.ts"

/** Real files and locks, fake clock/Git/network; all content belongs to this isolated directory. */
export async function annotationHome() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "annotation-home-")))
  const root = join(directory, "repo")
  const home = join(directory, "ql-home")
  const projectId = "fixture-0123456789ab"
  await mkdir(root)
  await mkdir(home)
  const mem = memCtx({ repoRoot: root, cwd: root, commonDir: join(root, ".git") })
  const real = realCtx({ cwd: root, env: { HOME: directory, QUALITYLAYER_HOME: home } })
  const ctx = { ...mem.ctx, fs: real.fs, home }
  const owner = deriveRecordOwner(home, { kind: "task", root, projectId, slug: "history" })
  await mkdir(owner.runtimeDir, { recursive: true })
  await writeFile(
    join(home, "projects", projectId, "project.json"),
    jsonBytes({ id: projectId, paths: [root] }),
  )
  await mkdir(join(root, "docs/plans/history"), { recursive: true })
  return {
    ctx,
    owner,
    root,
    home,
    directory,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  }
}
