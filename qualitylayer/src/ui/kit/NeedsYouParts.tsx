import { cn } from "cn"
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect } from "react"
import { answeredWhere, type Item, type ItemAnswer } from "../../core/items.ts"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { rowState } from "./ItemRow.tsx"
import { WhoMark } from "./WhoMark.tsx"

const ROW = '[data-testid="item"]'
const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"])

function shouldFocusFirstRow(event: globalThis.KeyboardEvent): boolean {
  if (event.key !== "ArrowDown" || event.defaultPrevented) return false
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
  const at = document.activeElement
  if (at !== null && at !== document.body && at !== document.documentElement) return false
  return (
    document.querySelector(
      '[role="dialog"][data-open], [data-slot="select-positioner"][data-open]',
    ) === null
  )
}

/** Nothing has focus (a fresh page): ↓ goes to the first item, so the list is reachable without Tab. */
export function useGlobalArrowFocus(card: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const on = (event: globalThis.KeyboardEvent) => {
      if (!shouldFocusFirstRow(event)) return
      const first = card.current?.querySelector<HTMLElement>(ROW)
      if (!first) return
      event.preventDefault()
      first.focus()
    }
    window.addEventListener("keydown", on)
    return () => window.removeEventListener("keydown", on)
  }, [card])
}

function tryPickFirstAnswer(args: {
  event: KeyboardEvent<HTMLElement>
  target: HTMLElement
  open: readonly Item[]
  answers: Readonly<Record<string, ItemAnswer>>
  onAnswer: (item: Item, answer: ItemAnswer | null) => void
}) {
  const { event, target, open, answers, onAnswer } = args
  const item = open.find((it) => it.id === target.dataset.itemId)
  const first = item?.answers.options[0]
  if (item === undefined || first === undefined || answers[item.id] !== undefined) return
  if (rowState(item, answers[item.id]) !== "open") return
  event.preventDefault()
  onAnswer(item, { kind: first, at: Date.now() })
}

export function handleNeedsKeyDown(args: {
  event: KeyboardEvent<HTMLElement>
  card: HTMLDivElement | null
  open: readonly Item[]
  answers: Readonly<Record<string, ItemAnswer>>
  onAnswer: (item: Item, answer: ItemAnswer | null) => void
}) {
  const { event, card, open, answers, onAnswer } = args
  const target = event.target as HTMLElement
  if (EDITABLE_TAGS.has(target.tagName) || event.defaultPrevented) return
  const rows = [...(card?.querySelectorAll<HTMLElement>(ROW) ?? [])]
  const at = rows.findIndex((el) => el === target || el.contains(target))
  if (at === -1) return
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    const delta = event.key === "ArrowDown" ? 1 : -1
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + delta))]
    event.preventDefault()
    next?.focus()
    return
  }
  // Enter on the item itself (not on one of its buttons) picks its first answer.
  if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && rows[at] === target) {
    tryPickFirstAnswer({ event, target, open, answers, onAnswer })
  }
}

export function needsSummaryLine(args: {
  keepSettled: boolean
  waiting: number
  total: number
  asking: number
  side?: string | undefined
}): string {
  const { keepSettled, waiting, total, asking, side } = args
  const count =
    keepSettled && waiting === 0 && total > 0
      ? `${total} of ${total} settled`
      : keepSettled
        ? `${waiting} of ${total} open`
        : `${waiting} open`
  const changes =
    asking > 0 ? ` · ${asking} ${asking === 1 ? "answer asks" : "answers ask"} for a change` : ""
  const extra = side !== undefined ? ` · ${side}` : ""
  return `${count}${changes}${extra}`
}

export function AnsweredInChatSection({ answered }: { answered: readonly Item[] }) {
  if (answered.length === 0) return null
  return (
    <section className="q-sec" data-testid="answered-in-chat">
      <div className="q-h">
        Answered<span className="count">{answered.length}</span>
      </div>
      <div className="q-list">
        {answered.map((item) => (
          <div className="q-row" key={item.id} data-item-id={item.id}>
            <WhoMark who="done" />
            <span className="t">
              <InlineMarkdown text={item.what} />
            </span>
            <span className="r">
              {item.answer?.note ?? ""}{" "}
              <span className="q-dim">
                {item.answer !== undefined ? answeredWhere(item.answer) : ""}
              </span>
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}

export function SettledItemsSection({
  settled,
  settledLine,
  showSettled,
  onToggle,
  renderRow,
  onKeyDown,
}: {
  settled: readonly Item[]
  settledLine?: string | undefined
  showSettled: boolean
  onToggle: () => void
  renderRow: (item: Item, index: number) => ReactNode
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}) {
  if (settled.length === 0) return null
  return (
    <div className="grid gap-2.5">
      <button
        type="button"
        className={cn("q-settled q-row-btn")}
        aria-expanded={showSettled}
        onClick={onToggle}
      >
        <WhoMark who="done" />
        <span>
          {settledLine ?? `${settled.length} ${settled.length === 1 ? "item" : "items"} settled`}
        </span>
        <span className="q-link">{showSettled ? "Hide" : "Show"}</span>
      </button>
      {showSettled ? (
        <section className="q-settled-list" aria-label="Settled">
          <ul className="q-items" onKeyDown={onKeyDown}>
            {settled.map((item) => renderRow(item, -1))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
