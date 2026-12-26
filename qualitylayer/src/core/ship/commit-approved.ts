// The commit the person makes by their click in the Create pull request sheet: exactly the approved
// files as they were approved, under the message they edited. It is built in an index of its own, so
// what else is changed or staged in the checkout stays as it is; hooks, signing and the author are the
// person's own Git configuration. When a hook or git says no, the checkout goes back to how it was, and
// what was printed goes to the person. Agents never come here.

import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { currentBranch } from "../git/repo.ts"
import { gitPath, ownIndex, settleIndex, twice } from "./commit-index.ts"
import { changeProblem, checkoutProblem, UNTOUCHED } from "./commit-ready.ts"
import { names, type Stopped, stop } from "./commit-stopped.ts"
import {
  type Attempt,
  type CommitInput,
  goBack,
  overtaken,
  snapshot,
  undoRewritten,
} from "./commit-undo.ts"
import { type Contents, changedSince, missingIn } from "./file-contents.ts"
import { type PersonGit, personGit } from "./person-git.ts"
import { SavedFiles } from "./saved-files.ts"

export type Committed = {
  done: true
  commit: string
  subject: string
  branch: string
  /** Said beside a commit that was made: something around it the person should know. */
  note?: string
}

/** The files a new commit changes that are not the approved ones. */
async function foreign(ctx: Ctx, cwd: string, commit: string, open: Contents) {
  const args = ["diff-tree", "-r", "--no-commit-id", "--no-renames", "--name-only", "-z", commit]
  const run = await personGit(ctx, cwd, args)
  return run.out.split("\0").filter((path) => path !== "" && !Object.hasOwn(open, path))
}

/** Which hook printed the refusal: git names none, so the folder says which ones there are. */
async function hookWords(ctx: Ctx, cwd: string, failed: PersonGit): Promise<string> {
  if (failed.code === 124) return "The commit took too long"
  if (
    /gpg failed to sign|failed to write commit object|signing failed|ssh-keygen/i.test(failed.said)
  )
    return "Git could not sign the commit"
  if (/tell me who you are|empty ident/i.test(failed.said)) return "Git does not know who commits"
  const folder = await gitPath(ctx, cwd, "hooks")
  const hooks = []
  for (const hook of ["pre-commit", "commit-msg", "prepare-commit-msg"])
    if (await ctx.fs.exists(join(folder, hook))) hooks.push(hook)
  if (hooks.length === 0) return "Git refused the commit"
  return hooks.length === 1
    ? `The ${hooks[0]} hook stopped the commit`
    : "A hook stopped the commit"
}

/**
 * Whether the branch's tip is this click's own commit and nothing else happened: git's log of HEAD has
 * one step from the approved commit to it. A hook or another session that commits or amends adds one.
 */
async function isOurs({ ctx, cwd, head }: Attempt, ran: PersonGit): Promise<boolean> {
  const before = await personGit(ctx, cwd, ["rev-parse", "--verify", "--quiet", "HEAD@{1}"])
  return ran.code === 0 && before.code === 0 && before.out.trim() === head
}

/** The index the commit is made from, or why there is none and what was undone. */
async function prepareIndex(at: Attempt, index: string): Promise<Stopped | null> {
  const { ctx, cwd, input } = at
  const prepared = await ownIndex(ctx, cwd, index, input.open)
  if (prepared.code !== 0)
    return stop("Git could not prepare the commit", await goBack(at), { output: prepared.said })
  const same = await twice(ctx, cwd, index, input.open)
  if (same === null) return null
  return stop(
    `${same.join(" and ")} are one file on this disk`,
    `${await goBack(at)} Rename it with git mv, then approve that change.`,
  )
}

/** Why the commit that is there now is not the approved change on the approved commit, or null. */
async function notApproved(at: Attempt, made: string, ran: PersonGit): Promise<Stopped | null> {
  const { ctx, cwd, input, head } = at
  const other = [
    ...((await missingIn(ctx, cwd, made, input.open)) ?? []),
    ...(await foreign(ctx, cwd, made, input.open)),
  ]
  const parent = await personGit(ctx, cwd, ["rev-parse", "--verify", "--quiet", `${made}^`])
  if (parent.out.trim() !== head) return overtaken(at, made)
  if (other.length === 0) return null
  return (await isOurs(at, ran)) ? undoRewritten(at, made, other) : overtaken(at, made)
}

/** The approved change is committed: bring the person's index to it, and say what they should know. */
async function finish(at: Attempt, made: string, ran: PersonGit): Promise<Committed | Stopped> {
  const { ctx, cwd, input, head } = at
  const { apart, indexed } = await settleIndex(ctx, cwd, { head, made }, input.open)
  const branch = (await currentBranch(ctx, cwd)) ?? ""
  const asked = input.newBranch ?? at.from ?? ""
  if (branch !== asked)
    return stop(
      `The checkout went to ${branch || "no branch"} while your commit was being made`,
      `Nothing was pushed. Your commit is ${made.slice(0, 7)}. Switch back to ${asked} to go on.`,
    )
  const after = await changedSince(ctx, cwd, input.open)
  const notes = [
    ...(after.length > 0
      ? [`A hook changed ${names(after)} afterwards; that is not in the commit.`]
      : []),
    ...(apart !== null && apart.length > 0
      ? [
          `You had staged another version of ${names(apart)}: it is still staged and not in the commit.`,
        ]
      : []),
    ...(indexed
      ? []
      : ["Git could not refresh the index: git status may show these files as staged."]),
    ...(ran.code !== 0 ? [`The commit is there, but git complained: ${ran.said}`] : []),
  ]
  const subject = await ctx.git.run(cwd, ["log", "-1", "--format=%s", made], { fresh: true })
  return {
    done: true,
    commit: made,
    subject: subject.stdout.trim(),
    branch,
    ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
  }
}

async function commitIn(at: Attempt, scratch: string): Promise<Committed | Stopped> {
  const { ctx, cwd, input, head } = at
  const index = join(scratch, "index")
  const unprepared = await prepareIndex(at, index)
  if (unprepared !== null) return unprepared
  const message = join(scratch, "message")
  await ctx.fs.writeFile(message, `${input.message.trim()}\n`)
  const ran = await personGit(ctx, cwd, ["commit", "--quiet", "-F", message], {
    env: { GIT_INDEX_FILE: index },
  })
  // Asked of git itself, never of a kept answer: whether a commit exists decides everything after it.
  const now = await personGit(ctx, cwd, ["rev-parse", "HEAD"])
  if (now.code !== 0)
    return stop(
      "Git could not say whether the commit was made",
      "Look at the branch in Git first.",
      {
        output: ran.said,
      },
    )
  const made = now.out.trim()
  if (made === head)
    return stop(await hookWords(ctx, cwd, ran), await goBack(at), { output: ran.said })
  return (await notApproved(at, made, ran)) ?? finish(at, made, ran)
}

/** The new branch the commit goes to, checked out; why it could not be created, or null. */
async function startBranch(ctx: Ctx, cwd: string, name: string | null): Promise<Stopped | null> {
  if (name === null) return null
  const switched = await personGit(ctx, cwd, ["switch", "--quiet", "-c", name])
  if (switched.code === 0) return null
  return stop(`Git could not create ${name}`, UNTOUCHED, { output: switched.said })
}

/** Commit the approved files on the person's click. Nothing else is committed, staged or changed. */
export async function commitApproved(
  ctx: Ctx,
  cwd: string,
  input: CommitInput,
): Promise<Committed | Stopped> {
  const problem =
    (await changeProblem(ctx, cwd, input)) ??
    (await checkoutProblem(ctx, cwd, input)) ??
    (await startBranch(ctx, cwd, input.newBranch))
  if (problem !== null) return problem
  const scratch = await mkdtemp(join(tmpdir(), "ql-commit-"))
  try {
    // A deleted file the disk still answers for is there under its new spelling, which is kept.
    const kept = []
    for (const [path, content] of Object.entries(input.open))
      if (content !== null || !(await ctx.fs.exists(join(cwd, path)))) kept.push(path)
    const files = await SavedFiles.of(cwd, kept, join(scratch, "files"))
    const before = await snapshot(ctx, cwd)
    return await commitIn(
      { ctx, cwd, input, from: input.on, head: input.head, files, before },
      scratch,
    )
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
