// The change a review-only task checks, found before it starts: a pull request (read with the person's
// own gh) or the current branch against its base (read with git). One lookup each, never a poll.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { exec, json, str } from "../integrations/approval-store.ts"
import { signedOutWords } from "../integrations/tickets.ts"
import { PR_LINK, type ReviewSource, type ReviewStart, reviewTarget } from "./review-only.ts"

/**
 * Whether `login` can write to `repo` (owner/name): "write" or "none" when GitHub gave a definite answer (a
 * permission, or 404 for no such collaborator), null when `gh` is missing or could not say (403,
 * network, rate limit), so a caller can ask again later instead of remembering a guess.
 */
export async function writePermission(
  ctx: Ctx,
  root: string,
  repo: string,
  login: string,
): Promise<"write" | "none" | null> {
  const permission = await exec(ctx, root, [
    "gh",
    "api",
    `repos/${repo}/collaborators/${login}/permission`,
    "--jq",
    ".permission",
  ])
  if (permission === null) return null
  if (permission.code === 0) {
    const level = permission.stdout.trim()
    if (level === "") return null
    return /^(admin|maintain|write)$/.test(level) ? "write" : "none"
  }
  return /HTTP 404/.test(permission.stderr) ? "none" : null
}

const PR_FIELDS =
  "number,title,url,author,headRefName,baseRefName,headRefOid,commits,additions,deletions,changedFiles"

async function pullRequestStart(ctx: Ctx, root: string, ref: string): Promise<Result<ReviewStart>> {
  const view = await exec(ctx, root, ["gh", "pr", "view", ref, "--json", PR_FIELDS])
  if (view === null)
    return err({
      code: "bad_args",
      message:
        "Reading a pull request needs the GitHub CLI (gh), signed in. Install it, or review the current branch with an empty request.",
    })
  const pr = json(view) as Record<string, unknown> | null
  if (pr === null)
    return err({
      code: "bad_args",
      message:
        signedOutWords("gh", str(view.stderr), "pull request") ??
        `gh could not read pull request ${ref}: ${str(view.stderr).trim().slice(0, 300) || "no answer"}. Check the link and \`gh auth status\`.`,
    })
  const url = str(pr.url)
  const repo = url.match(PR_LINK)?.[1] ?? ""
  // The review checks the change out from this checkout's remote, so it must be the same repository.
  if (repo !== "" && !(await hasRemoteFor(ctx, root, repo)))
    return err({
      code: "bad_args",
      message: `This checkout has no remote for ${repo}. Start the review from a checkout of ${repo}.`,
    })
  const author = (pr.author ?? {}) as Record<string, unknown>
  const login = str(author.login)
  // A review app installed on the repository counts as inside.
  const bot = author.is_bot === true
  const viewer = str(
    (await exec(ctx, root, ["gh", "api", "user", "--jq", ".login"]))?.stdout,
  ).trim()
  const source: ReviewSource = {
    kind: "pull-request",
    number: Number(pr.number),
    url,
    by: login,
    canWrite:
      bot || login === viewer || (await writePermission(ctx, root, repo, login)) === "write",
    branch: str(pr.headRefName),
    base: str(pr.baseRefName),
    title: str(pr.title),
  }
  const commits = Array.isArray(pr.commits) ? pr.commits.length : 0
  return ok({
    source,
    head: str(pr.headRefOid),
    stats: {
      commits,
      files: Number(pr.changedFiles) || 0,
      additions: Number(pr.additions) || 0,
      deletions: Number(pr.deletions) || 0,
    },
    mine: viewer !== "" && login === viewer,
  })
}

/** Whether one of the checkout's remotes is this GitHub repository (`owner/name`). */
async function hasRemoteFor(ctx: Ctx, root: string, repo: string): Promise<boolean> {
  const remotes = (await ctx.git.run(root, ["remote", "-v"])).stdout
  const name = repo.toLowerCase()
  return remotes
    .split("\n")
    .some(
      (line) =>
        line.toLowerCase().match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\s/)?.[1] === name,
    )
}

async function defaultBase(ctx: Ctx, root: string): Promise<string | null> {
  const head = await ctx.git.run(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
  if (head.code === 0 && head.stdout.trim() !== "") return head.stdout.trim()
  for (const name of ["main", "master", "origin/main", "origin/master"]) {
    const found = await ctx.git.run(root, ["rev-parse", "--verify", "--quiet", name])
    if (found.code === 0) return name
  }
  return null
}

/** "9 files changed, 312 insertions(+), 41 deletions(-)" as numbers. */
export function shortstat(text: string): { files: number; additions: number; deletions: number } {
  const stats = { files: 0, additions: 0, deletions: 0 }
  for (const part of text.split(",")) {
    const [count = "", word = ""] = part.trim().split(" ")
    const n = Number(count)
    if (count === "" || !Number.isInteger(n)) continue
    if (word.startsWith("file")) stats.files = n
    else if (word.startsWith("insertion")) stats.additions = n
    else if (word.startsWith("deletion")) stats.deletions = n
  }
  return stats
}

async function branchStart(ctx: Ctx, root: string): Promise<Result<ReviewStart>> {
  const branch = (await ctx.git.run(root, ["branch", "--show-current"])).stdout.trim()
  if (branch === "")
    return err({
      code: "bad_args",
      message:
        "The checkout is on no branch. Check out the branch to review, or paste a pull request link.",
    })
  const base = await defaultBase(ctx, root)
  if (base === null)
    return err({
      code: "bad_args",
      message: `No base branch to compare ${branch} with: there is no origin/HEAD, main or master. Fetch the default branch (git fetch origin), or paste a pull request link.`,
    })
  // The branch's own commits (two dots); the change since the fork point (three dots).
  const commits = Number(
    (await ctx.git.run(root, ["rev-list", "--count", `${base}..HEAD`])).stdout.trim(),
  )
  if (!Number.isFinite(commits) || commits === 0)
    return err({
      code: "bad_args",
      message: `${branch} has no commits beyond ${base}: nothing to review. Choose a branch with changes or paste a pull request link.`,
    })
  const head = (await ctx.git.run(root, ["rev-parse", "HEAD"])).stdout.trim()
  const stat = shortstat(
    (await ctx.git.run(root, ["diff", "--shortstat", `${base}...HEAD`])).stdout,
  )
  return ok({
    source: { kind: "branch", branch, base: base.replace(/^origin\//, "") },
    head,
    stats: { commits, ...stat },
    mine: true,
  })
}

/** What the review checks: the pull request the words name, or the current branch. */
export async function findReviewStart(
  ctx: Ctx,
  root: string,
  said: string,
): Promise<Result<ReviewStart>> {
  const target = reviewTarget(said)
  if (target === null)
    return err({
      code: "bad_args",
      message:
        'A review takes a pull request link or number, or nothing for the current branch: qualitylayer task start --type review ["<pull request link>"]',
    })
  return "pr" in target ? pullRequestStart(ctx, root, target.pr) : branchStart(ctx, root)
}
