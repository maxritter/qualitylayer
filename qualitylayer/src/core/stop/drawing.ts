// A stop is open and the agent still draws its page: the person can read and decide already, and is
// called once there is a page to read. Every surface that says "needs you" asks `beforeCall` first, so
// they turn together. Pure: the server says that a page is due (page-due.ts), and each surface applies
// the rule at its own clock.

import type { TaskDetail, TaskSummary } from "../../server/api-types.ts"
import { calm, type LiveSignals, livenessOf } from "../live/liveness.ts"
import type { Session } from "../task/store-session.ts"

/**
 * The longest a page holds the call. Drawing and checking one takes a few minutes; an agent still busy
 * after ten draws a very large one or went on with something else, and the plain document is there to
 * read meanwhile.
 */
export const DRAWING_MAX_MS = 10 * 60_000

/** The command by which an agent waits for the person's decision: it handed the stop over. */
const WAITS = /\bgate wait\b/

function handedOver({ tool, hook, cli }: LiveSignals, session: Session | null): boolean {
  // An agent that reports no hooks shows its wait in the session or in the command it runs.
  if (hook === null) return session?.state === "waiting" || WAITS.test(cli?.command ?? "")
  return WAITS.test(tool?.words ?? hook.words)
}

/** Whether an agent is at work since the stop opened, so that its page may still come. */
export function agentDraws(
  signals: LiveSignals | null | undefined,
  session: Session | null,
  since: number,
  now: number,
): boolean {
  const live = calm(signals ?? null)
  if (live === null || now - since >= DRAWING_MAX_MS) return false
  if (live.limit != null || (live.ask?.waiting === true && live.ask.alive)) return false
  return livenessOf(live, now).state === "working" && !handedOver(live, session)
}

type Drawn = Pick<TaskSummary, "pageDue" | "live" | "session" | "batch" | "stopped" | "archived"> &
  Partial<Pick<TaskDetail, "question">>

/** What only the person can give, whatever page is due: a question, a need, a second refusal. */
function asksMeanwhile(task: Drawn): boolean {
  const question = task.question ?? task.live?.question ?? null
  const unanswered = task.batch?.members.some((member) => member.answer === undefined)
  const need = task.live?.needs.some((each) => each.state === "open")
  const refusedTwice = (task.live?.refusal?.count ?? 0) >= 2
  return [question !== null, unanswered, need, refusedTwice].includes(true)
}

/** The agent draws the page of the stop the task stands at, and nothing else needs the person. */
export function drawsPage(task: Drawn, now: number): boolean {
  if (task.pageDue === undefined || task.archived || task.stopped !== undefined) return false
  return (
    !asksMeanwhile(task) && agentDraws(task.live?.signals, task.session, task.pageDue.since, now)
  )
}

/**
 * The task as it reads before the person is called: the agents' work, with no decision asked yet. The
 * task itself while no page is being drawn.
 */
export function beforeCall<T extends TaskSummary>(task: T, now: number): T {
  if (!drawsPage(task, now)) return task
  const { gate: _held, ...factory } = task.factory ?? {}
  return {
    ...task,
    gate: null,
    action: null,
    waitingSince: null,
    openItems: 0,
    needs: [],
    ...(task.stage === "verify" ? { verifyMode: "checking" } : {}),
    ...(task.factory ? { factory } : {}),
  }
}
