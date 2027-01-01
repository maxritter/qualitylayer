// A stop is open and the agent still draws its page, checks the change again, or waits for somebody it sent
// to read it: the person can read already, and is called once there is a page to read, its proof stands and
// its agent asks. Every surface that says "needs you" asks `beforeCall` first, so
// they turn together. Pure: the server says that a page is due (page-due.ts), and each surface applies
// the rule at its own clock.

import type { TaskDetail, TaskSummary } from "../../server/api-types.ts"
import { wakesOf } from "../agents/wakes.ts"
import { helperAtWork as atWork } from "../interaction-shell/background-agents.ts"
import { calm, type LiveSignals, livenessOf } from "../live/liveness.ts"
import { approvesInAgent } from "../task/sides.ts"
import type { Session } from "../task/store-session.ts"

/**
 * The longest a page holds the call. Drawing and checking one takes a few minutes; an agent still busy
 * after ten draws a very large one or went on with something else, and the plain document is there to
 * read meanwhile.
 */
export const DRAWING_MAX_MS = 10 * 60_000

/** The agent waits for the person's decision: it handed the stop over. */
function handedOver({ tool, hook, cli }: LiveSignals, session: Session | null): boolean {
  // An agent that reports no hooks shows its wait in the session or in the command it runs.
  if (hook === null) return session?.state === "waiting" || /\bgate wait\b/.test(cli?.command ?? "")
  return (tool ?? hook).waits === "decision"
}

/** Whether an agent works on the task now: not held by its plan limit, not waiting for the person. */
export function agentAtWork(
  signals: LiveSignals | null | undefined,
  session: Session | null,
  now: number,
): boolean {
  const live = calm(signals ?? null)
  if (live === null) return false
  if (live.limit != null || (live.ask?.waiting === true && live.ask.alive)) return false
  return livenessOf(live, now).state === "working" && !handedOver(live, session)
}

/** Whether an agent is at work since the stop opened, so that its page may still come. */
export const agentDraws = (
  signals: LiveSignals | null | undefined,
  session: Session | null,
  since: number,
  now: number,
): boolean => now - since < DRAWING_MAX_MS && agentAtWork(signals, session, now)

type Drawn = Pick<
  TaskSummary,
  "pageDue" | "live" | "session" | "helpers" | "batch" | "stopped" | "archived"
> &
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

/** The agent or one of its helpers works on the task now. */
export const workedOn = (
  {
    signals,
    session,
    helpers,
  }: { signals: LiveSignals | null | undefined } & Pick<TaskSummary, "session" | "helpers">,
  now: number,
): boolean => agentAtWork(signals, session, now) || helpers.some((each) => atWork(each, now))

/**
 * The agents check the change again: it was sent back to them, or it moved on since its review and one
 * of them is at work. One that only moved on waits for the person.
 */
export const rechecks = (
  task: Pick<TaskSummary, "stage" | "verifyMode" | "gate" | "live" | "session" | "helpers">,
  now: number,
): boolean =>
  task.stage === "verify" &&
  task.verifyMode === "rechecking" &&
  ((task.gate?.decision === "changes" && task.gate.unsaid !== true) ||
    workedOn({ ...task, signals: task.live?.signals }, now))

type Going = Pick<TaskSummary, "stage" | "session" | "helpers"> &
  Partial<Pick<TaskSummary, "answers" | "approvals">> & {
    gate?: { target: string; decision: string; opened: number } | null | undefined
    live?: { signals?: LiveSignals | null; backgroundRunning?: boolean } | undefined
  }

/** A helper of its own still reads the change, so its agent goes on once it answers. */
const isRead = ({ helpers, live }: Going, now: number): boolean =>
  helpers.some((each) => atWork(each, now)) ||
  (live?.signals?.agents.some(({ stopped }) => stopped === null) ?? false)

/** Its hooks name the call that asks the person, so while it works without one it has not asked yet. */
const ASKS_BY_HOOK = new Set<string | null>(["claude-code"])

/** Whether something of its own starts the agent's next turn. An agent whose record cannot say has none. */
export const wakesItself = ({ live }: Pick<Going, "live">): boolean =>
  live?.backgroundRunning === true && wakesOf(live.signals?.agent).wakes === "record"

/** The final approval opened a moment ago: an agent still busy after that went on with something else. */
const justOpened = ({ stage, gate }: Going, now: number): boolean =>
  stage === "verify" &&
  gate?.target === "final" &&
  gate.decision === "pending" &&
  now - gate.opened < DRAWING_MAX_MS

/** It waits for the person, or for its plan limit. */
const waits = (signals: LiveSignals, session: Session | null): boolean =>
  signals.limit != null ||
  handedOver(signals, session) ||
  [signals.tool, signals.hook].some((each) => each?.waits !== undefined)

/**
 * The records are complete and the final approval is open, and its agent has not asked for it: it goes on,
 * or it waits for somebody who still reads the change. An approval asked for and taken back reads as a fault.
 */
export function goesOn(task: Going, now: number): boolean {
  const { answers, approvals, session } = task
  const signals = calm(task.live?.signals ?? null)
  if (signals === null || !justOpened(task, now) || waits(signals, session)) return false
  const { state } = livenessOf(signals, now)
  const works = state === "working"
  if (!works && state !== "turn-end") return false
  // Where the App asks, the person may approve while the agent writes its last words.
  const askedThere = answers !== undefined && approvesInAgent({ answers, approvals })
  const moves = works ? ASKS_BY_HOOK.has(signals.agent) : wakesItself(task)
  return isRead(task, now) || (askedThere && moves)
}

/**
 * The open stop is still the agents': they draw its page, go on with the change or check it again, and ask
 * nothing. An approval the person gave meanwhile stands.
 */
export function agentsHold(
  task: Drawn & Pick<TaskSummary, "stage" | "verifyMode" | "gate">,
  now: number,
): boolean {
  if (drawsPage(task, now)) return true
  if (asksMeanwhile(task)) return false
  if (rechecks(task, now) && task.gate?.decision !== "approved") return true
  return task.stopped === undefined && goesOn(task, now)
}

/**
 * The task as it reads before the person is called: the agents' work, with no decision asked yet. That
 * is while the page is drawn, and while the change is checked again: its own page keeps the review and
 * Approve open, and nothing calls them there. The task itself at any other time.
 */
export function beforeCall<T extends TaskSummary>(task: T, now: number): T {
  if (!agentsHold(task, now)) return task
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
