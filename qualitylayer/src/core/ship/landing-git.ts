// What git alone says about a shipped task's landing (core/ship/landing.ts): whether the base holds
// the approved work, whether a merge of it would change nothing (squash, rebase and cherry-pick
// merges), and the commits made after the approved head. No `gh`, no network.

import type { Ctx } from "../../ctx.ts"

export type LandingCommit = {
  sha: string
  subject: string
  files: number
  added: number
  removed: number
}

/** What the approval covered: the head, the branch it is on and the base it goes into. */
export type ApprovedWork = { approvedHead: string; base: string | null; branch: string | null }

/** How many commits after an approval are listed. */
export const SINCE_LIMIT = 50

async function out(ctx: Ctx, cwd: string, args: string[]): Promise<string | null> {
  const result = await ctx.git.run(cwd, args)
  return result.code === 0 && result.stdout.trim() !== "" ? result.stdout.trim() : null
}

export const commitOf = (ctx: Ctx, cwd: string, ref: string) =>
  out(ctx, cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])

export async function isAncestor(
  ctx: Ctx,
  cwd: string,
  older: string,
  newer: string,
): Promise<boolean> {
  return (await ctx.git.run(cwd, ["merge-base", "--is-ancestor", older, newer])).code === 0
}

/**
 * Where work built on the base itself goes next: the base's upstream ("origin/main"), or null in a
 * repository without a remote, where a commit on the base is the end of it.
 */
export async function pushTarget(ctx: Ctx, cwd: string, base: string): Promise<string | null> {
  const upstream = await out(ctx, cwd, ["rev-parse", "--abbrev-ref", `${base}@{upstream}`])
  if (upstream !== null) return upstream
  const remotes = await out(ctx, cwd, ["remote"])
  return remotes === null ? null : `${remotes.split("\n")[0]}/${base}`
}

async function baseRefs(ctx: Ctx, cwd: string, base: string, onIt: boolean): Promise<string[]> {
  const local = `refs/heads/${base}`
  if (onIt) {
    // Its own tip always "contains" the work: with a remote, only what is pushed counts.
    const pushed = await pushTarget(ctx, cwd, base)
    return [pushed === null ? local : `refs/remotes/${pushed}`]
  }
  const upstream = await out(ctx, cwd, ["rev-parse", "--abbrev-ref", `${base}@{upstream}`])
  return [
    local,
    `refs/remotes/origin/${base}`,
    ...(upstream === null ? [] : [`refs/remotes/${upstream}`]),
  ]
}

/** The refs that hold the work once it has landed, as commits: the base, and its upstream. */
export async function baseTips(ctx: Ctx, cwd: string, work: ApprovedWork): Promise<string[]> {
  if (work.base === null) return []
  const refs = await baseRefs(ctx, cwd, work.base, work.branch === work.base)
  const tips: string[] = []
  for (const ref of refs) {
    const tip = await commitOf(ctx, cwd, ref)
    if (tip !== null && !tips.includes(tip)) tips.push(tip)
  }
  return tips
}

/**
 * Git's answer as yes, no, or null when git could not say (a lock, a missing object, an older git):
 * exit 0 is yes and exit 1 an authoritative no for both `merge-base --is-ancestor` and `merge-tree`.
 */
type Answer = boolean | null

async function ancestry(ctx: Ctx, cwd: string, older: string, newer: string): Promise<Answer> {
  const code = (await ctx.git.run(cwd, ["merge-base", "--is-ancestor", older, newer])).code
  return code === 0 ? true : code === 1 ? false : null
}

/** Whether merging the work into `target` changes nothing: squash, rebase and cherry-pick merges. */
async function changesNothing(
  ctx: Ctx,
  cwd: string,
  target: string,
  work: string,
): Promise<Answer> {
  const merged = await ctx.git.run(cwd, [
    "merge-tree",
    "--write-tree",
    "--no-messages",
    target,
    work,
  ])
  if (merged.code === 1) return false
  const tree = merged.code === 0 ? merged.stdout.split("\n")[0]?.trim() : ""
  const baseTree = tree ? await out(ctx, cwd, ["rev-parse", `${target}^{tree}`]) : null
  return tree && baseTree ? tree === baseTree : null
}

async function containsAll(ctx: Ctx, cwd: string, target: string, held: string[]): Promise<Answer> {
  let all: Answer = true
  for (const work of held) {
    const holds = await ancestry(ctx, cwd, work, target)
    if (holds === false) return false
    if (holds === null) all = null
  }
  return all
}

/** The first target `ask` says yes to, or whether any answer on the way was null (git could not say). */
async function anyYes(
  targets: string[],
  ask: (target: string) => Promise<Answer>,
): Promise<{ yes: boolean; unsure: boolean }> {
  let unsure = false
  for (const target of targets) {
    const answer = await ask(target)
    if (answer === true) return { yes: true, unsure }
    if (answer === null) unsure = true
  }
  return { yes: false, unsure }
}

/**
 * A branch reset or rewritten without the approved work also "changes nothing" when merged: that is
 * work thrown away, not landed, so the head must still hold the approved commit.
 */
async function keepsApproved(
  ctx: Ctx,
  cwd: string,
  approvedHead: string,
  head: string,
): Promise<Answer> {
  return head === approvedHead ? true : ancestry(ctx, cwd, approvedHead, head)
}

const unlessSure = (unsure: boolean) => (unsure ? ("unknown" as const) : null)

/**
 * How git shows the work landed: the base holds it, or merging it changes nothing; null when git says
 * it has not, `unknown` when git could not answer (never kept as a "no", so the next round asks again).
 */
export async function mergedBy(
  ctx: Ctx,
  cwd: string,
  work: ApprovedWork,
  tip: string | null,
  targets: string[],
): Promise<"contains" | "same-tree" | "unknown" | null> {
  const held = [work.approvedHead, ...(tip !== null ? [tip] : [])]
  const contained = await anyYes(targets, (target) => containsAll(ctx, cwd, target, held))
  if (contained.yes) return "contains"
  if (work.branch === work.base) return unlessSure(contained.unsure)
  const head = tip ?? work.approvedHead
  const keeps = await keepsApproved(ctx, cwd, work.approvedHead, head)
  if (keeps !== true) return unlessSure(keeps === null || contained.unsure)
  const same = await anyYes(targets, (target) => changesNothing(ctx, cwd, target, head))
  return same.yes ? "same-tree" : unlessSure(contained.unsure || same.unsure)
}

function parseLog(text: string): LandingCommit[] {
  return text
    .split("\x1e")
    .slice(1)
    .map((entry) => {
      const [header = "", ...lines] = entry.split("\n")
      const [sha = "", subject = ""] = header.split("\x1f")
      const commit: LandingCommit = { sha, subject, files: 0, added: 0, removed: 0 }
      for (const line of lines) {
        const [added, removed] = line.split("\t")
        if (added === undefined || removed === undefined) continue
        commit.files += 1
        commit.added += Number(added) || 0
        commit.removed += Number(removed) || 0
      }
      return commit
    })
}

/** Named commits with their subjects and line totals, in the order given; unknown ones are left out. */
export async function describeCommits(
  ctx: Ctx,
  cwd: string,
  shas: string[],
): Promise<LandingCommit[]> {
  const commits: LandingCommit[] = []
  for (const sha of shas.slice(0, SINCE_LIMIT)) {
    const log = await ctx.git.run(cwd, ["log", "-1", "--format=%x1e%H%x1f%s", "--numstat", sha])
    if (log.code === 0) commits.push(...parseLog(log.stdout))
  }
  return commits
}

/** The commits after the approved head, newest first, at most 50. A rewritten branch has none. */
export async function commitsSince(
  ctx: Ctx,
  cwd: string,
  approvedHead: string,
  tip: string | null,
): Promise<LandingCommit[]> {
  if (tip === null || tip === approvedHead || !(await isAncestor(ctx, cwd, approvedHead, tip)))
    return []
  const log = await ctx.git.run(cwd, [
    "log",
    "--first-parent",
    `--max-count=${SINCE_LIMIT}`,
    "--format=%x1e%H%x1f%s",
    "--numstat",
    `${approvedHead}..${tip}`,
  ])
  return log.code === 0 ? parseLog(log.stdout) : []
}
