import { type RefObject, useEffect, useRef, useState } from "react"
import type { BoardAction, BoardCard, BoardContext, BoardReport } from "../../core/board/types.ts"
import type { FactoryBrowserApi } from "../../factory-contracts.ts"
import { factoryApi as defaultFactoryApi } from "../api-factories.ts"
import type { Route } from "../hooks-route.ts"
import { useTaskFactory } from "../new-task-factory.ts"
import { type BoardTargets, useBoardTargets } from "./api.ts"
import { usePendingContext } from "./CardDialogContext.tsx"
import { type CardDraft, type DialogBoard, draftFields, isEditable } from "./card-draft.ts"
import { startTiming } from "./presentation.ts"
import { useCardDraft } from "./use-card-draft.ts"

export type CardDialogProps = {
  card?: BoardCard
  board: DialogBoard
  project: string
  projectName?: string
  reports: BoardReport[]
  go: (route: Route) => void
  close: () => void
  mutate: (action: BoardAction) => Promise<boolean>
  busy: boolean
  error: string
  initialContext?: BoardContext[]
  canReorder?: boolean
  targets?: BoardTargets
  onSaveCheckout?: (machineId: string, checkout: string) => Promise<void>
  factoryApi?: FactoryBrowserApi
}

const EDITS = new Set(["create", "edit", "start"])

/** The machines the card may run on, the one chosen or running it, and the agents there. */
function useCardMachines(
  { card, board, project, targets }: CardDialogProps,
  { machine, branch }: CardDraft,
) {
  const { targets: branchTargets } = useBoardTargets(
    isEditable(card) && machine && branch ? project : "",
    branch || undefined,
  )
  const resolved = branch && branchTargets ? branchTargets : targets
  const machines = resolved?.machines ?? []
  const byId = (id?: string) => (id ? machines.find((m) => m.id === id) : undefined)
  const selected = byId(machine)
  const away = selected?.connected ? selected.agents : undefined
  return {
    machines,
    loaded: !!resolved,
    showRow: machines.length > 0 || Boolean(card?.machine || card?.remote?.machine),
    selected,
    running: byId(card?.remote?.machine),
    agents: selected ? away : (resolved?.local.agents ?? board.agents),
  }
}

/** Opens the dialog on its title, and keeps the title field as tall as its text. */
function useDialogOpen(
  dialog: RefObject<HTMLDialogElement | null>,
  titleField: RefObject<HTMLTextAreaElement | null>,
  editable: boolean,
  title: string,
) {
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    if (editable) titleField.current?.focus()
    return () => element?.close()
  }, [dialog, titleField, editable])

  useEffect(() => {
    const el = titleField.current
    if (!el) return
    el.style.height = "auto"
    if (el.scrollHeight > 0 && title.length >= 0) el.style.height = `${el.scrollHeight}px`
  }, [titleField, title])
}

/** The card's neighbours as its lane shows them: ideas move within their own priority. */
function cardOrder({ card, board }: CardDialogProps, reorder: (index: number) => void) {
  const peers = card ? board.cards.filter((entry) => entry.state === card.state) : []
  const siblings =
    card?.state === "idea" ? peers.filter((entry) => entry.priority === card.priority) : peers
  const at = siblings.findIndex((entry) => entry.id === card?.id)
  return {
    at,
    last: siblings.length - 1,
    moveBy: (delta: -1 | 1) => {
      const neighbor = siblings[at + delta]
      if (!neighbor) return
      const index = peers.findIndex((entry) => entry.id === neighbor.id)
      if (index >= 0) reorder(index)
    },
  }
}

/** The operation on this card: a task's names its task, and a deletion repeats the card to confirm. */
function cardMove(op: string, card?: BoardCard) {
  return {
    op,
    id: card?.id,
    ...(op.endsWith("-task") ? { ref: card?.task } : {}),
    ...(op.startsWith("delete-") ? { confirm: card?.id } : {}),
  }
}

/** Why planning would not start at once with this draft, in words; empty when it would. */
function planTiming(
  board: DialogBoard,
  card: BoardCard | undefined,
  { agent, dependsOn, machine }: CardDraft,
  { selected, agents }: ReturnType<typeof useCardMachines>,
) {
  return startTiming(board, agent, dependsOn || undefined, card?.id, {
    machine: machine || undefined,
    machineName: selected?.name ?? (machine || undefined),
    targetAgents: agents,
    connected: selected ? selected.connected : true,
  })
}

/** Closing with unsaved edits asks first; `after` replaces closing, such as opening another page. */
function useLeave(dismiss: () => void, busy: boolean, hasEdits: boolean) {
  const [discard, setDiscard] = useState<(() => void) | null>(null)
  return {
    leave: (after: () => void = dismiss) => {
      if (busy) return
      if (hasEdits) setDiscard(() => after)
      else after()
    },
    discard,
    keepEditing: () => setDiscard(null),
  }
}

export function useCardEditor(props: CardDialogProps, dialog: RefObject<HTMLDialogElement | null>) {
  const { card, board, project, reports, close, mutate, busy } = props
  const titleField = useRef<HTMLTextAreaElement>(null)
  const editable = isEditable(card)
  const state = useCardDraft(card, board, props.initialContext)
  const { draft } = state
  const { factoryApi = defaultFactoryApi } = props
  const factory = useTaskFactory(factoryApi, editable ? project : null, draft.factoryId)
  const where = useCardMachines(props, draft)
  const pending = usePendingContext(board.sources)
  const hasEdits = editable && (state.edited || !!pending.value)
  useDialogOpen(dialog, titleField, editable, draft.title)

  function dismiss() {
    leaving.keepEditing()
    dialog.current?.close()
    close()
  }
  const leaving = useLeave(dismiss, busy, hasEdits)

  async function submit(op: string, index?: number) {
    if (busy) return
    const edits = EDITS.has(op)
    if (edits && !draft.title.trim()) {
      titleField.current?.focus()
      return
    }
    const context = pending.value ? [...draft.context, pending.value] : draft.context
    const fields = edits ? draftFields({ ...draft, context }, card, reports, where.showRow) : {}
    const move = { ...cardMove(op, card), revision: state.revision, index }
    if ((await mutate({ ...move, ...fields })) && op !== "reorder") dismiss()
  }

  return {
    ...state,
    ...leaving,
    editable,
    titleField,
    factory,
    where,
    pending,
    hasEdits,
    canSave: !card || hasEdits || reports.length > 0,
    submit,
    save: () => void submit(card ? "edit" : "create"),
    order: cardOrder(props, (index) => void submit("reorder", index)),
    timing: planTiming(board, card, draft, where),
  }
}

export type CardEditorState = ReturnType<typeof useCardEditor>
