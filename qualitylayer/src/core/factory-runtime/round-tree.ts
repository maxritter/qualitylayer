// The files of one pull request in a round. The agent works in a copy (round-copy.ts); a push reads what it
// changed there as plain bytes into an index of QualityLayer's own and commits that, so git never works in a
// folder the agent can change under it: no hook, config, filter or inner repository of its making runs with
// the person's sign-ins, and no file of theirs is written or deleted.

import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { scanChanges } from "../code-quality/scanners/scan.ts"
import { worktrees } from "../git/repo.ts"
import { repoIdFrom } from "../paths.ts"
import { sessionHere } from "../run/checkout-busy.ts"
import { apply, type Copy, changesIn, type Git, refuseFiltered } from "./round-changes.ts"
import { copyOf, quietGit } from "./round-copy.ts"
import { type PullRequest, Refusal } from "./round-forge.ts"

const NETWORK_MS = 120_000

/** What CI runs, and what brings other repositories in: a person changes these. */
const NOT_BY_A_ROUND =
  /^(?:\.github\/(?:workflows|actions)\/|bitbucket-pipelines\.yml$|\.gitmodules$)/i

/**
 * Refuses text that holds a secret, and any text while it cannot be scanned. The words are scanned in a
 * folder of their own, so no scanner settings from the repository apply, below blank lines that hide
 * what kind of file they look like, and without the marks that would have a line skipped.
 */
export async function refuseSecrets(ctx: Ctx, dir: string, text: string): Promise<void> {
  const folder = await mkdtemp(join(dir, "scan-"))
  try {
    const plain = text.replaceAll("\0", "").replace(/(leaks):(allow)/gi, "$1 $2")
    await writeFile(join(folder, "outgoing.txt"), `${"\n".repeat(9000)}${plain}\n`)
    const [scan] = await scanChanges(ctx, folder, ["outgoing.txt"], { only: ["secrets"] })
    const [found] = scan?.findings ?? []
    if (found !== undefined)
      throw new Refusal(`It holds what looks like a secret (${found.rule}), so nothing was sent.`)
    if (scan?.state !== "clean")
      throw new Refusal(
        `It could not be scanned for secrets (${scan?.notChecked[0]?.reason ?? "no scanner"}), so nothing was sent.`,
      )
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/** Someone's work on the branch in this repository's other checkouts, which a push would run into. */
async function refuseBusy(ctx: Ctx, root: string, git: Git, from: Source): Promise<void> {
  const { remote, pr } = from
  const listed = await git([
    "for-each-ref",
    "--format=%(refname:short)%09%(upstream)",
    "refs/heads",
  ])
  const names = listed
    .split("\n")
    .map((line) => line.split("\t"))
    .filter(([name, up]) => name === pr.branch || up === `refs/remotes/${remote}/${pr.branch}`)
    .map(([name]) => name as string)
  for (const name of names)
    if ((await git(["rev-list", "--count", `${pr.head}..refs/heads/${name}`])).trim() !== "0")
      throw new Refusal(`The branch ${name} has commits on this computer that are not pushed.`)
  const commonDir = await ctx.git.commonDir(root)
  const repoId = commonDir === null ? "" : repoIdFrom(commonDir)
  for (const { path, branch } of await worktrees(ctx, root)) {
    if (branch === null || !names.includes(branch) || !(await ctx.fs.exists(path))) continue
    if (await sessionHere(ctx, { slug: "", repoId, repoRoot: path, dir: path }))
      throw new Refusal(`An agent session works on ${branch} in ${path}.`)
    const status = await ctx.git.run(path, ["status", "--porcelain"], { childRepository: true })
    if (status.code !== 0 || status.stdout !== "")
      throw new Refusal(`${branch} has changes in ${path} that are not committed.`)
  }
}

export type Source = {
  remote: string
  pr: PullRequest
  /** Where its commits are on the remote. */
  ref: string
}
export type Tree = {
  /** The agent's copy. */
  readonly path: string
  /** The commit it is at. */
  readonly head: string
  /** Where the change began, for a diff of all of it. */
  readonly since: string | null
  /** `going` is called when nothing is left to refuse, right before it goes out. */
  push(from: Source, message: string, going: () => void): Promise<string>
  close(): Promise<void>
}

/** Refuses what a round never changes, by what git would commit and not by what the agent says. */
async function refusePaths(git: Git, head: string): Promise<void> {
  const raw = await git(["diff", "--cached", "--raw", "-z", "--no-renames", head])
  const rows = raw.split("\0").filter(Boolean)
  if (rows.length === 0) throw new Refusal("There is no change to push.")
  for (let at = 0; at + 1 < rows.length; at += 2) {
    const [before = "", after = ""] = (rows[at] as string).slice(1).split(" ")
    const path = rows[at + 1] as string
    if (NOT_BY_A_ROUND.test(path))
      throw new Refusal(`A round does not change ${path}. Leave it and say so in your report.`)
    if ([before, after].includes("160000"))
      throw new Refusal(`${path} is a repository of its own; it cannot be pushed.`)
  }
}

/** The words of a change as they would go out: its message, file names and the lines it adds. */
async function outgoing(git: Git, head: string, message: string): Promise<string> {
  const diff = await git([
    ...["diff", "--cached", "--unified=0", "--text", "--no-color", "--no-ext-diff"],
    ...["--no-textconv", "--no-renames", head],
  ])
  const added = diff.split("\n").flatMap((line) => (line.startsWith("+") ? [line.slice(1)] : []))
  return [message, ...added].join("\n")
}

async function pushFrom(
  ctx: Ctx,
  { git, copy, dir }: { git: Git; copy: Copy; dir: string },
  { from, message, going }: { from: Source; message: string; going: () => void },
): Promise<string> {
  const { remote, pr } = from
  const branch = `refs/heads/${pr.branch}`
  await git(["check-ref-format", branch])
  const [main] = (await git(["ls-remote", "--symref", "--", remote, "HEAD"])).split("\n")
  if (!main?.startsWith("ref: ") || main.split(/[ \t]/)[1] === branch)
    throw new Refusal(
      `${pr.branch} is the main branch of ${pr.repo}, or git cannot say; it is not pushed to.`,
    )

  // An earlier try that was refused leaves nothing behind.
  await git(["read-tree", pr.head])
  const changes = await changesIn(git, copy)
  await refuseFiltered(git, changes)
  await apply(git, changes)
  await refusePaths(git, pr.head)
  await refuseSecrets(ctx, dir, await outgoing(git, pr.head, message))

  const tree = (await git(["write-tree"])).trim()
  const commit = (await git(["commit-tree", "-p", pr.head, "-m", message, tree])).trim()
  going()
  // The lease has the server compare the branch with the commit that was checked out, in the same step
  // as the update. The new commit's parent is that one, so nothing can be overwritten.
  await git(
    [
      ...["push", "--porcelain", "--no-verify", "--no-follow-tags", "--no-signed"],
      ...["--recurse-submodules=no", `--force-with-lease=${branch}:${pr.head}`],
      ...["--", remote, `${commit}:${branch}`],
    ],
    { timeoutMs: NETWORK_MS },
  )
  return commit
}

/** Checks a pull request out into a copy in `agent`; what git needs for it lies in `dir`, out of the agent's reach. */
export async function takeTree(
  ctx: Ctx,
  { root, dir, agent, own }: { root: string; dir: string; agent: string; own: boolean },
  from: Source,
): Promise<Tree> {
  const { pr, remote, ref } = from
  const main = (await quietGit(ctx, root))(root)
  const fetch = (what: string) => {
    const quiet = ["--quiet", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head"]
    return main(["fetch", ...quiet, "--refmap=", "--", remote, what], { timeoutMs: NETWORK_MS })
  }
  await fetch(ref)
  await main(["cat-file", "-e", `${pr.head}^{commit}`])
  if (own) await refuseBusy(ctx, root, main, from)
  const since = await fetch(`refs/heads/${pr.base}`)
    .then(() => main(["merge-base", pr.baseHead, pr.head]))
    .then((said) => said.trim())
    .catch(() => null)

  const name = `${pr.repo.split("/")[1]}-${pr.number}-${pr.head.slice(0, 8)}`
  const folder = await realpath(await mkdtemp(join(dir, "tree-")))
  // Enough history that the commit it began at comes along.
  const count = since === null ? "0" : await main(["rev-list", "--count", `${since}..${pr.head}`])
  const wanted = { commit: pr.head, name, commits: Number(count) }
  const { git, copy } = await copyOf(ctx, { root, folder, agent }, wanted)
  let head = pr.head
  return {
    path: copy.path,
    get head() {
      return head
    },
    since,
    async push(now, message, going) {
      await refuseBusy(ctx, root, main, now)
      head = await pushFrom(ctx, { git, copy, dir }, { from: now, message, going })
      return head
    },
    async close() {
      copy.held.close()
      await rm(folder, { recursive: true, force: true })
    },
  }
}
