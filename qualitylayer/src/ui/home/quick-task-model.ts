// The New task card's model as Home uses it: always in the App, with three starts to choose from.
import { useEffect } from "react"
import type { NativeAgent } from "../../core/agents/ids.ts"
import { type FactoryDiscoveryEntry, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import type { NewTaskCard } from "../new-task-card.ts"
import { REVIEW } from "../new-task-copy.tsx"
import { useNewTaskModel } from "../new-task-model.ts"

const BUGFIX = "ql/bugfix"
const REVIEW_FACTORY = "ql/pr-review-triage"
const CHECKING = "Checking your agents…"

/** How the card opens the next time it is drawn: with the focus, and with the start just pressed. */
type Opening = { focused: boolean; factory?: string }
export const AT_REST: Opening = { focused: false }

/** The factories read last: the starts stay in place while a card or another project reads them again. */
type Known = { factories: readonly FactoryDiscoveryEntry[]; defaultId: string }
export const NONE_KNOWN: Known = { factories: [], defaultId: STANDARD_FACTORY_ID }

export type QuickTaskOptions = {
  card: NewTaskCard
  /** The project the card starts in: the one Home is narrowed to, else the last one worked in. */
  project: string | undefined
  /** The agent known to be signed in, before the first task. */
  agent?: NativeAgent | null
  checking: boolean
  review: boolean
  /** A pull request review is a card of its own: the other card takes this one's place. */
  onKind: (review: boolean, factory: string) => void
  opening: Opening
  known: Known
  onKnown: (known: Known) => void
}

function openingFactory(review: boolean, pressed: string | undefined) {
  if (review) return { id: REVIEW_FACTORY, name: "Pull request review" }
  return pressed === undefined ? null : { id: pressed, name: pressed }
}

function startLabel(m: ReturnType<typeof useNewTaskModel>, checking: boolean, review: boolean) {
  if (m.starting) return "Starting…"
  if (checking) return CHECKING
  if (m.shared && m.existing) return "Start from this plan"
  return review ? REVIEW.start : "Start planning"
}

/** The three starts, and what a press on one does. */
function useStarts(
  m: ReturnType<typeof useNewTaskModel>,
  { review, onKind, known, onKnown }: QuickTaskOptions,
) {
  const { catalog, defaultId: readDefault } = m.factoryState
  useEffect(() => {
    if (catalog !== undefined)
      onKnown({ factories: catalog?.factories ?? [], defaultId: readDefault })
  }, [catalog, readDefault, onKnown])
  const { factories, defaultId } = known
  const value = review ? REVIEW_FACTORY : m.factoryId || defaultId
  const own = value === BUGFIX || review ? defaultId : value
  const choose = (id: string) => {
    if (id === REVIEW_FACTORY) return review ? undefined : onKind(true, "")
    const chosen = id === defaultId ? "" : id
    if (review) return onKind(false, chosen)
    m.setFactoryId(chosen)
    m.setFactoryParams({})
  }
  const starts = { factories, value, ids: [...new Set([own, BUGFIX, REVIEW_FACTORY])] }
  return { starts, choose }
}

export function useQuickTask(options: QuickTaskOptions) {
  const { card, project, agent, checking, review, opening } = options
  const m = useNewTaskModel({
    ...card,
    ...(project ? { project } : {}),
    inApp: true,
    // An agent already picked for this request stays.
    initialAgent: card.draft?.agent ? null : (agent ?? null),
    initialKind: review ? "review" : "task",
    initialFactory: openingFactory(review, opening.factory),
    // On a page nothing closes; the full card's own close would move the focus.
    onClose: () => {},
  })
  const { setAsked } = m
  // The signed-in agent is known a moment after the card opens; a pick made meanwhile stays.
  useEffect(() => {
    if (agent) setAsked((picked) => picked ?? agent)
  }, [agent, setAsked])
  return {
    m,
    targets: card.projects.flatMap((one) => one.paths.map((path) => ({ project: one, path }))),
    start: startLabel(m, checking, review),
    ...useStarts(m, options),
  }
}
