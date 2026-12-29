// Timestamp-normalized progress fingerprinting for the unified workflow Stop-hook guard.

import { createHash } from "node:crypto"
import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { agentFileOf } from "../docs/names.ts"
import { readGate } from "../gate/gate.ts"
import { ownEditTimes } from "../git/session-edits.ts"
import { openQuestion } from "../task/question.ts"
import { readBatch } from "../task/question-batch.ts"
import type { Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { intentProgress } from "./intent.ts"

const MAX_STAT_FILES = 5_000
const MAX_READ_FILES = 200
const MAX_READ_BYTES = 16 * 1024 * 1024
/**
 * `git status` can take minutes where git must read every file again (a changed filter, a stale
 * index). The agent kills the hook at 10 s, so past this the fingerprint does without the tree.
 */
const STATUS_LIMIT_MS = 3_000
const ISO_TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g

async function hashOptionalFiles(
  ctx: Ctx,
  dir: string,
  relPaths: readonly string[],
  digest: ReturnType<typeof createHash>,
): Promise<void> {
  for (const rel of relPaths) {
    const full = join(dir, rel)
    if (!(await ctx.fs.exists(full))) continue
    const text = (await ctx.fs.readFile(full)).replace(ISO_TIMESTAMP, "")
    digest.update(rel).update(text)
  }
}

/**
 * The changed files by what they hold, so writing the same again is no progress. Only so much is read
 * (a folder of generated files must not hold the hook); the rest counts by size and time.
 */
export function hashChangedFiles(
  paths: readonly string[],
  digest: ReturnType<typeof createHash>,
  read: (path: string) => Uint8Array = readFileSync,
): void {
  let files = 0
  let bytes = 0
  for (const path of paths.slice(0, MAX_STAT_FILES)) {
    try {
      const info = statSync(path)
      const fits = files < MAX_READ_FILES && bytes + info.size <= MAX_READ_BYTES
      if (info.isFile() && fits) {
        files += 1
        bytes += info.size
        digest.update(read(path))
      } else digest.update(`:${info.size}:${Math.floor(info.mtimeMs)}`)
    } catch {
      // Deleted or unreadable path is already captured by porcelain status code.
    }
  }
}

async function hashWorkingTree(
  ctx: Ctx,
  repoRoot: string,
  digest: ReturnType<typeof createHash>,
  counts: (path: string) => boolean,
): Promise<void> {
  const [head, status] = await Promise.all([
    ctx.git.run(repoRoot, ["rev-parse", "HEAD"]).catch(() => ({ code: 1, stdout: "" })),
    ctx.git
      .run(repoRoot, ["status", "--porcelain", "-z", "--untracked-files=normal"], {
        timeoutMs: STATUS_LIMIT_MS,
      })
      .catch(() => ({ code: 1, stdout: "" })),
  ])
  if (head.code === 0) digest.update("head:").update(head.stdout.trim())
  if (status.code !== 0 || !status.stdout) return
  const entries = status.stdout.split("\0").filter(Boolean)
  digest.update("status:").update(status.stdout)
  const changed = entries.map((entry) => entry.slice(3)).filter(counts)
  hashChangedFiles(
    changed.map((rel) => join(repoRoot, rel)),
    digest,
  )
}

/**
 * Rich, fast (<100ms), timestamp-normalized progress fingerprint across task docs, agent cards,
 * review/check records, gate/question state, and dirty working-tree files. `record` is all of it but
 * the working tree: what the workflow itself knows of the task.
 *
 * With a command of its own still open, a file that only grew may be that command's output: then the
 * files count by name, and by their contents only where the task's sessions edited them. `work` is that
 * part alone, with when they edited: what the agent did, and never what its command recorded.
 */
export async function richWorkflowProgress(
  ctx: Ctx,
  task: Task,
  backgroundOpen = false,
): Promise<{ record: string; fingerprint: string; work: string }> {
  const [base, verifyMode, gate, question, batch] = await Promise.all([
    intentProgress(ctx, task),
    readVerifyMode(ctx, task),
    readGate(ctx, task),
    openQuestion(ctx, task),
    readBatch(ctx, task),
  ])
  const digest = createHash("sha256").update(base)
  digest.update(`mode:${verifyMode ?? ""}`)
  digest.update(
    `gate:${gate?.id ?? ""}:${gate?.target ?? ""}:${gate?.decision ?? ""}:${gate?.settled ?? ""}:${gate?.waitsFor ?? ""}`,
  )
  digest.update(`q:${question?.id ?? ""}`)
  digest.update(`b:${batch?.id ?? ""}:${batch?.questions.length ?? 0}`)
  await hashOptionalFiles(
    ctx,
    task.dir,
    [
      agentFileOf("plan"),
      agentFileOf("verify"),
      "reviews/plan.md",
      "reviews/verify.md",
      "records/checks.md",
      "records/final-checks.md",
    ],
    digest,
  )
  const record = digest.copy().digest("hex")
  const edited = backgroundOpen
    ? await ownEditTimes(ctx, { id: task.repoId }, task.slug).catch(() => new Map<string, number>())
    : null
  await hashWorkingTree(ctx, task.repoRoot, digest, (path) => edited === null || edited.has(path))
  const work = createHash("sha256").update(JSON.stringify([...(edited ?? [])]))
  hashChangedFiles(
    [...(edited?.keys() ?? [])].map((path) => join(task.repoRoot, path)),
    work,
  )
  return { record, fingerprint: digest.digest("hex"), work: work.digest("hex") }
}
