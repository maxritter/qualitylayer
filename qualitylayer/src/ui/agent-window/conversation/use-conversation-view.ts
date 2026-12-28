import { useContext, useEffect, useMemo, useRef, useState } from "react"
import type {
  ApprovalDecision,
  ConversationWorker,
  PendingApproval,
} from "../../../core/conversation/types.ts"
import { useNow } from "../../hooks.ts"
import { answerLine } from "./Approval.tsx"
import { ConversationActionsContext } from "./actions.ts"
import { expireAwaiting, settleAwaiting, useAwaiting } from "./awaiting.ts"
import { composerActivity, currentTool } from "./composer-activity.ts"
import {
  isPersonsTurn,
  needsLiveClock,
  stateOf,
  useInterruptCatchup,
  useObservedTurnEnd,
  useRetainedQuestion,
} from "./conversation-state.ts"
import type { ConversationProps } from "./conversation-types.ts"
import { useEarlier } from "./Earlier.tsx"
import { placeChanges } from "./fold.ts"
import { sessionChanges } from "./footer-usage.ts"
import { steadySettings } from "./footer-values.ts"
import { useLatestOnTurn } from "./latest-on-turn.ts"
import { buildBlocks, sessionSpan } from "./model.ts"
import { useOpens } from "./Say.tsx"
import { useConversation, useMore } from "./useConversation.ts"
import { useTurnChanges } from "./useTurnChanges.ts"

/** Just after an answer, the agent's window may still say it waits; the terminal card holds back. */
const SETTLE_MS = 3_000
/** Answered requests that stay as quiet lines at the end of the log. */
const ANSWERS_KEPT = 3

function useSelectedWorker(runKey: string) {
  const [child, setChild] = useState<ConversationWorker>()
  const childRun = useRef("")
  const selectedChild = childRun.current === runKey ? child : undefined
  useEffect(() => {
    if (childRun.current !== runKey) setChild(undefined)
  }, [runKey])
  const select = (worker: ConversationWorker) => {
    childRun.current = runKey
    setChild(worker)
  }
  const clear = () => setChild(undefined)
  return { selectedChild, select, clear }
}

export function wrapAnswerQuestion(
  answerQuestion: ConversationProps["answerQuestion"],
  refresh: () => void,
): ConversationProps["answerQuestion"] {
  if (!answerQuestion) return undefined
  return async (answer, upload) => {
    const result = await (upload ? answerQuestion(answer, upload) : answerQuestion(answer))
    refresh()
    return (
      result ?? {
        status: "refused",
        message: "This answer destination is no longer available.",
      }
    )
  }
}

function buildConversationActivity(options: {
  props: ConversationProps
  loaded: ReturnType<typeof useConversation>["loaded"]
  unavailable: boolean
  failing: boolean
  waiting: boolean
  working: boolean
  askingCount: number
  workerCount: number
  backgroundCount: number
}) {
  const { props, loaded } = options
  return composerActivity({
    active: props.active,
    readOnly: props.readOnly,
    waiting: options.waiting,
    permission: props.run.terminalPrompt === "permission" || options.askingCount > 0,
    helpers: Math.max(options.workerCount, options.backgroundCount),
    startup: props.run.startupPrompt !== undefined,
    menu: props.run.terminalPrompt === "menu",
    started: props.started,
    loaded: loaded !== undefined,
    unavailable: options.unavailable,
    loading: loaded?.hasMore === true,
    failing: options.failing,
    working: options.working,
    tool: options.working ? currentTool(loaded?.events ?? []) : undefined,
    transportStatus: props.transportStatus,
  })
}

export function useConversationView(props: ConversationProps) {
  const { run, on, active, readOnly, task } = props
  const { loaded, unavailable, failing, catchupLimited, refresh, update } = useConversation(
    props.load,
    on,
    props.output,
    props.onClosed,
  )
  const { loadEarlier, showMore } = useMore(props.more, loaded, update)
  useInterruptCatchup(refresh, on, props.interruptPending === true, props.output)
  useObservedTurnEnd(run, loaded, props.onTurnEnd)
  const events = loaded?.events ?? []
  const {
    nativeQuestion,
    showQuestion,
    dismiss: dismissQuestion,
  } = useRetainedQuestion(loaded, props.outside)
  const workers = active ? (loaded?.workers ?? []) : []
  const incomplete = active && loaded?.workersIncomplete === true
  const runKey = `${run.id}:${run.generation}`
  const childState = useSelectedWorker(runKey)
  const [answers, setAnswers] = useState<{ id: string; text: string; at: number }[]>([])
  const asking = (loaded?.approvals ?? []).filter(
    (approval) => !answers.some((done) => done.id === approval.id),
  )
  const waiting = props.waiting || run.terminalPrompt === "permission" || asking.length > 0
  const working =
    active && !waiting && (loaded?.state === "working" || workers.length > 0 || incomplete)
  const answered = (approval: PendingApproval, decision: ApprovalDecision) => {
    setAnswers((list) =>
      [...list, { id: approval.id, text: answerLine(decision, approval), at: Date.now() }].slice(
        -ANSWERS_KEPT,
      ),
    )
    refresh()
  }
  const waits = useAwaiting(run)
  const waitStarted = Date.parse(run.waitSince ?? run.intent?.waitSince ?? "")
  const now = useNow(
    needsLiveClock({
      on,
      working,
      waiting,
      active,
      waitStarted,
      hasWorkers: workers.length > 0,
      incomplete,
      waits,
      hasAnswers: answers.length > 0,
    }),
  )
  const settling = answers.some((done) => now - done.at < SETTLE_MS)
  useEffect(() => expireAwaiting(run, now), [run, now])
  const blocks = useMemo(() => buildBlocks(events, working), [events, working])
  const ended = useMemo(() => events.findLast((event) => event.kind === "turn-end")?.id, [events])
  const compacted = useMemo(
    () => events.findLast((event) => event.kind === "compaction")?.id,
    [events],
  )
  const turnChanges = useTurnChanges(props.loadChanges, on && loaded !== undefined)
  const changes = useMemo(() => placeChanges(blocks, turnChanges), [blocks, turnChanges])
  const sessionTotal = useMemo(() => sessionChanges(turnChanges), [turnChanges])
  const actions = useContext(ConversationActionsContext)
  const background = task ? actions.backgroundWork?.(task) : undefined
  const opens = useOpens({
    ...(task && actions.openFile ? { file: (path: string) => actions.openFile?.(task, path) } : {}),
    ...(task && actions.openCommit
      ? { commit: (sha: string) => actions.openCommit?.(task, sha) }
      : {}),
    ...(task && actions.viewChanges ? { changes: () => actions.viewChanges?.(task) } : {}),
  })
  const state = stateOf({ ...props, waiting }, loaded, unavailable, working)
  const activity = buildConversationActivity({
    props,
    loaded,
    unavailable,
    failing,
    waiting,
    working,
    askingCount: asking.length,
    workerCount: workers.length,
    backgroundCount: background?.count ?? 0,
  })
  const settings = steadySettings(
    runKey,
    {
      unknown: loaded?.hasMore ? ["model", "effort"] : (loaded?.usage?.settingsUnknown ?? []),
      model: loaded?.usage?.model ?? run.settings?.model,
      effort: loaded?.hasMore ? undefined : loaded?.usage?.effort,
    },
    loaded !== undefined && loaded.hasMore !== true,
  )
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const yourTurn = isPersonsTurn({
    readOnly,
    taskAwaitingYou: task !== undefined && actions.awaitingYou?.(task) === true,
    waiting,
    active,
    hasApprovals: asking.length > 0,
  })
  useLatestOnTurn(log, follow, yourTurn ? (ended ?? "your-turn") : "")
  useEffect(() => settleAwaiting(run, events), [run, events])
  const earlier = useEarlier({ loaded, loadEarlier })
  const hidden = useMemo(() => new Set(workers.map((worker) => worker.callId)), [workers])
  const loading = !unavailable && (!loaded || (loaded.source === "none" && events.length === 0))
  const awaitingTerminal = waiting && active && asking.length === 0
  const showTerminalAsk = awaitingTerminal && !settling && !showQuestion
  return {
    loaded,
    unavailable,
    failing,
    catchupLimited,
    refresh,
    showMore,
    events,
    compacted,
    nativeQuestion,
    showQuestion,
    dismissQuestion,
    workers,
    incomplete,
    runKey,
    childState,
    answers,
    asking,
    waiting,
    working,
    answered,
    waits,
    now,
    blocks,
    ended,
    changes,
    sessionTotal,
    live: working || waiting || asking.length > 0,
    actions,
    opens,
    state,
    activity,
    span: sessionSpan(events, loaded?.earlier),
    settings,
    log,
    follow,
    earlier,
    hidden,
    loading,
    showTerminalAsk,
  }
}
