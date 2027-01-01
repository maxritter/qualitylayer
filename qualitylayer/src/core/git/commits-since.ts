// Whose the commits since the build's base are. Sessions that share a checkout commit beside each other, and
// what only others committed is not this task's to check or to review. A file is left out only where the records
// are sure; a commit nobody's record settles stays in, and its reviewer hears that it may be somebody else's.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { quotedBlock } from "../quoted.ts"
import { gitRows, SOURCE } from "../ship/change-paths.ts"
import type { Task } from "../task/store.ts"
import { buildBase } from "./base.ts"
import { ownCommits } from "./own-commits.ts"
import { editsDir, readEdits } from "./session-edits/records.ts"

export type CommitsSince = {
  /** Whether one of them is known to be the task's. */
  own: boolean
  /** The files only other sessions' commits touched. */
  others: string[]
  /** The commits nobody settles, each in a line. */
  unclear: string[]
}

const NONE: CommitsSince = { own: false, others: [], unclear: [] }
const COMMITS_MAX = 512
const START = "\u0001"
const FIELD = "\u0002"

type Commit = { sha: string; subject: string; files: string[] }

async function commitsAfter(ctx: Ctx, root: string, base: string): Promise<Commit[] | null> {
  const format = `--format=${["%x01%H", "%s"].join("%x02")}`
  const shown = ["--first-parent", "-m", "--no-renames", "--name-only", "-z", format]
  const args = ["log", ...shown, `${base}..HEAD`, "--", ...SOURCE]
  const rows = await gitRows(ctx, root, args, { fresh: false })
  const commits = rows?.join("\0").split(START).slice(1)
  if (commits === undefined || commits.length > COMMITS_MAX) return null
  return commits.map((text) => {
    const [head = "", ...files] = text.split("\0")
    const [sha = "", subject = ""] = head.split(FIELD)
    const named = files.map((file) => file.replace(/^\n/, "")).filter(Boolean)
    return { sha, subject, files: named }
  })
}

const isSource = (path: string): boolean => !path.startsWith("docs/plans/")

/** The files this task's sessions edited, and the commits its sessions and those of other tasks made. */
async function recorded(ctx: Ctx, task: Task) {
  const files = new Set<string>()
  const mine = new Set(await ownCommits(ctx, task))
  const theirs = new Set<string>()
  const dir = editsDir(ctx, task.repoId)
  const names = await ctx.fs.readdir(dir).catch(() => [] as string[])
  for (const name of names.filter((each) => each.endsWith(".json"))) {
    const edits = await readEdits(ctx, join(dir, name))
    const own = edits?.task === task.slug
    for (const sha of Object.keys(edits?.commits ?? {})) (own ? mine : theirs).add(sha)
    for (const path of own ? Object.keys(edits.files).filter(isSource) : []) files.add(path)
  }
  return { files, mine, theirs }
}

/** What lies in the checkout's commits since the build's base and is another session's, or nobody knows whose. */
export async function commitsSince(ctx: Ctx, task: Task): Promise<CommitsSince> {
  const base = await buildBase(ctx, task).catch(() => null)
  const commits = base === null ? null : await commitsAfter(ctx, task.repoRoot, base)
  if (commits === null || commits.length === 0) return NONE
  const { files, mine, theirs } = await recorded(ctx, task)
  // What no session's record names can be the person's own, or a generator's: it stays in, as unclear.
  const ownerOf = ({ sha, files: touched }: Commit): "own" | "others" | "unclear" => {
    if (mine.has(sha) || touched.some((path) => files.has(path))) return "own"
    return theirs.has(sha) ? "others" : "unclear"
  }
  const owned = commits.map((commit) => ({ ...commit, owner: ownerOf(commit) }))
  const kept = new Set(owned.flatMap(({ owner, files }) => (owner === "others" ? [] : files)))
  const others = owned.flatMap(({ owner, files }) => (owner === "others" ? files : []))
  return {
    own: owned.some(({ owner }) => owner === "own"),
    others: [...new Set(others)].filter((path) => !kept.has(path)),
    unclear: owned.flatMap(({ owner, sha, subject }) =>
      owner === "unclear" ? [`${sha.slice(0, 9)} ${subject.slice(0, 100)}`] : [],
    ),
  }
}

const SHOWN = 20

/** What a reviewer is told of them; empty where every commit is the task's. */
export async function commitsSection(ctx: Ctx, task: Task): Promise<string> {
  const { others, unclear } = await commitsSince(ctx, task)
  const listed = (lines: readonly string[]) =>
    quotedBlock(
      [
        ...lines.slice(0, SHOWN).map((line) => `- ${line}`),
        ...(lines.length > SHOWN ? [`- and ${lines.length - SHOWN} more`] : []),
      ].join("\n"),
    )
  return [
    others.length === 0
      ? ""
      : `Other sessions committed these files to the same checkout. They are not in this change, so leave them unread:\n\n${listed(others)}`,
    unclear.length === 0
      ? ""
      : `No record says which session made these commits. Read what serves the agreement; what is plainly other work you leave unread, and name it in a \`note\`:\n\n${listed(unclear)}`,
  ]
    .filter(Boolean)
    .join("\n\n")
}
