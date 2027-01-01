// A stop on the screen: the page drawn for it, what may be done with it now, and what is open beside it.
// StopPage.tsx lays it out.

import { useCallback, useRef, useState } from "react"
import { PROOF_HEADING } from "../../../core/proof-words.ts"
import { agentsHold } from "../../../core/stop/drawing.ts"
import type { StopView } from "../../../core/stop/types.ts"
import type { TaskDetail } from "../../api.ts"
import { useVariationCount } from "../../artifact/use-variation-count.ts"
import { useNow } from "../../hooks.ts"
import { usePageCode } from "../../review-workspace/shown-code.ts"
import { jumpTo } from "../../step-page/jump.ts"
import { stepIsWorking } from "../readiness.ts"
import type { StageView } from "../stage-view.ts"
import type { DrawnPageHandle } from "./DrawnPage.tsx"
import { type Beside, usePageManager } from "./EditViews.tsx"
import { type EditTold, editTold } from "./edit-told.ts"
import type { OutlineEntry } from "./PageActions.tsx"
import { PROOF_ID } from "./ProofRows.tsx"
import type { StopPageProps } from "./StopPage.tsx"
import type { ShownPage } from "./StopTools.tsx"
import { usePageSeen } from "./use-page-seen.ts"
import { useStopComments } from "./use-stop-comments.ts"

const NO_PROOF: StopView["proof"] = []

/** What the stop's record says of it, and how far the task is. */
function stateOf(task: TaskDetail, { stop, surface }: StageView) {
  const closed = task.archived || task.stage === "shipped" || task.stage === "abandoned"
  const open = stop?.state === "open" && !closed
  return {
    page: stop?.page ?? null,
    facts: stop?.facts ?? null,
    proof: stop?.proof ?? NO_PROOF,
    open,
    // The Plan's comments go to its planner at once, and a review ends in no decision to take them.
    waits: open && surface !== "plan" && surface !== "review",
    /** The person may still change the page by hand. */
    theirs: (stop?.state === "open" || stop?.state === "working") && !closed,
  }
}

/** The page's sections, its own and the rows under it. */
function outlineOf(drawn: DrawnPageHandle | null, proof: StopView["proof"]): OutlineEntry[] {
  const headings = (drawn?.layout?.headings ?? []).flatMap(({ text, level }, at) =>
    level <= 2 ? [{ text, run: () => drawn?.jumpHeading(at) ?? false }] : [],
  )
  if (proof.length === 0) return headings
  const toProof = () => {
    jumpTo(PROOF_ID)
    return true
  }
  return [...headings, { text: PROOF_HEADING, run: toProof }]
}

/** The page as it stands in the App now: what it offers changes as it is laid out, read and edited. */
function useHandle(has: boolean) {
  const handle = useRef<DrawnPageHandle | null>(null)
  const [, moved] = useState(0)
  const onHandle = useCallback(() => moved((n) => n + 1), [])
  return { handle, onHandle, drawn: has ? handle.current : null }
}

/** How the page's agent hears of a change made by hand; absent where the page is not theirs to change. */
function toldOf(
  { task, view, host, api, reload }: StopPageProps,
  { page, theirs, open, waits }: ReturnType<typeof stateOf>,
): EditTold | undefined {
  if (page === null || api === undefined || !theirs) return undefined
  const plan = view.surface === "plan"
  return editTold({
    task: task.id,
    file: page.file,
    plan,
    open,
    waits,
    ask: host.ask,
    api,
    reload,
  })
}

/** Whether the page is edited, and its variations, which stand in its place while they are open. */
function useEditing(
  drawn: DrawnPageHandle | null,
  manager: ReturnType<typeof usePageManager>,
  beside: Beside | null,
): { on: boolean; aside: boolean; variations: ReturnType<typeof useVariationCount> } {
  const variations = useVariationCount(manager ?? undefined, drawn?.html ?? null)
  return { on: drawn?.editor?.on === true, aside: beside === "variations", variations }
}

export function useStopPage(props: StopPageProps) {
  const { task, view, api, reload, markdown, reading = false, instead } = props
  const { stop } = view
  const state = stateOf(task, view)
  const { page } = state
  const now = useNow(state.open, 30_000)
  /** The result is open and its agents go on with it. */
  const held = state.open && view.surface === "verify" && agentsHold(task, now)
  const [point, setPoint] = useState<number | null>(null)
  const [beside, setBeside] = useState<Beside | null>(null)
  const { handle, onHandle, drawn } = useHandle(page !== null)
  // An own stage always has its card.
  const written = markdown.trim() !== "" || instead !== undefined || view.surface === "stage"
  /** The page could not be read and the document stands in its place: reads the page again. */
  const retry = written ? (drawn?.failed ?? null) : null
  const onSeen = usePageSeen(task.id, stop?.stop, {
    none: page === null && !reading,
    unopened: page !== null && retry !== null ? page.revision : null,
  })
  const code = usePageCode(task.id, drawn?.layout?.code, (path) => handle.current?.showCode(path))
  const file = page?.file ?? null
  const comments = useStopComments({ task, file, waits: state.waits, api, reload })
  const manager = usePageManager({ task, api, reload }, file, handle)
  const editing = useEditing(drawn, manager, beside)
  /** The page on the screen; null where the document stands there, also in place of one that did not open. */
  const shown: ShownPage | null =
    page === null || retry !== null
      ? null
      : { file: page.file, html: drawn?.html, held: (drawn?.newer ?? null) !== null }
  const kept = state.waits ? comments.comments.length : 0
  return {
    ...state,
    ...{ now, working: stepIsWorking(task, now), point, setPoint },
    held,
    ...{ beside, setBeside, handle, onHandle, drawn, written, retry, onSeen, code, comments },
    ...{ manager, editing, shown, outline: outlineOf(drawn, held ? NO_PROOF : state.proof) },
    told: toldOf(props, state),
    title: `${task.title}, ${props.frame.name}`,
    edits: {
      comments: kept + (drawn?.notes ?? 0),
      kept,
      sends: state.waits ? ("decision" as const) : ("now" as const),
    },
  }
}

export type StopOnScreen = ReturnType<typeof useStopPage>
