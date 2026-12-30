// The only way out of a round's sandbox. Its agent asks for one move at a time; each is checked here
// against what the person allowed and what the forge says at that moment, then done with the person's
// sign-ins or refused in one sentence. Whatever the agent sends, and whatever stands in a request, a
// comment or a repository file, is untrusted.

import { mkdtemp, realpath, rm } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { whyNotMerged } from "../ship/pr-beside.ts"
import { approvalsIn } from "./round-approval.ts"
import type { RoundFolders, RoundLimits, RoundReply, RoundRequest } from "./round-contract.ts"
import { copyOf } from "./round-copy.ts"
import { Refusal, sameName } from "./round-forge.ts"
import {
  type Dealings,
  type Look,
  look,
  type Moves,
  mustBeOthers,
  mustBeOwn,
  mustBeRead,
  sourceOf,
  spend,
  spendRun,
} from "./round-look.ts"
import {
  conversationOf,
  isMine,
  type Listed,
  refuseMerge,
  short,
  shown,
  where,
} from "./round-reading.ts"
import { remotesOf } from "./round-remotes.ts"
import { refuseSecrets, type Tree, takeTree } from "./round-tree.ts"
import { numberOf, runCommand, wordsOf } from "./round-words.ts"

export { MOVES_A_ROUND, type Moves, RUNS_A_ROUND } from "./round-look.ts"

export type RoundActions = {
  /** Never throws. One at a time: the mailbox waits for each answer. */
  act(request: unknown): Promise<RoundReply>
  /**
   * Approves what the agent's last message approves with the word it was given (round-approval.ts), and
   * returns why it did not. Any program the agent runs can ask through the mailbox, but not write that.
   */
  approveIn(message: string, word: string): Promise<string[]>
  /** One plain line per outward move. */
  done(): readonly string[]
  /** Removes what git kept for it; the agent's copies go with the agent's folder. */
  close(): Promise<void>
}

type Verb = RoundRequest["verb"]
const ALLOWED: Record<Verb, (limits: RoundLimits) => boolean> = {
  show: () => true,
  checkout: () => true,
  push: ({ own }) => own.push,
  reply: ({ own }) => own.reply,
  merge: ({ own }) => own.merge,
  review: ({ others }) => others.review,
  run: ({ commands }) => Object.keys(commands).length > 0,
}
export const mayAsk = (limits: RoundLimits, verb: Verb): boolean => ALLOWED[verb](limits)

/** What still may be asked for once someone else's code was checked out. */
const AMONG_STRANGERS: readonly Verb[] = ["show", "checkout", "review"]

/** Someone else's, at the commit the agent had here and names: one pushed later is not what it approves. */
async function approve(at: Look, commit: string): Promise<void> {
  const { round, forge, pr, me } = at
  if (!pr.open) throw new Refusal(`${where(pr)} is not open.`)
  mustBeOthers(at)
  const had = round.trees.get(where(pr))?.head
  if (had === undefined) throw new Refusal(`${where(pr)} was not checked out.`)
  if (had !== pr.head || commit !== pr.head)
    throw new Refusal(
      `${where(pr)} is at ${pr.head} now; checked out was ${had}, and approved ${commit}.`,
    )
  const mail = await round.ctx.git.run(round.root, ["config", "user.email"])
  const mine = [...me.accounts, mail.stdout.trim()].map((each) => each.toLowerCase())
  if (pr.writers.some((writer) => mine.includes(writer)))
    throw new Refusal(`Your person wrote commits of ${where(pr)}, so they do not approve it.`)
  spend(round)
  await forge.approve(pr, me)
  round.done.push(`Approved ${where(pr)} at ${short(pr.head)}`)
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
      if (!isMine(me, pr.author)) round.strangers = true
      const tree = await takeTree(ctx, { root, dir, agent: folders.agent, own }, sourceOf(at))
      await had?.close()
      round.trees.set(key, tree)
    }
    round.seen.set(key, pr.head)
    const { path, since } = round.trees.get(key) as Tree
    const diff = since === null ? "" : ` All of its change: git diff ${since}`
    // An agent that has to type the long path again gets it wrong now and then.
    return `${key} at ${pr.head} is in ${path}. From your folder: ./${basename(path)}.${diff}`
  },
  async push(at) {
    const { round, asked, pr } = at
    const message = wordsOf(asked.text)
    mustBeOwn(at)
    if (pr.fork) throw new Refusal(`${where(pr)} comes from a fork; a round does not push there.`)
    if (pr.branch === pr.base) throw new Refusal(`${pr.branch} is the base branch.`)
    const tree = round.trees.get(where(pr))
    if (tree === undefined) throw new Refusal(`Check it out first: round checkout ${pr.number}.`)
    if (tree.head !== pr.head)
      throw new Refusal(`${where(pr)} moved on to ${short(pr.head)}: check it out again.`)
    const commit = await tree.push(sourceOf(at), message, () => spend(round))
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
    spend(round)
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
    spend(round)
    await forge.review(pr, text, place)
    round.done.push(`Commented on ${where(pr)}${place ? `, ${place.file}:${place.line}` : ""}`)
    return `Your review is on ${where(pr)}.`
  },
  async merge(at) {
    const { round, forge, pr, me } = at
    mustBeOwn(at)
    mustBeRead(at)
    await refuseMerge(forge, pr, me)
    const waits = await whyNotMerged(round.ctx, pr.url)
    if (waits !== null) throw new Refusal(`${where(pr)} is not merged. ${waits}`)
    spend(round)
    await forge.merge(pr)
    round.done.push(`Merged ${where(pr)} at ${short(pr.head)}`)
    return `Merged ${where(pr)} at ${pr.head}.`
  },
}

async function answer(round: Dealings, request: unknown): Promise<RoundReply> {
  const asked = (typeof request === "object" && request !== null ? request : {}) as Record<
    string,
    unknown
  >
  if (asked.verb === "approve" && round.limits.others.approve)
    throw new Refusal(
      "Not with a command: your last message approves, as you were told at the start.",
    )
  const verb = asked.verb as Verb
  if (typeof verb !== "string" || !Object.hasOwn(ALLOWED, verb))
    throw new Refusal(`There is: ${Object.keys(ALLOWED).join(", ")}.`)
  if (!mayAsk(round.limits, verb))
    throw new Refusal(`This round may not ${verb}. Say in your report what you would do.`)
  if (round.strangers && !AMONG_STRANGERS.includes(verb))
    throw new Refusal(
      `Someone else's code is checked out here, so ${verb} is off for the rest of this stage. Say in your report what is left.`,
    )
  if (verb === "run") {
    const place = await round.commandsIn().catch((error: Error) => {
      throw new Refusal(error.message)
    })
    const ran = await runCommand({ ...round, ...place }, asked, () => spendRun(round))
    round.done.push(`Ran ${[asked.name].concat(asked.args ?? []).join(" ")}`)
    return ran
  }
  const at = await look(round, asked)
  if (verb !== "show" && !at.pr.open) throw new Refusal(`${where(at.pr)} is not open.`)
  return { ok: true, text: await VERBS[verb](at) }
}

function whyNot(error: unknown): string {
  if (error instanceof Refusal) return error.message
  const why = String(error instanceof Error ? error.message : error).split("\n")[0]
  return `It did not work: ${why?.slice(0, 200)}`
}

export async function roundActions(
  ctx: Ctx,
  given: {
    checkoutRoot: string
    commandsIn: Dealings["commandsIn"]
    limits: RoundLimits
    folders: RoundFolders
    listed: readonly Listed[]
    moves: Moves
  },
): Promise<RoundActions> {
  const { checkoutRoot: root, commandsIn, limits, folders, listed, moves } = given
  const dir = await realpath(await mkdtemp(join(dirname(folders.answers), "trees-")))
  const [remotes, head] = await Promise.all([
    remotesOf(ctx, root),
    ctx.git.run(root, ["rev-parse", "HEAD"], { fresh: true }),
  ])
  const folder = await mkdtemp(join(dir, "own-"))
  const { copy } = await copyOf(
    ctx,
    { root, folder, agent: folders.agent },
    { commit: head.stdout.trim(), name: "repository" },
  )
  copy.held.close()
  const round: Dealings = {
    ...{ ctx, root, commandsIn, limits, folders, dir, remotes, listed, moves },
    ...{ strangers: false, seen: new Map(), trees: new Map(), done: [] },
  }
  return {
    act: (request) => answer(round, request).catch((error) => ({ ok: false, text: whyNot(error) })),
    async approveIn(message, word) {
      if (!limits.others.approve) return []
      const { approvals, why } = approvalsIn(message, word)
      const refused = why === null ? [] : [why]
      for (const { repository, number, commit } of approvals) {
        await look(round, { repository, number })
          .then((at) => approve(at, commit))
          .catch((error) => refused.push(`#${number} is not approved. ${whyNot(error)}`))
      }
      return refused
    },
    done: () => [...round.done],
    async close() {
      for (const tree of round.trees.values()) await tree.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
