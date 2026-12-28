import { ArrowLeft, Columns3, Paperclip, Plus } from "lucide-react"
import { type RefObject, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { BoardAction, BoardCard, BoardContext, BoardState } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"
import { useBoard } from "./api.ts"
import { BoardButton } from "./BoardParts.tsx"
import { CardDialog } from "./CardDialog.tsx"

type Target = { task: string; source?: "plan" } | { file: string; section?: string }

export function linksTo(card: BoardCard, target: Target) {
  if ("task" in target)
    return target.source === "plan"
      ? card.context.some((evidence) => evidence.kind === "plan" && evidence.ref === target.task)
      : card.task === target.task
  return card.context.some(
    (evidence) =>
      evidence.kind === "artifact" &&
      evidence.ref === target.file &&
      (target.section === undefined || evidence.section === target.section),
  )
}

/** The artifact as an idea's context; a task is linked by its ID instead. */
function attachmentOf(target: Target, title: string): BoardContext | undefined {
  if (!("file" in target)) return undefined
  return {
    kind: "artifact",
    text: title,
    ref: target.file,
    ...(target.section ? { section: target.section } : {}),
  }
}

/** The card a write linked: a new one first, else the first that links the target. */
function linkedCard(cards: BoardCard[], before: BoardCard[], target: Target) {
  const known = new Set(before.map((card) => card.id))
  const linked = cards.filter((card) => linksTo(card, target))
  return linked.find((card) => !known.has(card.id)) ?? linked[0]
}

/** The card's ID when one is linked, else how many. */
function linkedLabel(linked: BoardCard[]) {
  return linked.length === 1 ? linked[0]?.id : linked.length || "Board"
}

export function BoardLinks({
  project,
  title,
  go,
  target,
  menu,
}: {
  project: string
  title: string
  go: (route: Route) => void
  target: Target
  /** Opened from a menu, and shown under its button; without it these links have a button of their own. */
  menu?: { button: RefObject<HTMLElement | null>; open: boolean; onOpen: (open: boolean) => void }
}) {
  const [own, setOwn] = useState(false)
  const open = menu?.open ?? own
  const setOpen = menu?.onOpen ?? setOwn
  const [adding, setAdding] = useState(false)
  const [creating, setCreating] = useState(false)
  const { board, busy, error, act, refresh } = useBoard(project, !open && !creating)
  const [failure, setFailure] = useState("")
  const linked = board?.cards.filter((card) => linksTo(card, target)) ?? []
  const attachment = attachmentOf(target, title)

  function goBoard(card?: string) {
    setOpen(false)
    setCreating(false)
    go({ view: "board", project, ...(card ? { card } : {}) })
  }

  async function mutate(action: BoardAction) {
    setFailure("")
    try {
      const updated = await act(action)
      const before = action.op === "create" ? (board?.cards ?? []) : []
      goBoard(action.id ?? linkedCard(updated.cards, before, target)?.id)
      return true
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : String(reason))
      return false
    }
  }

  function reset() {
    setAdding(false)
    setFailure("")
  }

  if (!project) return null

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) refresh()
          else reset()
        }}
      >
        {menu ? null : (
          <PopoverTrigger
            render={
              <button
                className="q-btn sm quiet bb-links-trigger"
                type="button"
                aria-label="Linked ideas"
                title="Linked ideas"
              />
            }
          >
            <Columns3 size={15} aria-hidden="true" />
            <span>{linkedLabel(linked)}</span>
          </PopoverTrigger>
        )}
        <PopoverContent align="end" anchor={menu?.button} className="bb-link-popover">
          <Problem text={error} />
          <Problem text={failure} />
          {!board && !error && (
            <p className="bb-empty" role="status">
              Loading ideas…
            </p>
          )}
          {linked.map((card) => (
            <button
              key={card.id}
              className="bb-line"
              type="button"
              onClick={() => goBoard(card.id)}
            >
              <Columns3 size={15} />
              <span>
                {card.id} · {card.title}
              </span>
            </button>
          ))}
          {board && (
            <LinkChoices
              board={board}
              busy={busy}
              linked={linked}
              target={target}
              attachment={attachment}
              adding={adding}
              add={() => setAdding(true)}
              create={() => {
                setOpen(false)
                setCreating(true)
              }}
              mutate={(action) => void mutate(action)}
            />
          )}
          <button className="bb-line" type="button" onClick={() => goBoard()}>
            <ArrowLeft size={15} />
            <span>Open board</span>
          </button>
        </PopoverContent>
      </Popover>
      {creating && board && attachment && (
        <CardDialog
          project={project}
          board={board}
          reports={[]}
          go={go}
          busy={busy}
          mutate={mutate}
          close={() => {
            setCreating(false)
            reset()
          }}
          error={failure || error}
          initialContext={[attachment]}
        />
      )}
    </>
  )
}

function Problem({ text }: { text: string }) {
  if (!text) return null
  return (
    <p role="alert" className="bb-error">
      {text}
    </p>
  )
}

/** An artifact goes to a new or an open idea; a task no card has yet links itself. */
function LinkChoices({
  board,
  busy,
  linked,
  target,
  attachment,
  adding,
  add,
  create,
  mutate,
}: {
  board: BoardState
  busy: boolean
  linked: BoardCard[]
  target: Target
  attachment?: BoardContext
  adding: boolean
  add: () => void
  create: () => void
  mutate: (action: BoardAction) => void
}) {
  const { revision } = board
  if (!attachment) {
    if (!("task" in target) || target.source || linked.length) return null
    return (
      <BoardButton
        icon={Plus}
        disabled={busy}
        onClick={() => mutate({ op: "link-task", ref: target.task, revision })}
      >
        Link task
      </BoardButton>
    )
  }
  if (!adding)
    return (
      <BoardButton key="add" icon={Paperclip} onClick={add}>
        Add to idea
      </BoardButton>
    )
  const open = board.cards.filter((card) => card.state === "idea" || card.state === "scheduled")
  return (
    <>
      <BoardButton key="new" icon={Plus} disabled={busy} onClick={create}>
        New idea
      </BoardButton>
      {open
        .filter((card) => !linked.includes(card))
        .map((card) => (
          <button
            key={card.id}
            className="bb-line"
            type="button"
            disabled={busy}
            onClick={() => mutate({ op: "link", id: card.id, context: [attachment], revision })}
          >
            <Paperclip size={15} />
            <span>
              {card.id} · {card.title}
            </span>
          </button>
        ))}
    </>
  )
}
