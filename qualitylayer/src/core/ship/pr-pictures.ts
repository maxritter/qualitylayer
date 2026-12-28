// The recorded screenshots of the result page in its pull request. The description names each one where
// the page shows it, `![what it shows](evidence/screen-….png)`, and the person sees them before the click.
// The click pushes them as one commit without a parent to a branch of their own, `pr-assets/…`, so neither
// the change nor its base ever holds a picture, and the description links to that commit.

import type { Ctx } from "../../ctx.ts"
import { reviewDestination } from "../integrations/review-destination.ts"
import { recordedPictures } from "../stop/fill.ts"
import type { Task } from "../task/store.ts"
import { personGit } from "./person-git.ts"
import { picturesIn, withoutPictures, withPictures } from "./pr-picture-names.ts"
import type { BranchPush, PushTarget } from "./push-target.ts"

export type SentText = { body: string; pictures: BranchPush | null }

/** The way on when the remote refuses the pictures' branch. */
export const WITHOUT = "If it refuses the branch for the screenshots, leave them out."

type Link = (sent: BranchPush, path: string) => string

/** How a pull request on this host shows a file of its repository; null where none is known to. */
export function pictureLink({ source }: Pick<PushTarget, "source">): Link | null {
  const { provider, host, project, web } = reviewDestination(source ?? "")
  if (provider === "github")
    return ({ commit }, path) => `https://${host}/${project}/blob/${commit}/${path}?raw=true`
  if (provider !== "bitbucket" || web === null) return null
  if (host === "bitbucket.org") return ({ commit }, path) => `${web}/raw/${commit}/${path}`
  return web.endsWith("/browse")
    ? ({ branch }, path) =>
        `${web.replace(/browse$/, "raw")}/${path}?at=${encodeURIComponent(`refs/heads/${branch}`)}`
    : null
}

/** What git answers with, in one word; the reason it gives instead is thrown. */
async function made(
  ctx: Ctx,
  cwd: string,
  args: string[],
  options?: Parameters<typeof personGit>[3],
): Promise<string> {
  const run = await personGit(ctx, cwd, args, options)
  if (run.code !== 0) throw new Error(run.said)
  return run.out.trim()
}

/** One commit that holds these pictures and nothing else; the same pictures give the same commit. */
async function pictureCommit(
  ctx: Ctx,
  task: Task,
  pictures: ReadonlyMap<string, Uint8Array>,
  { commit, branch }: BranchPush,
): Promise<BranchPush> {
  const cwd = task.repoRoot
  const rows: string[] = []
  for (const [file, bytes] of pictures) {
    const blob = await made(ctx, cwd, ["hash-object", "-w", "--stdin"], { input: bytes })
    rows.push(`100644 blob ${blob}\t${nameOf(file)}\0`)
  }
  const folder = await made(ctx, cwd, ["mktree", "-z"], { input: rows.join("") })
  const tree = await made(ctx, cwd, ["mktree", "-z"], {
    input: `040000 tree ${folder}\t${task.slug}\0`,
  })
  const date = await made(ctx, cwd, ["show", "-s", "--format=%cI", commit])
  return {
    branch: `pr-assets/${branch}-${tree.slice(0, 7)}`,
    commit: await made(
      ctx,
      cwd,
      ["commit-tree", tree, "-m", `Screenshots for the pull request of ${branch}`],
      { env: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } },
    ),
  }
}

const nameOf = (file: string) => file.slice(file.lastIndexOf("/") + 1)

/**
 * The description as it goes out, and the pictures to push with it: the ones it names, each only while
 * its record stands. Where the host shows none, the text goes without them.
 */
export async function textToSend(
  ctx: Ctx,
  task: Task,
  body: string,
  change: BranchPush,
  target: Pick<PushTarget, "source">,
): Promise<SentText> {
  const link = pictureLink(target)
  const recorded = link === null ? new Map() : await recordedPictures(ctx, task, picturesIn(body))
  if (link === null || recorded.size === 0) return { body: withoutPictures(body), pictures: null }
  const pictures = await pictureCommit(ctx, task, recorded, change)
  const linked = withPictures(body, (file) =>
    recorded.has(file)
      ? link(pictures, [task.slug, nameOf(file)].map(encodeURIComponent).join("/"))
      : undefined,
  )
  return { body: withoutPictures(linked), pictures }
}
