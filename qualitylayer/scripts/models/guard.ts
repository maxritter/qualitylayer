// The commit guard: a commit that changes code a lasting model describes changes that model too.
// The commit-msg hook runs it on the index (what the commit records) with the commit message, because
// only the message can carry the escape:
//
//   Model: none (<why>)
//
// on a line of its own, with a reason of at least a few words (`Model: unchanged (<why>)` reads the
// same). It stays in the commit, so the escape and its reason are part of history. Never --no-verify.
//
// When the model was changed first, in its own commit, the code commit names it instead:
//
//   Model: updated in <commit>
//
// and that commit's files count as staged for the pairing rules (it must exist and touch the model).
//
// Rules (each names the exact fix):
//   app       a staged App file (src/ui, app/frontend; tests excluded) that coverage.json maps to a page
//             needs, for at least one page that maps it, that page, a model file the page loads, or the
//             page's coverage entry staged too; and the App Model coverage check passes on the index
//   workflow  a staged phase text, schema, core/flow.ts, core/task/stages.ts or core/docs/names.ts needs
//             a staged Workflow artifact change; and the Workflow check passes on the index

import type { Coverage } from "./app-coverage.ts"
import { checkAppGuardRule, checkWorkflowGuardRule, type GuardContext } from "./guard-rules.ts"
import type { Tree } from "./tree.ts"

export type Change = { status: string; path: string; from?: string }
export type Block = { rule: "app" | "workflow"; message: string; fix: string }
export type Verdict = { blocks: Block[]; notes: string[]; escape?: string }

/**
 * For trying the pairing rules on commits made before the models had these files: `mapping` stands
 * in for coverage.json on both sides, and `pairingOnly` skips the whole-model checks.
 */
export type JudgeCommitOptions = {
  mapping?: Coverage
  pairingOnly?: boolean
  /** The files a commit changed, or undefined when it names no commit (for `Model: updated in`). */
  commitFiles?: (commit: string) => string[] | undefined
}

export const TRAILER = "Model: none (<why>)"

/** The reason in a `Model: none (…)` or `Model: unchanged (…)` line, ignoring Git's comment lines. */
export function escapeReason(message: string): string | undefined {
  for (const line of message.split("\n")) {
    if (line.startsWith("#")) continue
    const match = line.match(/^Model:\s*(?:none|unchanged)\s*\((.+)\)\s*$/i)
    const reason = match?.[1]?.trim()
    if (reason && reason.length >= 8 && !/^<(why|reason)>$/.test(reason)) return reason
  }
  return undefined
}

export const UPDATED_IN = "Model: updated in <commit>"

/** The commits named by `Model: updated in <commit>` lines. */
export function updatedIn(message: string): string[] {
  const found: string[] = []
  for (const line of message.split("\n")) {
    if (line.startsWith("#")) continue
    const match = line.match(/^Model:\s*updated in\s+([0-9a-f]{7,40})\b/i)
    if (match?.[1]) found.push(match[1])
  }
  return found
}

export async function judgeCommit(
  changes: Change[],
  message: string,
  index: Tree,
  head: Tree,
  options: JudgeCommitOptions = {},
): Promise<Verdict> {
  const blocks: Block[] = []
  const notes: string[] = []
  const paths = changes.flatMap((change) =>
    change.from ? [change.path, change.from] : [change.path],
  )
  // Model files changed here or in a commit the message names with `Model: updated in <commit>`.
  const staged = new Set(paths)
  for (const commit of updatedIn(message)) {
    const files = options.commitFiles?.(commit)
    if (files === undefined)
      blocks.push({
        rule: "app",
        message: `the message says "Model: updated in ${commit}", which names no commit here`,
        fix: "name the commit that changed the model (git log -- qualitylayer/artifacts), or stage the model change",
      })
    else for (const file of files) staged.add(file)
  }
  const ctx: GuardContext = { changes, paths, staged, index, head, options, blocks, notes }
  checkAppGuardRule(ctx)
  await checkWorkflowGuardRule(ctx)
  return { blocks, notes, escape: blocks.length ? escapeReason(message) : undefined }
}

export function formatVerdict(verdict: Verdict): string {
  const lines: string[] = []
  for (const note of verdict.notes) lines.push(`⚠ Model guard note: ${note}`)
  if (verdict.blocks.length === 0) return lines.join("\n")
  if (verdict.escape) {
    lines.push(
      `Model guard: ${verdict.blocks.length} finding(s) accepted by "Model: none (${verdict.escape})", recorded in this commit:`,
    )
    for (const block of verdict.blocks) lines.push(`  · [${block.rule}] ${block.message}`)
    return lines.join("\n")
  }
  lines.push(
    `✖ Commit blocked: a lasting model would drift from the code (${verdict.blocks.length} finding(s)).`,
  )
  for (const block of verdict.blocks) {
    lines.push(`  ✖ [${block.rule}] ${block.message}`)
    lines.push(`    fix: ${block.fix}`)
  }
  lines.push(
    `  Update the model in this commit, or name the earlier commit that did with \`${UPDATED_IN}\` (docs/agents/models.md). Only when the model truly stays right, add a line \`${TRAILER}\` to the message; it stays in the commit. Never --no-verify.`,
  )
  return lines.join("\n")
}

/** `git diff --cached --name-status -z -M` output as changes. */
export function parseNameStatus(raw: string): Change[] {
  const parts = raw.split("\0").filter((part) => part !== "")
  const changes: Change[] = []
  for (let i = 0; i < parts.length; i++) {
    const status = parts[i] as string
    if (/^[RC]/.test(status)) {
      const from = parts[++i] as string
      const path = parts[++i] as string
      changes.push({ status, path, from })
    } else changes.push({ status, path: parts[++i] as string })
  }
  return changes
}
