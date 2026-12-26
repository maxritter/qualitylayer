// One strip on the artboard's top edge for a page's states (App Model artifact-feedback, "States"):
// `Default · Empty · Error  +` on the left; a design artifact adds its Detail level on the right. It
// shows only when the page declares states (`data-ql-state`, a design's variants). A standard tablist:
// arrows move, Home and End jump. + asks the agent for another state; the person never edits here.

import { PlusIcon } from "lucide-react"
import { type KeyboardEvent, type RefObject, useLayoutEffect, useRef, useState } from "react"
import { stateLabel } from "../../core/artifact/states.ts"
import type { ArtifactFidelity } from "../../core/design/schema.ts"
import "./states.css"

const LEVELS: { value: ArtifactFidelity; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
]

function DetailLevel({
  value,
  onChange,
}: {
  value: ArtifactFidelity
  onChange: (next: ArtifactFidelity) => void
}) {
  return (
    <fieldset className="as-detail" aria-label="Detail" data-testid="design-fidelity-tabs">
      <span className="as-detail-label" aria-hidden="true">
        Detail
      </span>
      {LEVELS.map((level, index) => (
        <button
          key={level.value}
          type="button"
          aria-label={level.label}
          title={`${level.label} detail`}
          aria-pressed={value === level.value}
          onClick={() => onChange(level.value)}
        >
          {LEVELS.map((bar, at) => (
            <i key={bar.value} className={at <= index ? "on" : undefined} aria-hidden="true" />
          ))}
        </button>
      ))}
    </fieldset>
  )
}

type HiddenTabs = { left: boolean; right: boolean }

/** Which edges hide more tabs: measured as the strip narrows (the rail opens) and as it scrolls. */
function useHiddenTabs(list: RefObject<HTMLDivElement | null>, states: readonly string[]) {
  const [more, setMore] = useState<HiddenTabs>({ left: false, right: false })
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the states change
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const measure = () => {
      const left = el.scrollLeft > 1
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      setMore((was) => (was.left === left && was.right === right ? was : { left, right }))
    }
    measure()
    el.addEventListener("scroll", measure, { passive: true })
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    watch?.observe(el)
    return () => {
      el.removeEventListener("scroll", measure)
      watch?.disconnect()
    }
  }, [states])
  return more
}

/** Where a key leads from the tab at `index`, around both ends; undefined for any other key. */
function tabAfter(key: string, index: number, count: number): number | undefined {
  const moves: Record<string, number> = {
    ArrowRight: (index + 1) % count,
    ArrowLeft: (index - 1 + count) % count,
    Home: 0,
    End: count - 1,
  }
  return moves[key]
}

function StateTabs({
  list,
  more,
  label,
  states,
  shown,
  onChange,
}: {
  list: RefObject<HTMLDivElement | null>
  more: HiddenTabs
  label: string
  states: readonly string[]
  shown: string | undefined
  onChange: (state: string) => void
}) {
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const to = tabAfter(event.key, index, states.length)
    if (to === undefined) return
    event.preventDefault()
    const name = states[to]
    if (name === undefined) return
    onChange(name)
    list.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[to]?.focus()
  }
  return (
    <div
      ref={list}
      className="as-tabs"
      data-more-left={more.left || undefined}
      data-more-right={more.right || undefined}
      role="tablist"
      aria-label={label}
    >
      {states.map((name, index) => (
        <button
          key={name}
          type="button"
          role="tab"
          aria-selected={name === shown}
          title={stateLabel(name) === name ? undefined : name}
          tabIndex={name === shown ? 0 : -1}
          onClick={() => onChange(name)}
          onKeyDown={(event) => move(event, index)}
        >
          {stateLabel(name)}
        </button>
      ))}
    </div>
  )
}

/** Alone (a screen with one state) it says what it does; beside the tabs a + is enough. */
function AddState({ alone, onAdd }: { alone: boolean; onAdd: () => void }) {
  return (
    <button
      type="button"
      className={alone ? "as-add labeled" : "as-add"}
      aria-label="Add a state"
      title="Add a state"
      onClick={onAdd}
    >
      <PlusIcon size={13} aria-hidden="true" />
      {alone ? <span>Add a state</span> : null}
    </button>
  )
}

export function ArtifactStates({
  label,
  states,
  value,
  onChange,
  onAdd,
  detail,
}: {
  /** "States of Payment", "Variants of 1.1 Search results". */
  label: string
  states: readonly string[]
  value: string | undefined
  onChange: (state: string) => void
  /** + : the agent is asked for another state. */
  onAdd?: () => void
  detail?: { value: ArtifactFidelity; onChange: (next: ArtifactFidelity) => void }
}) {
  const list = useRef<HTMLDivElement>(null)
  const more = useHiddenTabs(list, states)
  const several = states.length > 1
  if (!several && !detail) return null
  const shown = value !== undefined && states.includes(value) ? value : states[0]
  return (
    <div className="as-strip" data-testid="artifact-states">
      {several ? (
        <StateTabs
          list={list}
          more={more}
          label={label}
          states={states}
          shown={shown}
          onChange={onChange}
        />
      ) : null}
      {onAdd ? <AddState alone={!several} onAdd={onAdd} /> : null}
      <span className="as-space" />
      {detail ? <DetailLevel value={detail.value} onChange={detail.onChange} /> : null}
    </div>
  )
}
