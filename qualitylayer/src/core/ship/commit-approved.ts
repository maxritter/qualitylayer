// The commit the person makes by their click in the Create pull request sheet: exactly the approved
// files as they were approved, under the message they edited. It is built in an index of its own, so
// what else is changed or staged in the checkout stays as it is; hooks, signing and the author are the
// person's own Git configuration. When a hook or git says no, the checkout goes back to how it was, and
// what was printed goes to the person. Agents never come here.

import { copyFile, mkdtemp, rm, stat, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { currentBranch, headSha } from "../git/repo.ts"
import { workFileState } from "../git/worktree-status.ts"
import {
  type ApprovedChange,
  changedSince,
  dirtyPaths,
  diskOf,
  missingIn,
  sameContent,
} from "./approved-change.ts"
import { type PersonGit, personGit } from "./person-git.ts"
import { SavedFiles } from "./saved-files.ts"

/** Why a step did not happen, what was printed, and the state everything is in now. */
export type Stopped = { done: false; why: string; state: string; output?: string; review?: true }
export type Committed = {
  done: true
  commit: string
  subject: string
  branch: string
  /** Said beside a commit that was made: something around it the person should know. */
  note?: string
}

export type CommitInput = {
  /** The commit the person approved on: the only one the new commit may stand on. */
  head: string
  open: ApprovedChange["open"]
  message: string
  /** The branch the person saw the checkout on, null for none: a commit goes to no other. */
  on: string | null
  /** The branch to create first, when the checkout stands on the base or on none. */
  newBranch: string | null
}

const UNTOUCHED = "Nothing was committed or pushed."
const RESTORED = "Nothing was committed or pushed. The files and the index are as they were."

const stop = (why: string, state: string, extra: Partial<Stopped> = {}): Stopped => ({
  done: false,
  why,
  state,
  ...extra,
})

const names = (files: string[]) =>
  files.length <= 3
    ? files.join(", ")
    : `${files.slice(0, 3).join(", ")} and ${files.length - 3} more`

/** A merge, rebase, cherry-pick or revert under way: a commit now would be part of it. */
async function unfinished(ctx: Ctx, cwd: string): Promise<string | null> {
  for (const [mark, what] of [
    ["MERGE_HEAD", "merge"],
    ["CHERRY_PICK_HEAD", "cherry-pick"],
    ["REVERT_HEAD", "revert"],
    ["rebase-merge", "rebase"],
    ["rebase-apply", "rebase"],
  ] as const)
    if (await ctx.fs.exists(await gitPath(ctx, cwd, mark))) return what
  return null
}

/** Where git keeps a file of this checkout (a linked worktree has a folder of its own). */
async function gitPath(ctx: Ctx, cwd: string, name: string): Promise<string> {
  const run = await ctx.git.run(cwd, ["rev-parse", "--git-path", name])
  return resolve(cwd, run.stdout.trim() || join(".git", name))
}

/**
 * A copy of the person's index that is as old as theirs. Git compares a file's content only when the
 * index is not newer than the file: in a copy made now, an edit of the same size in the same second as
 * the last index write would pass as no change.
 */
async function copyIndex(from: string, to: string): Promise<void> {
  const { mtimeMs } = await stat(from)
  await copyFile(from, to)
  const second = Math.floor(mtimeMs / 1000)
  await utimes(to, second, second)
}

/**
 * The approved files as they are now, laid over HEAD in an index of their own. It starts from a copy
 * of the person's, which spares git reading every file of a large repository again.
 */
async function ownIndex(ctx: Ctx, cwd: string, file: string, open: ApprovedChange["open"]) {
  const env = { GIT_INDEX_FILE: file }
  await copyIndex(await gitPath(ctx, cwd, "index"), file).catch(() => undefined)
  let read = await personGit(ctx, cwd, ["read-tree", "--reset", "HEAD"], { env })
  if (read.code !== 0) {
    await rm(file, { force: true })
    read = await personGit(ctx, cwd, ["read-tree", "HEAD"], { env })
  }
  if (read.code !== 0) return read
  const paths = Object.keys(open)
  const where = (test: (content: string) => boolean) => paths.filter((p) => test(open[p] ?? ""))
  // What is gone goes first and by its name: where case does not count, the disk still answers for it.
  const steps: [string[], string[]][] = [
    [["--force-remove"], paths.filter((path) => open[path] === null)],
    [["--add", "--remove", "--replace"], paths.filter((path) => open[path] !== null)],
  ]
  if (!(await diskOf(ctx, cwd)).modes)
    steps.push(
      [["--chmod=+x"], where((content) => content.startsWith("100755 "))],
      [["--chmod=-x"], where((content) => content.startsWith("100644 "))],
    )
  for (const [args, among] of steps) {
    if (among.length === 0) continue
    const input = among.map((path) => `${path}\0`).join("")
    const run = await personGit(ctx, cwd, ["update-index", ...args, "-z", "--stdin"], {
      env,
      input,
    })
    if (run.code !== 0) return run
  }
  return read
}

/** Two names in the commit that are one file on this disk, or null: a rename git was not told of. */
async function twice(ctx: Ctx, cwd: string, file: string, open: ApprovedChange["open"]) {
  if ((await diskOf(ctx, cwd)).case) return null
  const paths = Object.keys(open).filter((path) => open[path] !== null)
  if (paths.length === 0) return null
  const among = paths.map((path) => `:(icase,literal)${path}`)
  const run = await personGit(ctx, cwd, ["ls-files", "-z", "--", ...among], {
    env: { GIT_INDEX_FILE: file },
  })
  const seen = new Map<string, string>()
  for (const path of run.out.split("\0").filter(Boolean)) {
    const other = seen.get(path.toLowerCase())
    if (other !== undefined) return [other, path]
    seen.set(path.toLowerCase(), path)
  }
  return null
}

/** The files a new commit changes that are not the approved ones. */
async function foreign(ctx: Ctx, cwd: string, commit: string, open: ApprovedChange["open"]) {
  const args = ["diff-tree", "-r", "--no-commit-id", "--no-renames", "--name-only", "-z", commit]
  const run = await personGit(ctx, cwd, args)
  return run.out.split("\0").filter((path) => path !== "" && !Object.hasOwn(open, path))
}

/**
 * The approved files the person's own index holds another version of: neither what stood in the commit
 * before nor what they approved. It is nowhere else, so it stays staged. Null when git cannot say.
 */
async function stagedApart(
  ctx: Ctx,
  cwd: string,
  head: string,
  open: ApprovedChange["open"],
): Promise<string[] | null> {
  const run = await personGit(ctx, cwd, [
    "diff",
    "--cached",
    "--raw",
    "--no-abbrev",
    "--no-renames",
    "-z",
    head,
    "--",
    ...Object.keys(open).map((path) => `:(literal)${path}`),
  ])
  if (run.code !== 0) return null
  const fields = run.out.split("\0").filter(Boolean)
  const apart = new Set<string>()
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [, mode = "", , object = "", state = ""] = (fields[at] ?? "").split(" ")
    const path = fields[at + 1] ?? ""
    const staged = state.startsWith("D") ? null : `${mode} ${object}`
    if (state.startsWith("U") || !sameContent(staged, open[path])) apart.add(path)
  }
  return [...apart]
}

/** Bring the person's own index to the commit for these files; everything else in it stays staged. */
async function refreshIndex(ctx: Ctx, cwd: string, commit: string, paths: string[]) {
  if (paths.length === 0) return true
  const run = await personGit(ctx, cwd, ["ls-tree", "-z", "--full-tree", commit, "--", ...paths])
  const held = new Map(
    run.out
      .split("\0")
      .filter(Boolean)
      .map((row) => {
        const [meta = "", path = ""] = row.split("\t")
        const [mode = "", , sha = ""] = meta.split(" ")
        return [path, `${mode} ${sha}`] as const
      }),
  )
  const input = paths
    .map((path) => `${held.get(path) ?? `0 ${"0".repeat(commit.length)}`}\t${path}\0`)
    .join("")
  for (let tries = 0; tries < 10; tries++) {
    const set = await personGit(ctx, cwd, ["update-index", "-z", "--index-info"], { input })
    if (set.code === 0) return true
    // Another git command (an editor's status, an agent) holds the index for a moment.
    await ctx.clock.sleep(200)
  }
  return false
}

/** Everything changed in the checkout with what it holds, to tell what a hook did to it. */
async function snapshot(ctx: Ctx, cwd: string): Promise<Map<string, string>> {
  const seen = new Map<string, string>()
  for (const path of await dirtyPaths(ctx, cwd)) seen.set(path, await workFileState(cwd, path))
  return seen
}

function touched(before: Map<string, string>, after: Map<string, string>, open: string[]) {
  const own = new Set(open)
  const changed = [...after].filter(([path, state]) => before.get(path) !== state)
  return changed.map(([path]) => path).filter((path) => !own.has(path))
}

type Attempt = {
  ctx: Ctx
  cwd: string
  input: CommitInput
  /** The branch before the click, and the commit it was at. */
  from: string | null
  head: string
  files: SavedFiles
  before: Map<string, string>
}

/** Put the approved files back, and say where the version is that stood there meanwhile. */
async function putBack({ ctx, cwd, files }: Attempt): Promise<string> {
  const folder = await gitPath(ctx, cwd, join("qualitylayer-replaced", String(ctx.clock.now())))
  const replaced = await files.restore(folder)
  return replaced.length === 0
    ? ""
    : ` ${names(replaced)} changed during the commit: that version is kept in ${folder}.`
}

/** Undo what this click did: the branch it made and what a hook did to the approved files. */
async function goBack(at: Attempt): Promise<string> {
  const { ctx, cwd, input, from, head } = at
  const kept = await putBack(at)
  const other = touched(at.before, await snapshot(ctx, cwd), Object.keys(input.open))
  const also = `${kept}${
    other.length > 0 ? ` A hook also changed ${names(other)}: that is still in the checkout.` : ""
  }`
  if (input.newBranch === null) return `${RESTORED}${also}`
  const back = await personGit(
    ctx,
    cwd,
    from === null ? ["switch", "--quiet", "--detach", head] : ["switch", "--quiet", from],
  )
  if (back.code !== 0)
    return `Nothing was committed or pushed. The checkout is on the new branch ${input.newBranch}, with your files as they were.${also}`
  await personGit(ctx, cwd, ["branch", "-D", input.newBranch])
  return `${RESTORED}${also}`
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
 * Bring the person's index to a commit that holds the approved files. `apart` are the ones they had
 * staged another version of, which stays staged; null when git cannot say.
 */
async function settleIndex({ ctx, cwd, head, input }: Attempt, made: string) {
  const apart = await stagedApart(ctx, cwd, head, input.open)
  const kept = new Set(apart ?? Object.keys(input.open))
  const paths = Object.keys(input.open).filter((path) => !kept.has(path))
  return { apart, indexed: (await refreshIndex(ctx, cwd, made, paths)) && apart !== null }
}

/**
 * Whether the branch's tip is this click's own commit and nothing else happened: git's log of HEAD has
 * one step from the approved commit to it. A hook or another session that commits or amends adds one.
 */
async function isOurs({ ctx, cwd, head }: Attempt, ran: PersonGit): Promise<boolean> {
  const before = await personGit(ctx, cwd, ["rev-parse", "--verify", "--quiet", "HEAD@{1}"])
  return ran.code === 0 && before.code === 0 && before.out.trim() === head
}

/** The commit holds something else than was approved: a hook staged its own changes. */
async function undoRewritten(at: Attempt, made: string, files: string[]): Promise<Stopped> {
  const { ctx, cwd, head } = at
  await personGit(ctx, cwd, [
    "update-ref",
    "-m",
    "QualityLayer: hook changed the commit",
    "HEAD",
    head,
    made,
  ])
  const state = await goBack(at)
  return stop(
    `A hook changed ${names(files)}, so the commit would not have been what you approved`,
    `${state} Ask your agent to apply what the hook wants, then approve that change.`,
  )
}

/**
 * Another commit was made here during the click, by a hook or by someone else. Which one is ours cannot
 * be told for certain, so the branch stays as it is and the person looks at it.
 */
async function overtaken(at: Attempt, made: string) {
  const { ctx, cwd, input } = at
  const kept = await putBack(at)
  if ((await missingIn(ctx, cwd, made, input.open))?.length === 0) await settleIndex(at, made)
  const branch = input.newBranch === null ? "" : ` The checkout is on ${input.newBranch}.`
  return stop(
    "Another commit was made here while yours was being made",
    `Nothing was pushed.${branch}${kept} Look at the new commits first.`,
    { review: true },
  )
}

async function commitIn(at: Attempt, scratch: string): Promise<Committed | Stopped> {
  const { ctx, cwd, input, head } = at
  const index = join(scratch, "index")
  const prepared = await ownIndex(ctx, cwd, index, input.open)
  if (prepared.code !== 0)
    return stop("Git could not prepare the commit", await goBack(at), { output: prepared.said })
  const same = await twice(ctx, cwd, index, input.open)
  if (same !== null)
    return stop(
      `${same.join(" and ")} are one file on this disk`,
      `${await goBack(at)} Rename it with git mv, then approve that change.`,
    )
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
  const other = [
    ...((await missingIn(ctx, cwd, made, input.open)) ?? []),
    ...(await foreign(ctx, cwd, made, input.open)),
  ]
  const parent = await personGit(ctx, cwd, ["rev-parse", "--verify", "--quiet", `${made}^`])
  if (parent.out.trim() !== head) return overtaken(at, made)
  if (other.length > 0)
    return (await isOurs(at, ran)) ? undoRewritten(at, made, other) : overtaken(at, made)
  const { apart, indexed } = await settleIndex(at, made)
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

/** Commit the approved files on the person's click. Nothing else is committed, staged or changed. */
export async function commitApproved(
  ctx: Ctx,
  cwd: string,
  input: CommitInput,
): Promise<Committed | Stopped> {
  if (input.message.trim() === "") return stop("The commit needs a message", UNTOUCHED)
  if (Object.values(input.open).includes(""))
    return stop(
      "The change holds a folder Git cannot commit as a file. Commit it in Git",
      UNTOUCHED,
    )
  const busy = await unfinished(ctx, cwd)
  if (busy !== null)
    return stop(`A ${busy} is under way in this checkout. Finish it in Git first`, UNTOUCHED)
  const changed = await changedSince(ctx, cwd, input.open)
  if (changed.length > 0)
    return stop(
      `${names(changed)} changed after you approved ${changed.length === 1 ? "it" : "them"}`,
      `${UNTOUCHED} Look at the change and approve it first.`,
      { review: true },
    )
  const head = await headSha(ctx, cwd)
  if (head === null) return stop("Git could not read the checkout's commit", UNTOUCHED)
  if (head !== input.head)
    return stop(
      "The checkout moved to another commit after you approved",
      `${UNTOUCHED} Look at the new commits first.`,
      { review: true },
    )
  const from = await currentBranch(ctx, cwd)
  if (from !== input.on)
    return stop(
      `The checkout went to ${from ?? "no branch"} after this sheet was opened`,
      `${UNTOUCHED} Look at the branch again.`,
      { review: true },
    )
  if (input.newBranch !== null) {
    const switched = await personGit(ctx, cwd, ["switch", "--quiet", "-c", input.newBranch])
    if (switched.code !== 0)
      return stop(`Git could not create ${input.newBranch}`, UNTOUCHED, { output: switched.said })
  }
  const scratch = await mkdtemp(join(tmpdir(), "ql-commit-"))
  try {
    // A deleted file the disk still answers for is there under its new spelling, which is kept.
    const kept = []
    for (const [path, content] of Object.entries(input.open))
      if (content !== null || !(await ctx.fs.exists(join(cwd, path)))) kept.push(path)
    const files = await SavedFiles.of(cwd, kept, join(scratch, "files"))
    const before = await snapshot(ctx, cwd)
    return await commitIn({ ctx, cwd, input, from, head, files, before }, scratch)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
