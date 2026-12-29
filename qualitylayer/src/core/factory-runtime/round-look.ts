// A request of a round's agent about one pull request, looked up at the forge just now, and what has to be
// true of it before anything is done.

import type { Ctx } from "../../ctx.ts"
import type { RoundFolders, RoundLimits } from "./round-contract.ts"
import { type Forge, type Me, type PullRequest, Refusal, sameName } from "./round-forge.ts"
import { isListed, isMine, type Listed, short, where } from "./round-reading.ts"
import { forgeAt, type Remote } from "./round-remotes.ts"
import type { Source, Tree } from "./round-tree.ts"
import { numberOf } from "./round-words.ts"

/** What one round pushes, replies, reviews, approves and merges at most, in all its stages together. */
export const MOVES_A_ROUND = 20
/** How often it runs a command of the person's at most. */
export const RUNS_A_ROUND = 20
/** What is left of the moves, and the commands it has run. */
export type Moves = { left: number; ran?: number }

/** One stage's dealings with the forge. */
export type Dealings = {
  ctx: Ctx
  root: string
  /** Where the person's commands run and with what; throws with the reason when they may not. */
  commandsIn: () => Promise<{ ctx: Ctx; root: string }>
  limits: RoundLimits
  folders: RoundFolders
  /** QualityLayer's own folder of this stage. */
  dir: string
  remotes: Remote[]
  /** The pull requests this stage is about. */
  listed: readonly Listed[]
  moves: Moves
  /**
   * Someone else's code has been in the agent's folder: whatever ran there may ask in the agent's name
   * from now on, so nothing that acts for the person is done any more.
   */
  strangers: boolean
  /** The commit of each pull request the agent last saw. */
  seen: Map<string, string>
  trees: Map<string, Tree>
  done: string[]
}
export type Look = {
  round: Dealings
  asked: Record<string, unknown>
  forge: Forge
  pr: PullRequest
  me: Me
}

/** Counts a move the moment before it is made, whether it works or not. */
export function spend({ moves }: Dealings): void {
  if (moves.left <= 0)
    throw new Refusal(
      `This round has made its ${MOVES_A_ROUND} moves. Leave the rest to the next one and say so in your report.`,
    )
  moves.left--
}

/** The same for a command of the person's. */
export function spendRun({ moves }: Dealings): void {
  const { ran = 0 } = moves
  if (ran >= RUNS_A_ROUND)
    throw new Refusal(
      `This round has run ${RUNS_A_ROUND} commands. Leave the rest to the next one and say so in your report.`,
    )
  moves.ran = ran + 1
}

/** The repository asked for, when the factory lists it; without a list, the checkout's own. */
function repositoryOf({ limits, remotes }: Dealings, asked: unknown): string {
  const own = remotes.find(({ name }) => name === "origin") ?? remotes[0]
  const listed = limits.repositories.length > 0 ? limits.repositories : own ? [own.repo] : []
  if (asked === undefined && listed.length === 1) return listed[0] as string
  const found = listed.find((repo) => typeof asked === "string" && sameName(repo, asked))
  if (found === undefined)
    throw new Refusal(`This round covers: ${listed.join(", ") || "nothing"}.`)
  if (!/^~?[\w.-]+\/[\w.-]+$/.test(found)) throw new Refusal(`${found} is not owner/name.`)
  return found
}

const remoteOf = ({ remotes }: Dealings, repo: string) =>
  remotes.find((remote) => sameName(remote.repo, repo))

export async function look(round: Dealings, asked: Record<string, unknown>): Promise<Look> {
  const repo = repositoryOf(round, asked.repository)
  const number = numberOf(asked.number, "pull request")
  if (!isListed(round.listed, { repo, number })) {
    const listed = round.listed.map((each) => `#${each.number}`).join(", ")
    const none = "its work command lists none, each on a line that starts with #number"
    throw new Refusal(`${repo}#${number} is not among this stage's: ${listed || none}.`)
  }
  const address = remoteOf(round, repo)?.address ?? round.remotes[0]?.address ?? ""
  const forge = forgeAt(round.ctx, round.root, address)
  const [me, pr] = await Promise.all([forge.me(), forge.read(repo, number)])
  if (!/^[0-9a-f]{40,64}$/.test(pr.head)) throw new Refusal(`${where(pr)} names no commit.`)
  return { round, asked, forge, pr, me }
}

export function mustBeOwn({ pr, me }: Look): void {
  if (!sameName(pr.author, me.login))
    throw new Refusal(`${where(pr)} is by ${pr.author}, not by ${me.login}.`)
}

/** Someone else's, and unchanged since the agent read it. */
export function mustBeRead({ round, pr }: Look): void {
  const seen = round.seen.get(where(pr))
  if (seen === undefined) throw new Refusal(`Read ${where(pr)} first: round show ${pr.number}.`)
  if (seen !== pr.head)
    throw new Refusal(
      `${where(pr)} is at ${short(pr.head)} now, you read ${short(seen)}: read it again.`,
    )
}

export function mustBeOthers({ pr, me }: Look): void {
  if (isMine(me, pr.author)) throw new Refusal(`${where(pr)} is your own person's (${pr.author}).`)
}

export function sourceOf({ round, forge, pr, me }: Look): Source {
  const remote = remoteOf(round, pr.repo)
  if (remote === undefined) throw new Refusal(`This checkout has no remote for ${pr.repo}.`)
  const branch = sameName(pr.author, me.login) && !pr.fork
  return {
    remote: remote.name,
    pr,
    ref: branch ? `refs/heads/${pr.branch}` : forge.ref(pr.number),
  }
}
