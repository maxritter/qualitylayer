import { type Ctx, ok, type Result } from "../../ctx.ts"
import { branchState } from "../git/branch.ts"
import { currentBranch } from "../git/repo.ts"
import { refused } from "../next/refusal.ts"
import type { Task } from "../task/store.ts"
import {
  exec,
  GH,
  ghMissing,
  git,
  json,
  list,
  readSent,
  type Sent,
  str,
  writeSent,
} from "./approval-store.ts"

/** The branch a pull request goes into: origin's default branch, else the one checked out. */
export async function baseBranch(ctx: Ctx, root: string): Promise<string | null> {
  const head = await git(ctx, root, [
    "symbolic-ref",
    "--quiet",
    "--short",
    "refs/remotes/origin/HEAD",
  ])
  if (head.code === 0 && head.stdout.trim().startsWith("origin/"))
    return head.stdout.trim().slice("origin/".length)
  const current = await git(ctx, root, ["rev-parse", "--abbrev-ref", "HEAD"])
  const name = current.stdout.trim()
  return current.code === 0 && name !== "" && name !== "HEAD" ? name : null
}

/** The signed-in account: whose own review never approves. */
export async function senderOf(ctx: Ctx, root: string): Promise<string | null> {
  const done = await exec(ctx, root, ["gh", "api", "user", "--jq", ".login"])
  if (done === null || done.code !== 0) return null
  return done.stdout.trim() || null
}

/** The host origin is on, as configured ("local" for a folder); null without an origin. */
async function originHost(ctx: Ctx, root: string): Promise<string | null> {
  const url = await originUrl(ctx, root)
  if (url === "") return null
  // A folder on this computer is a remote all the same, on no host.
  if (url.startsWith("/") || url.startsWith("file:") || /^[A-Za-z]:[\\/]/.test(url)) return "local"
  const scp = url.match(/^[^@/]+@([^:]+):/)
  if (scp) return (scp[1] as string).toLowerCase()
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** origin's URL as configured: a test or a mirror may route it elsewhere with insteadOf. */
export async function originUrl(ctx: Ctx, root: string): Promise<string> {
  const done = await ctx.git.run(root, ["config", "--get", "remote.origin.url"])
  return done.code === 0 ? done.stdout.trim() : ""
}

/** `owner/name` of a GitHub origin, or null. */
async function repoOf(ctx: Ctx, root: string): Promise<string | null> {
  const url = await originUrl(ctx, root)
  const found = url.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/)
  return found ? `${found[1]}/${found[2]}` : null
}

/** Why `via` cannot be used from an origin on `host`, or null when it can. */
function hostProblem(host: string | null): string | null {
  if (host === null) return "This repository has no origin remote"
  return host === "github.com" ? null : "origin is not on GitHub"
}

/** GitHub's compare page for `branch` into `base`, with the title and description filled in. */
export function compareUrl(
  repo: string,
  base: string,
  branch: string,
  title: string,
  body: string,
): string {
  const path = `https://github.com/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}`
  return `${path}?expand=1&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`
}

/**
 * A description that fits in the compare page's link: whole sections of `page` while they fit, then a
 * line that says the rest stays in QualityLayer, then `marker`.
 */
export function fitBody(page: string, marker: string, budget: number): string {
  const whole = `${page.trim()}\n\n${marker}`
  if (encodeURIComponent(whole).length <= budget) return whole
  const rest = "_The rest of this review is on its Verify page in QualityLayer._"
  const sections = page.trim().split(/\n(?=## )/)
  let kept = ""
  for (const section of sections) {
    const next = kept === "" ? section : `${kept}\n${section}`
    if (encodeURIComponent(`${next}\n\n${rest}\n\n${marker}`).length > budget) break
    kept = next
  }
  return `${kept === "" ? "" : `${kept.trim()}\n\n`}${rest}\n\n${marker}`
}

async function preflightRemote(
  ctx: Ctx,
  root: string,
): Promise<Result<{ base: string; repo: string }>> {
  const remote = await git(ctx, root, ["remote", "get-url", "origin"])
  if (remote.code !== 0)
    return refused("This repository has no `origin` to push to.", [
      { what: "a remote named origin on GitHub", move: "git remote add origin <url>" },
    ])
  const host = await originHost(ctx, root)
  const repo = await repoOf(ctx, root)
  const offHost = hostProblem(host) ?? (repo === null ? "origin names no GitHub repository" : null)
  if (offHost !== null)
    return refused(
      `${offHost} (${host === "local" ? "a folder on this computer" : (host ?? "no host")}), so the change cannot go to GitHub.`,
      [
        {
          what: "an origin on GitHub",
          move: "approve in the QualityLayer App, or point origin at GitHub",
        },
      ],
    )
  const base = await baseBranch(ctx, root)
  if (base === null)
    return refused(
      "No base branch for the pull request: origin names no default and HEAD is detached.",
      [{ what: "a branch", move: "git switch <branch>" }],
    )
  return ok({ base, repo: repo as string })
}

/** What every send needs first: gh, its login, an origin on GitHub and a base branch. */
export async function preflight(
  ctx: Ctx,
  root: string,
): Promise<Result<{ sender: string; base: string; repo: string }>> {
  if (Bun.which("gh", { PATH: ctx.env.get("PATH") ?? "" }) === null) return ghMissing()
  const sender = await senderOf(ctx, root)
  if (sender === null)
    return refused("gh is not signed in, so the change cannot go to GitHub.", [
      { what: "a gh login", move: GH.login },
    ])
  const remote = await preflightRemote(ctx, root)
  if (!remote.ok) return remote
  return ok({ sender, ...remote.data })
}

/**
 * The open pull request for `branch`, found with gh; null when the person has not created one yet.
 * gh filters by the branch's name alone, so another repository's branch of that name is left out: the
 * person's own was pushed to origin.
 */
export async function findRequest(
  ctx: Ctx,
  root: string,
  sent: Pick<Sent, "branch" | "base">,
): Promise<{ url: string; number: number } | null> {
  const repo = await repoOf(ctx, root)
  if (repo === null) return null
  const found = json(
    await exec(ctx, root, [
      "gh",
      "pr",
      "list",
      "--repo",
      repo,
      "--head",
      sent.branch,
      "--base",
      sent.base,
      "--state",
      "open",
      "--json",
      "number,url,isCrossRepository",
      "--limit",
      "30",
    ]),
  )
  const own = list(found).find((pull) => pull.isCrossRepository === false)
  const number = Number(own?.number)
  return own !== undefined && Number.isInteger(number) && number > 0
    ? { url: str(own.url), number }
    : null
}

/** Whether the request is still open there; when GitHub cannot be asked, it counts as open. */
async function requestOpen(ctx: Ctx, root: string, sent: Sent): Promise<boolean> {
  if (sent.url === undefined) return true
  const done = await exec(ctx, root, [
    "gh",
    "pr",
    "view",
    sent.url,
    "--json",
    "state",
    "--jq",
    ".state",
  ])
  if (done === null || done.code !== 0) return true
  return done.stdout.trim() === "OPEN"
}

/**
 * The send before, while it still stands: pushed and waiting for the person, or a request open there.
 * A closed or merged request is not reused: the next send starts again.
 */
export async function standing(ctx: Ctx, task: Task): Promise<Sent | null> {
  const before = await readSent(ctx, task)
  if (before === null || before.closed === true) return null
  return (await requestOpen(ctx, task.repoRoot, before)) ? before : null
}

/** The branch the change's request goes into; also right where origin names no default branch. */
export const finalBase = async (ctx: Ctx, task: Task): Promise<string | null> =>
  (await branchState(ctx, task)).base ?? baseBranch(ctx, task.repoRoot)

/**
 * Why the change has no pull request from this checkout, or null when it has one: it is on no branch,
 * on another branch than the task's, or on the branch a pull request goes into.
 */
export async function finalBranchProblem(ctx: Ctx, task: Task): Promise<string | null> {
  const branch = await currentBranch(ctx, task.repoRoot)
  if (branch === null) return "The checkout is on no branch, so the change has no pull request"
  if (task.branch !== undefined && task.branch !== branch)
    return `This task was built on ${task.branch}; the checkout is on ${branch}`
  const base = await finalBase(ctx, task)
  if (branch === base) return `The change is on ${base}, the branch a pull request goes into`
  return null
}

/** The request for what was pushed, recorded once the person created it; null while there is none. */
export async function requestFor(ctx: Ctx, task: Task, sent: Sent): Promise<Sent | null> {
  if (sent.number !== undefined) return sent
  const found = await findRequest(ctx, task.repoRoot, sent)
  if (found === null) return null
  const named = { ...sent, url: found.url, number: found.number }
  await writeSent(ctx, task, named)
  return named
}
