import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { jsonBytes, type RecordOwner } from "../../src/core/records/contract.ts"
import { deriveRecordOwner } from "../../src/core/records/owner.ts"
import type { ItemAnswerRecipient } from "../../src/core/task/item-answer-store.ts"
import type { ItemAnswerRecord } from "../../src/core/task/item-answers.ts"
import { realCtx } from "../../src/ctx.ts"
import { memCtx } from "./memCtx.ts"

export const annotationAnswer = (extra: Record<string, unknown> = {}): ItemAnswerRecord => ({
  id: "c-answer",
  doc: "01-plan.md",
  quote: "The current words",
  remark: "Use JSON",
  created: 1000,
  item: "plan:decision:format",
  kind: "change",
  seen: "current-words",
  immediate: true,
  ...extra,
})
export const itemRecipient = (): ItemAnswerRecipient & { receivedIds: string[] } => ({
  session: "fixture-session",
  receivedIds: [],
})
/** Real files and locks, fake clock/Git/network; all content belongs to this isolated directory. */
export async function annotationHome(kind: "task" | "artifact" = "task") {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "annotation-home-")))
  const root = join(directory, "repo")
  const home = join(directory, "ql-home")
  const projectId = "fixture-0123456789ab"
  await mkdir(root)
  await mkdir(home)
  const mem = memCtx({ repoRoot: root, cwd: root, commonDir: join(root, ".git") })
  const real = realCtx({ cwd: root, env: { HOME: directory, QUALITYLAYER_HOME: home } })
  const ctx = { ...mem.ctx, fs: real.fs, home }
  const owner = deriveRecordOwner(
    home,
    kind === "task"
      ? { kind, root, projectId, slug: "history" }
      : { kind, root, projectId, file: "docs/artifacts/spec.html" },
  )
  await mkdir(owner.runtimeDir, { recursive: true })
  await writeFile(
    join(home, "projects", projectId, "project.json"),
    jsonBytes({ id: projectId, paths: [root] }),
  )
  await mkdir(join(root, "docs", kind === "task" ? "plans/history" : "artifacts"), {
    recursive: true,
  })
  if (kind === "artifact") await writeFile(join(root, "docs/artifacts/spec.html"), "<h1>Spec</h1>")
  const legacy = async (comments: unknown[], team: unknown[] = [], holder: RecordOwner = owner) => {
    await writeFile(join(holder.runtimeDir, "comments.json"), jsonBytes(comments))
    await writeFile(join(holder.runtimeDir, "team-comments.json"), jsonBytes(team))
  }
  return {
    recipient: itemRecipient(),
    ctx,
    owner,
    root,
    home,
    directory,
    legacy,
    clock: mem.clock,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  }
}
