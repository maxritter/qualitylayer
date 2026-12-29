// Where a click of the person sends things (Create pull request, Push the fix, an approval that opens the
// pull request): every address `git push origin` goes to, as git
// itself resolves them (a push address of its own, several of them, a rewritten one), and the repository
// the request is opened in. What they click shows it, and the click is bound to it.

import { createHash, randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type ReviewDestination, reviewDestination } from "../integrations/review-destination.ts"
import type { Task } from "../task/store.ts"
import { askNobody, type PersonGit, personGit } from "./person-git.ts"

export type PushTarget = {
  /** Every address of the push, resolved: it goes to these and nowhere else. */
  addresses: string[]
  /** The one the pull request takes its branch from; undefined without a remote. */
  source: string | undefined
  /** Each place the branch goes, as a person reads it: `github.com/acme/web`, or a folder's path. */
  to: string[]
  /** The repository the request is opened in. */
  request: ReviewDestination
  /** The branch as that repository names it: with its owner when the push goes to a fork. */
  headOf: (branch: string) => string
  /** All of it as one value: a step taken for another destination is refused. */
  id: string
}

async function addresses(ctx: Ctx, root: string, args: string[]): Promise<string[]> {
  const run = await ctx.git.run(root, ["remote", "get-url", ...args], { fresh: true })
  return run.code === 0 ? run.stdout.split("\n").filter(Boolean) : []
}

/** An address without the name or token it may carry. */
export function shown(address: string): string {
  const { host, project } = reviewDestination(address)
  return host === "" ? address.replace(/\/\/[^/@]*@/, "//") : `${host}/${project}`
}

/**
 * The address of the repository `gh` opens requests in from this checkout: the one the person chose
 * with `gh repo set-default`, else the remote named upstream, github or origin, in that order.
 */
async function requestAddress(ctx: Ctx, root: string): Promise<string> {
  const args = ["config", "--get-regexp", "^remote\\..*\\.gh-resolved$"]
  const chosen = (await ctx.git.run(root, args, { fresh: true })).stdout.split("\n")[0] ?? ""
  const [, remote, value] = /^remote\.(.+)\.gh-resolved (\S+)$/.exec(chosen) ?? []
  if (value !== undefined && value !== "base") return `https://github.com/${value}`
  for (const name of remote === undefined ? ["upstream", "github", "origin"] : [remote]) {
    const [address = ""] = await addresses(ctx, root, [name])
    if (address !== "" && (name === "origin" || reviewDestination(address).host === "github.com"))
      return address
  }
  return ""
}

export async function pushTarget(ctx: Ctx, root: string): Promise<PushTarget> {
  const pushed = await addresses(ctx, root, ["--push", "--all", "origin"])
  const request = reviewDestination(pushed.length === 0 ? "" : await requestAddress(ctx, root))
  const forks = pushed.map(reviewDestination).filter(({ host }) => host === request.host)
  const own = forks.some(({ project }) => project === request.project)
  const isSource = ({ host, project }: ReviewDestination) =>
    host === request.host && project === (own ? request.project : forks[0]?.project)
  const owner = own ? undefined : forks[0]?.project.split("/")[0]
  const key = JSON.stringify([pushed, request.host, request.project])
  return {
    addresses: pushed,
    source: pushed.find((address) => isSource(reviewDestination(address))) ?? pushed[0],
    to: pushed.map(shown),
    request,
    headOf: (branch) => (owner === undefined ? branch : `${owner}:${branch}`),
    id: createHash("sha256").update(key).digest("hex"),
  }
}

/** A branch and the commit it is to be at. */
export type BranchPush = { commit: string; branch: string }

const REPLACED = new Set(["url", "pushurl", "push", "mirror", "gh-resolved"])

/**
 * A remote for one command: origin as it is set up, with these addresses and no others. Its name is
 * new each time, since git adds a remote's settings up: one the person has under that name would get
 * the push too. An address goes in as the rewrite of a name nothing else rewrites, so git neither
 * reads origin's address again nor rewrites this one a second time.
 */
async function exactly(ctx: Ctx, root: string, addresses: string[]) {
  const remote = `qualitylayer-${randomUUID()}`
  const args = ["config", "-z", "--get-regexp", "^remote\\.origin\\."]
  const kept = (await ctx.git.run(root, args, { fresh: true })).stdout.split("\0").filter(Boolean)
  const settings = [
    ...kept.flatMap((row): [string, string][] => {
      const [key = "", ...value] = row.split("\n")
      const name = key.slice("remote.origin.".length)
      return REPLACED.has(name) ? [] : [[`remote.${remote}.${name}`, value.join("\n") || "true"]]
    }),
    ...addresses.flatMap((address, i): [string, string][] => [
      [`url.${address}.insteadOf`, `${remote}-${i}:`],
      [`remote.${remote}.url`, `${remote}-${i}:`],
    ]),
  ]
  const first = Number(ctx.env.get("GIT_CONFIG_COUNT") ?? 0) || 0
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(first + settings.length) }
  for (const [i, [key, value]] of settings.entries()) {
    env[`GIT_CONFIG_KEY_${first + i}`] = key
    env[`GIT_CONFIG_VALUE_${first + i}`] = value
  }
  return { remote, env }
}

/**
 * Push one commit to its branch at the place the person was shown (`to`), and nothing else: their
 * settings may add tags or submodules that nobody was shown. The place is read once more here, and the
 * push goes to exactly what was read. `moved` is where it would go now, when that is another place.
 * `beside`: a second branch the same click sends there, as its screenshots (pr-pictures.ts).
 */
export async function pushShown(
  ctx: Ctx,
  root: string,
  shown: { commit: string; branch: string; to: unknown; beside?: BranchPush | null },
): Promise<{ moved: PushTarget } | { moved: null; pushed: PersonGit }> {
  const now = await pushTarget(ctx, root)
  if (now.id !== shown.to) return { moved: now }
  const { remote, env } = await exactly(ctx, root, now.addresses)
  const args = ["push", "--no-follow-tags", "--recurse-submodules=no", remote]
  const refspecs = [shown, ...(shown.beside ? [shown.beside] : [])].map(
    ({ commit, branch }) => `${commit}:refs/heads/${branch}`,
  )
  const pushed = await personGit(ctx, root, [...args, ...refspecs], { env })
  return { moved: null, pushed }
}

export type There = { commit: string | null } | { failed: string }

/** The commit a branch is at in this remote repository now, null for no such branch; or git's words. */
export async function branchThere(
  ctx: Ctx,
  root: string,
  address: string,
  branch: string,
  look: { env?: Record<string, string>; limitMs?: number } = {},
): Promise<There> {
  const ref = `refs/heads/${branch}`
  const { remote, env } = await exactly(ctx, root, [address])
  const run = await personGit(ctx, root, ["ls-remote", "--heads", remote, ref], {
    ...look,
    env: { ...env, ...look.env },
  })
  if (run.code !== 0) return { failed: run.said }
  const row = run.out.split("\n").find((line) => line.endsWith(`\t${ref}`))
  return { commit: row?.split("\t")[0] ?? null }
}

const LOOK_MS = 10_000

/**
 * Where the branch is in every place a push goes to, asked with what git can sign in with already and
 * for a few seconds at most: at one commit in all of them, else what the first other one says.
 */
export async function branchAt(
  ctx: Ctx,
  root: string,
  { addresses }: Pick<PushTarget, "addresses">,
  branch: string,
  commit: string,
): Promise<There> {
  const look = { env: await askNobody(ctx, root), limitMs: LOOK_MS }
  const all = await Promise.all(
    addresses.map((address) => branchThere(ctx, root, address, branch, look)),
  )
  return all.find((there) => "failed" in there || there.commit !== commit) ?? { commit }
}

/** Where a push goes now, said when it is no longer where the person was shown. */
export const goesNow = ({ to }: Pick<PushTarget, "to">): string =>
  to.length === 0 ? "This repository has no remote now." : `It goes to ${to.join(" and ")} now.`

type Pushed = { commit: string; to: string }

const pushedPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "pushed.json")

/** The click pushed this commit to this destination. */
export const notePushed = (ctx: Ctx, task: Task, pushed: Pushed): Promise<void> =>
  ctx.fs.atomicWrite(pushedPath(task), `${JSON.stringify(pushed)}\n`)

/** What was pushed is not there any more: the next click pushes again. */
export const forgetPushed = (ctx: Ctx, task: Task): Promise<void> =>
  ctx.fs.remove(pushedPath(task)).catch(() => undefined)

/** Whether an earlier click pushed exactly this commit to exactly this destination. */
export async function wasPushed(ctx: Ctx, task: Task, asked: Pushed): Promise<boolean> {
  try {
    const kept = JSON.parse(await ctx.fs.readFile(pushedPath(task))) as Partial<Pushed>
    return kept.commit === asked.commit && kept.to === asked.to
  } catch {
    return false
  }
}
