import { type RefObject, useEffect } from "react"
import { flowStepOf } from "../../core/flow.ts"
import type { Item, ItemAnswer } from "../../core/items.ts"
import { interactionApi, api as liveApi } from "../api.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { mutateTurn } from "./actions.ts"
import { answerBody } from "./answer-body.ts"
import { focusChoice } from "./ChoiceList.tsx"
import { replaceItemAnswer } from "./turn-action-helpers.ts"

const GATE_SHORTCUT_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Enter",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
])

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
}

function isBlockedGateEvent(event: KeyboardEvent, reading: boolean): boolean {
  if (reading || event.defaultPrevented || event.repeat || event.isComposing) return true
  return event.metaKey || event.ctrlKey || event.altKey
}

function shouldForwardGateKey(
  event: KeyboardEvent,
  reading: boolean,
  root: HTMLDivElement | null,
): boolean {
  if (isBlockedGateEvent(event, reading)) return false
  if (event.target instanceof Node && root?.contains(event.target)) return false
  if (isEditableTarget(event.target)) return false
  if (document.querySelector('[role="dialog"][data-open], [role="menu"]')) return false
  return GATE_SHORTCUT_KEYS.has(event.key)
}

export function useGateWindowKeys(root: RefObject<HTMLDivElement | null>, reading: boolean) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!shouldForwardGateKey(event, reading, root.current)) return
      const card = root.current?.querySelector<HTMLElement>('[data-testid="decision-card"]')
      if (!card) return
      if (event.key === "ArrowDown" && document.activeElement === document.body) {
        event.preventDefault()
        if (!focusChoice(card)) card.focus()
        return
      }
      event.preventDefault()
      card.dispatchEvent(
        new KeyboardEvent("keydown", { key: event.key, bubbles: true, cancelable: true }),
      )
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [root, reading])
}

export function isTrackItem(item: Item, phase: string): boolean {
  if (item.children || item.uncounted || item.step !== phase) return false
  return item.kind !== "question" && item.kind !== "done"
}

export function shouldFallbackToAgentTurn(
  props: TaskSurfaceProps,
  phase: string,
  items: Item[],
): boolean {
  const wrongPhase =
    phase !== flowStepOf(props.task.stage) &&
    !items.some((item) => item.kind === "note" && item.state === "open")
  if (wrongPhase || props.task.archived) return true
  if (phase === "plan" && props.task.gate?.decision === "approved") return true
  return !items.some((item) => item.state === "open")
}

export async function persistGateAnswer(
  props: TaskSurfaceProps,
  item: Item,
  value: ItemAnswer | null,
  files: File[],
): Promise<void> {
  if (props.api !== liveApi) {
    props.live.answer(item.id, value)
    return
  }
  await mutateTurn(
    props.task.id,
    "item",
    { item: item.id, answer: value, seen: item.digest },
    (was) => (files.length ? was : { ...was, items: replaceItemAnswer(was.items, item.id, value) }),
    () =>
      interactionApi.taskRoute(props.task.id, "turn", "item", {
        method: "POST",
        body: answerBody({ item: item.id, answer: value, seen: item.digest }, files),
      }),
  )
}

function GatePips({ rows }: { rows: Item[] }) {
  const settled = rows.filter((item) => item.state !== "open").length
  return (
    <span className="ir-gate-pips" role="img" aria-label={`${settled} of ${rows.length} settled`}>
      {rows.map((item) => (
        <i key={item.id} data-done={item.state !== "open"} />
      ))}
    </span>
  )
}

export function GateTrackNav({ phase, rows }: { phase: string; rows: Item[] }) {
  if (rows.length <= 1) return null
  return (
    <nav
      aria-label={phase === "plan" ? "Plan approval track" : "Decisions track"}
      className="ir-gate-track"
    >
      <span aria-current="step">
        Decisions <GatePips rows={rows} />
      </span>
    </nav>
  )
}
