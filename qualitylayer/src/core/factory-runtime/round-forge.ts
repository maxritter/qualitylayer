// What a round reads from GitHub and Bitbucket Data Center, and the few things it does there, with the
// person's own `gh` and `bkt`. Every act names the commit it is for, as far as the forge takes one, so
// a push between the check and the act does not slip in. What may be asked is round-actions.ts's.

import type { Ctx } from "../../ctx.ts"
import type { PrAccess, PrCheckResult } from "../ship/pr-record.ts"
import type { PrConversation } from "../ship/pr-threads.ts"
import { run } from "../ship/pull-request-run.ts"

/** Why something is not done, as one sentence for the agent and the report. */
export class Refusal extends Error {}

export type PullRequest = {
  repo: string
  number: number
  title: string
  body: string
  url: string
  open: boolean
  draft: boolean
  author: string
  bot: boolean
  branch: string
  head: string
  base: string
  baseHead: string
  fork: boolean
  /** Green only when it ended well: one that still runs or was cancelled is not. */
  checks: { name: string; result: PrCheckResult; green: boolean; detail: string }[]
  /** Each reviewer's last word, with the commit it was given for. */
  approvals: { by: string; commit: string }[]
  objections: string[]
  /** The logins and addresses that wrote its commits, in lower case. */
  writers: string[]
  /** Bitbucket's count of the request's changes; an act names the one it was decided on. */
  version: number
}

/** The signed-in account, and every account of the person's signed in on this computer. */
export type Me = { login: string; accounts: readonly string[] }

export type Forge = {
  me(): Promise<Me>
  read(repo: string, number: number): Promise<PullRequest>
  /** The ref its commits are under, for someone else's request and for a fork's. */
  ref(number: number): string
  conversation(pr: PullRequest): Promise<PrConversation>
  /** Who of the people named can write to the repository; whoever the forge says nothing of cannot. */
  access(pr: PullRequest, said: PrConversation): Promise<PrAccess>
  /** The end of the failed checks' logs, where the forge has them. */
  logs(pr: PullRequest): Promise<string>
  reply(pr: PullRequest, text: string, thread?: string): Promise<void>
  review(pr: PullRequest, text: string, at?: { file: string; line: number }): Promise<void>
  approve(pr: PullRequest, me: Me): Promise<void>
  merge(pr: PullRequest): Promise<void>
}

export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

type Asker = (argv: string[]) => Promise<string>

/** Runs `gh` or `bkt`; what it could not do is a refusal in its own words. */
export const asker =
  (ctx: Ctx, root: string): Asker =>
  async (argv) => {
    const said = await run(ctx, root, argv)
    if (said === null) throw new Refusal(`${argv[0]} is not installed here.`)
    if (said.code === 0) return said.stdout
    const why = (said.stderr.trim() || "no answer").split("\n")[0]?.slice(0, 200)
    throw new Refusal(`${argv[0]} could not do it: ${why}`)
  }

export async function askJson<T>(ask: Asker, argv: string[]): Promise<T> {
  const said = await ask(argv)
  try {
    return JSON.parse(said) as T
  } catch {
    throw new Refusal(`${argv[0]} gave an answer that cannot be read.`)
  }
}

export const lower = (names: (string | undefined)[]): string[] =>
  names.flatMap((name) => (name ? [name.toLowerCase()] : []))
