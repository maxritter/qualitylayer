import type { BoardCard, BoardContext, BoardState } from "../../core/board/types.ts"
import type { BoardTargetMachine } from "./api.ts"
import { agentName } from "./presentation.ts"

export type DialogBoard = BoardState & { sources?: BoardContext[] }

/**
 * The labels the Board's cards carry, for the filter and as suggestions while one is typed; `chosen`
 * stays listed after its last card left. As in the core, two labels are the same whatever their case.
 */
export function labelsInUse(cards: BoardCard[], chosen?: string) {
  const used = cards.flatMap(({ label, state }) => (label && state !== "archived" ? label : []))
  const named = new Map<string, string>()
  for (const label of chosen ? [chosen, ...used] : used)
    if (!named.has(label.toLowerCase())) named.set(label.toLowerCase(), label)
  return [...named.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

export type CardDraft = {
  title: string
  label: string
  priority: BoardCard["priority"]
  machine: string
  branch: string
  allowOriginBehind: boolean
  agent: string
  dependsOn: string
  factoryId: string
  context: BoardContext[]
}

export function newDraft(board: BoardState, context: BoardContext[]): CardDraft {
  return {
    title: "",
    label: "",
    priority: "normal",
    machine: "",
    branch: "",
    allowOriginBehind: false,
    agent: board.agents?.[0] ?? "codex",
    dependsOn: "",
    factoryId: "",
    context,
  }
}

export function draftOf(card: BoardCard): CardDraft {
  return {
    title: card.title,
    label: card.label ?? "",
    priority: card.priority,
    machine: card.machine ?? "",
    branch: card.branch ?? "",
    allowOriginBehind: card.allowOriginBehind === true,
    agent: card.agent,
    dependsOn: card.dependsOn ?? "",
    factoryId: card.factory?.id ?? "",
    context: card.context,
  }
}

const NEW_FIELDS = ["priority", "machine", "branch", "dependsOn", "factoryId"] as const
const CARD_FIELDS = [...NEW_FIELDS, "agent", "allowOriginBehind"] as const

/** Whether the draft differs from what is saved. A new idea's agent alone is not an edit. */
export function isEdited(draft: CardDraft, saved: CardDraft, isNew: boolean) {
  return (
    draft.title.trim() !== saved.title ||
    draft.label.trim() !== saved.label ||
    (isNew ? NEW_FIELDS : CARD_FIELDS).some((field) => draft[field] !== saved[field]) ||
    JSON.stringify(draft.context) !== JSON.stringify(saved.context)
  )
}

/** Everything about a card that a background change may alter while its dialog is open. */
export function cardFingerprint(card?: BoardCard) {
  if (!card) return ""
  return JSON.stringify({
    ...draftOf(card),
    state: card.state,
    task: card.task ?? "",
    stage: card.stage ?? "",
    status: card.status ?? "",
    error: card.error ?? "",
  })
}

export function isEditable(card?: BoardCard) {
  if (!card || card.state === "idea" || card.state === "scheduled") return true
  return card.state === "failed" && !card.task
}

function wouldCycle(cards: BoardCard[], cardId: string | undefined, candidateId: string) {
  if (!cardId) return false
  const seen = new Set([cardId])
  let next: string | undefined = candidateId
  while (next) {
    if (seen.has(next)) return true
    seen.add(next)
    next = cards.find((entry) => entry.id === next)?.dependsOn
  }
  return false
}

/** The cards this one may wait for; the one it already waits for always stays listed. */
export function dependencyChoices(cards: BoardCard[], cardId: string | undefined, chosen: string) {
  return cards.filter((entry) => {
    if (entry.id === cardId) return false
    if (entry.id === chosen) return true
    if (entry.state === "archived" || entry.state === "shipped") return false
    return !wouldCycle(cards, cardId, entry.id)
  })
}

/** The hint under an editable card: what Save does, and who plans once it starts. */
export function editHint(state: {
  isNew: boolean
  scheduled: boolean
  failed: boolean
  hasEdits: boolean
  agent: string
  /** Its sign-in is missing here, so planning would start and stop. */
  signedOut: boolean
  timing: string
}): string {
  if (state.isNew) return "Saving an idea does not start an agent."
  if (state.scheduled) return "Planning starts automatically when ready. Return to Ideas to cancel."
  const agent = agentName(state.agent)
  if (state.signedOut)
    return `${state.hasEdits ? "Save keeps your edits. " : ""}${agent} is not signed in, so it cannot plan yet.`
  const [edited, ready] = state.failed
    ? [
        "Save keeps your edits. Use Retry start to try again.",
        `Retry start gives it to ${agent} again.`,
      ]
    : [
        "Save keeps this card in Ideas. Use Start planning when you are ready for an agent.",
        state.timing || `${agent} is ready to plan.`,
      ]
  return state.hasEdits ? edited : ready
}

type Target = BoardTargetMachine

export const baseBranch = (target: Target, branch: string) =>
  branch || target.selected?.defaultBranch || "main"

/** Commits on this Mac's checkout of the base branch that the target machine would not have. */
export function unpushedCommits(target: Target, branch: string) {
  const sync = target.localSync
  if (sync?.onTargetBranch !== true || sync.targetBranch !== baseBranch(target, branch)) return 0
  return Math.max(0, sync.aheadOfOrigin)
}

/** A connected machine that cannot take this card yet; an offline one only makes it wait. */
export function remoteStartBlocked(draft: CardDraft, target?: Target) {
  if (!draft.machine || target?.connected !== true) return false
  if (target.unsupportedVersion === true || target.selected === null) return true
  return !draft.allowOriginBehind && unpushedCommits(target, draft.branch) > 0
}

/** The agent for another machine: the chosen one when it is there, else that machine's own default. */
export function agentOn(target: Target | undefined, local: string[], current: string) {
  const available = target ? target.agents : local
  if (!available.length || available.includes(current)) return current
  const preferred = target?.defaultAgent
  return (preferred && available.includes(preferred) ? preferred : available[0]) || current
}

/** The fields Save and Start send; the machine's own only where the row for it is shown. */
export function draftFields(draft: CardDraft, card: BoardCard | undefined, showMachine: boolean) {
  const { machine, factoryId } = draft
  const factory = card?.factory?.id === factoryId ? card.factory : {}
  return {
    title: draft.title.trim(),
    label: draft.label.trim() || null,
    priority: draft.priority,
    agent: draft.agent,
    ...(showMachine
      ? {
          machine: machine || null,
          branch: machine ? draft.branch || null : null,
          allowOriginBehind: machine ? draft.allowOriginBehind : false,
        }
      : {}),
    dependsOn: draft.dependsOn || null,
    factory: factoryId ? { ...factory, id: factoryId } : null,
    context: draft.context,
  }
}
