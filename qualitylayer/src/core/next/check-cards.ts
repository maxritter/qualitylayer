// The cards' half of `check steps`: each card's own check through the task's check lock, one by one. A
// pass on unchanged inputs is reused there, so only a card that is missing or older than the code runs.

import type { Ctx } from "../../ctx.ts"
import { readCheckRecords } from "../check-receipts.ts"
import { type CheckRecord, type CommandRunner, runCheck } from "../checks.ts"
import { taskCommands } from "../docs/commands.ts"
import { allTasks, type OutlineTask } from "../docs/outline.ts"
import { readCards } from "../docs/outline-files.ts"
import { approvedCheckouts } from "../git/implement-repository.ts"
import { humanNeedBlockedTasks } from "../open-items.ts"
import { recordsBeforeMove } from "../step-proof.ts"
import type { Task } from "../task/store.ts"

export type StepsReply = {
  passed: boolean
  ran: {
    /** What the run proves: `T2`, or `A1, A4` where several share its command. */
    proves: string
    command: string
    passed: boolean
    exit: number | null
    log: string | null
    note?: string
  }[]
  /** Proven on the code as it is: nothing ran. */
  stood: string[]
  /** Steps this call did not name whose pass is missing or older than the code. */
  older: string[]
  /** What this call cannot run by itself, with the move that proves it. */
  needs: { what: string; move: string }[]
  message: string
}

/** Where the repository a card ran in stands now; null when the Plan has no such repository any more. */
async function placeOf(ctx: Ctx, task: Task, root: string): Promise<string | null> {
  const checkouts = await approvedCheckouts(ctx, task)
  const common = await ctx.git.commonDir(root).catch(() => null)
  const now =
    checkouts.find((each) => each.root === root) ??
    checkouts.find((each) => each.commonDir === common)
  return now?.root ?? null
}

/** The `--repo` a card's check runs with, none for the task's own checkout; null when nothing says which. */
async function repositoryOf(
  ctx: Ctx,
  task: Task,
  last: CheckRecord | undefined,
): Promise<{ repository?: string } | null> {
  if (last?.repository !== undefined) {
    const repository = await placeOf(ctx, task, last.repository)
    return repository === null ? null : { repository }
  }
  return last !== undefined || (await approvedCheckouts(ctx, task)).length === 0 ? {} : null
}

/** A card whose check is asked for, with the last run of it. */
export type DueCard = { card: OutlineTask; last: CheckRecord | undefined }

/** What became of one card; `red` where its check ran and failed by itself, not at the time limit. */
export type CardOutcome = {
  ran?: StepsReply["ran"][number]
  stood?: { id: string; command: string }
  need?: StepsReply["needs"][number]
  red?: boolean
}

export async function checkCard(
  ctx: Ctx,
  task: Task,
  { card, last }: DueCard,
  runner: CommandRunner,
): Promise<CardOutcome> {
  const move = `qualitylayer check task ${card.id}, with --repo <checkout or worktree> when its code is in another repository`
  const place = await repositoryOf(ctx, task, last)
  if (place === null) return { need: { what: `${card.id} has not run where its code is`, move } }
  const checked = await runCheck(ctx, task, { kind: "task", id: card.id }, runner, place)
  if (!checked.ok) return { need: { what: `${card.id}: ${checked.error.message}`, move } }
  const { results, passed, message } = checked.data
  const command = results.map((result) => result.command).join(" && ")
  if (passed && results.every((result) => result.reused)) return { stood: { id: card.id, command } }
  const shown = results.find((result) => !result.passed) ?? results.at(-1)
  const { exit = null, log = null } = shown ?? {}
  return {
    ran: {
      ...{ proves: card.id, command, passed, exit, log },
      ...(message ? { note: message } : {}),
    },
    red: !passed && !results.some((result) => result.timedOut),
  }
}

/** The reply with the cards in it. One with the command of a card that just ran is proven by that run. */
export function withCards(cards: readonly CardOutcome[], reply: StepsReply): StepsReply {
  const ran: StepsReply["ran"] = []
  const stood: string[] = []
  for (const card of cards) {
    if (card.ran) ran.push({ ...card.ran })
    if (card.stood === undefined) continue
    const { id, command } = card.stood
    const shared = ran.find((run) => run.passed && run.command === command)
    if (shared) shared.proves += `, ${id}`
    else stood.push(id)
  }
  const needs = cards.flatMap(({ need }) => need ?? [])
  return { ...reply, ran, stood: [...stood, ...reply.stood], needs: [...needs, ...reply.needs] }
}

/** Every card with a check, but those that wait for something only the person can set up. */
export async function cardsToCheck(ctx: Ctx, task: Task): Promise<DueCard[]> {
  const waiting = await humanNeedBlockedTasks(ctx, task)
  const before = await recordsBeforeMove<CheckRecord>(ctx, task, "checks.json")
  const records = [...before, ...(await readCheckRecords(ctx, task))]
  return allTasks(await readCards(ctx, task.dir))
    .filter((card) => taskCommands(card).length > 0 && !waiting.includes(card.id))
    .map((card) => ({ card, last: records.findLast((record) => record.scope === card.id) }))
}
