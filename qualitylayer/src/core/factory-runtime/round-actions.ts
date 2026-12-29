// The only way out of a round's sandbox. Its agent asks for one move at a time; each is checked here
// against what the person allowed and what the forge says at that moment, then done with the person's
// sign-ins or refused in one sentence. Whatever the agent sends, and whatever stands in a request, a
// comment or a repository file, is untrusted.

import { mkdtemp, realpath, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { RoundFolders, RoundLimits, RoundReply, RoundRequest } from "./round-contract.ts"
import { type Forge, type Me, type PullRequest, Refusal, sameName } from "./round-forge.ts"
import { conversationOf, isMine, refuseMerge, short, shown, where } from "./round-reading.ts"
import { forgeAt, type Remote, remotesOf } from "./round-remotes.ts"
import { refuseSecrets, type Source, type Tree, takeTree } from "./round-tree.ts"
import { numberOf, runCommand, wordsOf } from "./round-words.ts"

export type RoundActions = {
  /** Never throws. One at a time: the mailbox waits for each answer. */
  act(request: unknown): Promise<RoundReply>
  /** One plain line per outward move. */
  done(): readonly string[]
  /** Removes its worktrees; the agent's copies go with the agent's folder. */
  close(): Promise<void>
}

const MAX_PUSHES = 3
/** A round is a process of its own, so this counts the round's, whatever its number of stages. */
let pushes = 0

type Verb = RoundRequest["verb"]
const ALLOWED: Record<Verb, (limits: RoundLimits) => boolean> = {
  show: () => true,
  checkout: () => true,
  push: ({ own }) => own.push,
  reply: ({ own }) => own.reply,
  merge: ({ own }) => own.merge,
  review: ({ others }) => others.review,
  approve: ({ others }) => others.approve,
  run: ({ commands }) => Object.keys(commands).length > 0,
}
export const mayAsk = (limits: RoundLimits, verb: Verb): boolean => ALLOWED[verb](limits)

type Round = {
  ctx: Ctx
  root: string
  limits: RoundLimits
  folders: RoundFolders
  /** QualityLayer's own folder of this round. */
  dir: string
  remotes: Remote[]
  /** The commit of each pull request the agent last saw. */
  seen: Map<string, string>
  trees: Map<string, Tree>
  done: string[]
}
/** One request about one pull request, with what the forge said of it just now. */
type Look = { round: Round; asked: Record<string, unknown>; forge: Forge; pr: PullRequest; me: Me }

/** The repository asked for, when the factory lists it; without a list, the checkout's own. */
function repositoryOf({ limits, remotes }: Round, asked: unknown): string {
  const own = remotes.find(({ name }) => name === "origin") ?? remotes[0]
  const listed = limits.repositories.length > 0 ? limits.repositories : own ? [own.repo] : []
  if (asked === undefined && listed.length === 1) return listed[0] as string
  const found = listed.find((repo) => typeof asked === "string" && sameName(repo, asked))
  if (found === undefined)
    throw new Refusal(`This round covers: ${listed.join(", ") || "nothing"}.`)
  if (!/^~?[\w.-]+\/[\w.-]+$/.test(found)) throw new Refusal(`${found} is not owner/name.`)
  return found
}

const remoteOf = ({ remotes }: Round, repo: string) =>
  remotes.find((remote) => sameName(remote.repo, repo))

async function look(round: Round, asked: Record<string, unknown>): Promise<Look> {
  const repo = repositoryOf(round, asked.repository)
  const number = numberOf(asked.number, "pull request")
  const address = remoteOf(round, repo)?.address ?? round.remotes[0]?.address ?? ""
  const forge = forgeAt(round.ctx, round.root, address)
  const [me, pr] = await Promise.all([forge.me(), forge.read(repo, number)])
  if (!/^[0-9a-f]{40,64}$/.test(pr.head)) throw new Refusal(`${where(pr)} names no commit.`)
  return { round, asked, forge, pr, me }
}

function mustBeOwn({ pr, me }: Look): void {
  if (!sameName(pr.author, me.login))
    throw new Refusal(`${where(pr)} is by ${pr.author}, not by ${me.login}.`)
}

/** Someone else's, and unchanged since the agent read it. */
function mustBeRead({ round, pr }: Look): void {
  const seen = round.seen.get(where(pr))
  if (seen === undefined) throw new Refusal(`Read ${where(pr)} first: round show ${pr.number}.`)
  if (seen !== pr.head)
    throw new Refusal(
      `${where(pr)} is at ${short(pr.head)} now, you read ${short(seen)}: read it again.`,
    )
}

function mustBeOthers({ pr, me }: Look): void {
  if (isMine(me, pr.author)) throw new Refusal(`${where(pr)} is your own person's (${pr.author}).`)
}

function sourceOf({ round, forge, pr, me }: Look): Source {
  const remote = remoteOf(round, pr.repo)
  if (remote === undefined) throw new Refusal(`This checkout has no remote for ${pr.repo}.`)
  const branch = sameName(pr.author, me.login) && !pr.fork
  return {
    remote: remote.name,
    pr,
    ref: branch ? `refs/heads/${pr.branch}` : forge.ref(pr.number),
  }
}

const VERBS: Record<Exclude<Verb, "run">, (at: Look) => Promise<string>> = {
  async show({ round, forge, pr, me }) {
    const text = await shown(forge, pr, me)
    round.seen.set(where(pr), pr.head)
    return text
  },
  async checkout(at) {
    const { round, pr, me } = at
    const key = where(pr)
    const had = round.trees.get(key)
    if (had?.head !== pr.head) {
      const { ctx, root, dir, folders } = round
      const own = sameName(pr.author, me.login)
      const tree = await takeTree(ctx, { root, dir, agent: folders.agent, own }, sourceOf(at))
      await had?.close()
      round.trees.set(key, tree)
    }
    round.seen.set(key, pr.head)
    const { path, since } = round.trees.get(key) as Tree
    const diff = since === null ? "" : ` All of its change: git diff ${since}`
    return `${key} at ${pr.head} is in ${path}.${diff}`
  },
  async push(at) {
    const { round, asked, pr } = at
    const message = wordsOf(asked.text)
    mustBeOwn(at)
    if (pr.fork) throw new Refusal(`${where(pr)} comes from a fork; a round does not push there.`)
    if (pr.branch === pr.base) throw new Refusal(`${pr.branch} is the base branch.`)
    if (pushes >= MAX_PUSHES) throw new Refusal(`A round pushes ${MAX_PUSHES} times at most.`)
    const tree = round.trees.get(where(pr))
    if (tree === undefined) throw new Refusal(`Check it out first: round checkout ${pr.number}.`)
    if (tree.head !== pr.head)
      throw new Refusal(`${where(pr)} moved on to ${short(pr.head)}: check it out again.`)
    const commit = await tree.push(sourceOf(at), message)
    pushes++
    round.seen.set(where(pr), commit)
    round.done.push(
      `Pushed ${short(commit)} to ${where(pr)}: ${message.split("\n")[0]?.slice(0, 100)}`,
    )
    return `Pushed ${commit} to ${pr.branch}.`
  },
  async reply(at) {
    const { round, asked, forge, pr, me } = at
    const text = wordsOf(asked.text)
    mustBeOwn(at)
    const thread = asked.thread
    if (thread !== undefined) {
      const { threads } = await conversationOf(forge, pr, me)
      if (!threads.some(({ id }) => id === thread))
        throw new Refusal(`${where(pr)} has no open thread of that name.`)
    }
    await refuseSecrets(round.ctx, round.dir, text)
    await forge.reply(pr, text, thread as string | undefined)
    round.done.push(`Replied on ${where(pr)}`)
    return `Replied on ${where(pr)}.`
  },
  async review(at) {
    const { round, asked, forge, pr } = at
    const text = wordsOf(asked.text)
    mustBeOthers(at)
    mustBeRead(at)
    const { file, line } = asked
    const whole = file === undefined && line === undefined
    const place = whole ? undefined : { file: wordsOf(file), line: numberOf(line, "line") }
    await refuseSecrets(round.ctx, round.dir, `${text}\n${place?.file ?? ""}`)
    await forge.review(pr, text, place)
    round.done.push(`Commented on ${where(pr)}${place ? `, ${place.file}:${place.line}` : ""}`)
    return `Your review is on ${where(pr)}.`
  },
  async approve(at) {
    const { round, forge, pr, me } = at
    mustBeOthers(at)
    mustBeRead(at)
    const mail = await round.ctx.git.run(round.root, ["config", "user.email"])
    const mine = [...me.accounts, mail.stdout.trim()].map((each) => each.toLowerCase())
    if (pr.writers.some((writer) => mine.includes(writer)))
      throw new Refusal(`Your person wrote commits of ${where(pr)}, so they do not approve it.`)
    await forge.approve(pr, me)
    round.done.push(`Approved ${where(pr)} at ${short(pr.head)}`)
    return `Approved ${where(pr)} at ${pr.head}.`
  },
  async merge(at) {
    const { round, forge, pr, me } = at
    mustBeOwn(at)
    mustBeRead(at)
    await refuseMerge(forge, pr, me)
    await forge.merge(pr)
    round.done.push(`Merged ${where(pr)} at ${short(pr.head)}`)
    return `Merged ${where(pr)} at ${pr.head}.`
  },
}

async function answer(round: Round, request: unknown): Promise<RoundReply> {
  const asked = (typeof request === "object" && request !== null ? request : {}) as Record<
    string,
    unknown
  >
  const verb = asked.verb as Verb
  if (typeof verb !== "string" || !Object.hasOwn(ALLOWED, verb))
    throw new Refusal(`There is: ${Object.keys(ALLOWED).join(", ")}.`)
  if (!mayAsk(round.limits, verb))
    throw new Refusal(`This round may not ${verb}. Say in your report what you would do.`)
  if (verb === "run") {
    const ran = await runCommand(round, asked)
    round.done.push(`Ran ${[asked.name].concat(asked.args ?? []).join(" ")}`)
    return ran
  }
  const at = await look(round, asked)
  if (verb !== "show" && !at.pr.open) throw new Refusal(`${where(at.pr)} is not open.`)
  return { ok: true, text: await VERBS[verb](at) }
}

export async function roundActions(
  ctx: Ctx,
  given: { checkoutRoot: string; limits: RoundLimits; folders: RoundFolders },
): Promise<RoundActions> {
  const { checkoutRoot: root, limits, folders } = given
  const dir = await realpath(await mkdtemp(join(dirname(folders.answers), "trees-")))
  const remotes = await remotesOf(ctx, root)
  const round: Round = {
    ...{ ctx, root, limits, folders, dir, remotes },
    ...{ seen: new Map(), trees: new Map(), done: [] },
  }
  return {
    async act(request) {
      try {
        return await answer(round, request)
      } catch (error) {
        if (error instanceof Refusal) return { ok: false, text: error.message }
        const why = String(error instanceof Error ? error.message : error).split("\n")[0]
        return { ok: false, text: `It did not work: ${why?.slice(0, 200)}` }
      }
    },
    done: () => [...round.done],
    async close() {
      for (const tree of round.trees.values()) await tree.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
