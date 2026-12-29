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

async function checkCard(
  ctx: Ctx,
  task: Task,
  card: OutlineTask,
  options: { last: CheckRecord | undefined; runner: CommandRunner; reply: StepsReply },
): Promise<void> {
  const { last, runner, reply } = options
  const move = `qualitylayer check task ${card.id}, with --repo <checkout or worktree> when its code is in another repository`
  const place = await repositoryOf(ctx, task, last)
  if (place === null) {
    reply.needs.push({ what: `${card.id} has not run where its code is`, move })
    return
  }
  const checked = await runCheck(ctx, task, { kind: "task", id: card.id }, runner, place)
  if (!checked.ok) {
    reply.needs.push({ what: `${card.id}: ${checked.error.message}`, move })
    return
  }
  const { results, passed, message } = checked.data
  const command = results.map((result) => result.command).join(" && ")
  const shown = results.find((result) => !result.passed) ?? results.at(-1)
  const { exit = null, log = null } = shown ?? {}
  // A card with the command of one that just ran is proven by that run.
  const shared = reply.ran.find((run) => run.passed && run.command === command)
  if (!passed || results.some((result) => result.reused !== true))
    reply.ran.push({
      ...{ proves: card.id, command, passed, exit, log },
      ...(message ? { note: message } : {}),
    })
  else if (shared) shared.proves += `, ${card.id}`
  else reply.stood.push(card.id)
}

/** Every card with a check, but those that wait for something only the person can set up. */
export async function checkCards(ctx: Ctx, task: Task, runner: CommandRunner, reply: StepsReply) {
  const waiting = await humanNeedBlockedTasks(ctx, task)
  const before = await recordsBeforeMove<CheckRecord>(ctx, task, "checks.json")
  const records = [...before, ...(await readCheckRecords(ctx, task))]
  for (const card of allTasks(await readCards(ctx, task.dir))) {
    if (taskCommands(card).length === 0 || waiting.includes(card.id)) continue
    const last = records.findLast((record) => record.scope === card.id)
    await checkCard(ctx, task, card, { last, runner, reply })
  }
}
