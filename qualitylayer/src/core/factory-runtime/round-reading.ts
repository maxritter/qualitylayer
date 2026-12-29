// A pull request as a round reads it: what of it the agent sees, and whether it may be merged.

import { quotedBlock } from "../quoted.ts"
import { isOutside, readable } from "../ship/pr-access.ts"
import type { PrConversation, PrRemark } from "../ship/pr-threads.ts"
import { type Forge, type Me, type PullRequest, Refusal, sameName } from "./round-forge.ts"

export const where = ({ repo, number }: PullRequest) => `${repo}#${number}`
export const short = (sha: string) => sha.slice(0, 8)

/** A pull request a stage is about; without a repository, in any the round covers. */
export type Listed = { repo?: string; number: number }

/**
 * The pull requests a `work` command printed: each on a line of its own that starts with `#12` or
 * `owner/name#12`, or as `gh pr list` prints it. Further on in a line stand other people's words.
 */
export const listedIn = (text: string): Listed[] =>
  [...text.matchAll(/^[ \t]*(?:([\w.~-]+\/[\w.-]+)?#|(?=\d+\t))(\d{1,9})\b/gm)].map(
    ([, repo, number]) => ({ ...(repo ? { repo } : {}), number: Number(number) }),
  )

/** The pull requests a trigger saw change, from the event QualityLayer wrote (untrusted-event.ts). */
export function changedIn(event: string): Listed[] {
  const json = event.split("\n").find((line) => line.startsWith("{")) ?? "{}"
  const { items = [] } = JSON.parse(json) as { items?: { repository: string; number: number }[] }
  return items.map(({ repository, number }) => ({ repo: repository, number }))
}

export const isListed = (listed: readonly Listed[], pr: { repo: string; number: number }) =>
  listed.some(
    ({ repo, number }) => number === pr.number && (repo === undefined || sameName(repo, pr.repo)),
  )

/** The request with its text as its author's own remark, so an outsider's text is left out like a comment. */
export async function conversationOf(forge: Forge, pr: PullRequest, me: Me) {
  const said = await forge.conversation(pr)
  const text: PrRemark & { mine: boolean } = {
    id: "description",
    by: pr.author,
    text: pr.body.slice(0, 8000),
    url: "",
    at: 0,
    bot: pr.bot,
    mine: sameName(pr.author, me.login),
  }
  const all: PrConversation = { threads: said.threads, remarks: [text, ...said.remarks] }
  const access = await forge.access(pr, all)
  const open = readable(all, access, new Map())
  const left = all.threads.length + all.remarks.length - open.threads.length - open.remarks.length
  return { ...open, left }
}

export async function shown(forge: Forge, pr: PullRequest, me: Me): Promise<string> {
  const [{ threads, remarks, left }, logs] = await Promise.all([
    conversationOf(forge, pr, me),
    forge.logs(pr),
  ])
  const state = pr.open ? (pr.draft ? "draft" : "open") : "not open"
  const lines = [
    `${where(pr)} "${pr.title}" by ${pr.author}, ${state}, ${pr.branch} into ${pr.base}, at ${pr.head}`,
    ...pr.checks.map(({ name, result }) => `Check ${name}: ${result}`),
    ...pr.approvals.map(({ by, commit }) => `Approved by ${by} at ${short(commit)}`),
    ...pr.objections.map((by) => `Changes asked for by ${by}`),
    ...remarks.filter(({ text }) => text.trim()).map(({ by, text }) => `${by}: ${text}`),
    ...threads.map(({ id, path, line, comments }) =>
      [
        `Thread ${id}${path ? ` on ${path}${line === null ? "" : `:${line}`}` : ""}`,
        ...comments.map(({ by, text }) => `  ${by}: ${text.slice(0, 2000)}`),
      ].join("\n"),
    ),
    ...(logs ? [`Failed logs, their end:\n${logs}`] : []),
  ]
  const note = left > 0 ? `\n${left} by people without write access left out.` : ""
  return `${quotedBlock(lines.join("\n").slice(0, 40_000))}${note}`
}

/** Why a request is not merged; each is read from the forge in the same look as its head commit. */
export async function refuseMerge(forge: Forge, pr: PullRequest, me: Me): Promise<void> {
  if (pr.draft) throw new Refusal(`${where(pr)} is a draft.`)
  const [objection] = pr.objections
  if (objection !== undefined) throw new Refusal(`${objection} asked for changes on ${where(pr)}.`)
  const waits = pr.checks.find(({ green }) => !green)
  if (waits !== undefined)
    throw new Refusal(`The check ${waits.name} is not green (${waits.result}).`)
  if (pr.checks.length === 0) throw new Refusal(`No check ran on ${short(pr.head)}.`)
  // An approval of an earlier commit does not cover what a round pushed after it.
  const others = pr.approvals.filter(
    ({ by, commit }) => commit === pr.head && !isMine(me, by) && !sameName(by, pr.author),
  )
  const remarks = others.map(({ by }) => ({ id: "", by, text: "", url: "", at: 0, bot: false }))
  const access = await forge.access(pr, { threads: [], remarks })
  if (!remarks.some((approval) => !isOutside(approval, access)))
    throw new Refusal(
      `Nobody else with write access approved ${where(pr)} at ${short(pr.head)}; an approval of an earlier commit does not count.`,
    )
}

export const isMine = ({ accounts }: Me, name: string) =>
  accounts.some((each) => sameName(each, name))
