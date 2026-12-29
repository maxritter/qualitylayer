// How the page that is open fills the task's two rows. The first is the task and what is done with it: the
// page's facts, its tools, and its rare actions in the ⋯ menu. The second is where the person is: what moves
// around in the page goes there, and the page's sections to the page's own edge. The page draws them all
// where its state is; they stand in the bars (TaskTopBar.tsx).

import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import { sharedValue } from "../hooks.ts"
import type { Fact } from "./bar-facts.ts"

/** A page's fact: `rank` is its place among them, lowest first. */
export type PageFact = Omit<Fact, "panel"> & { rank: number; opens: boolean; behind?: boolean }

/** A file read in the page's place: its name, and the way back to where it was opened from. */
export type Reading = {
  name: string
  back: { label: string; onClick: () => void }
  /** One of the steps' own files, under the Markdown tab: the first row stays the task's. */
  step?: boolean | undefined
}

type MenuPart = { id: string; rank: number; rows: ReactNode }

function createBar() {
  return {
    facts: sharedValue<readonly PageFact[]>([]),
    /** The fact whose panel is open, and where that panel stands. */
    open: sharedValue<string | null>(null),
    panel: sharedValue<HTMLElement | null>(null),
    /** Beside the decision: what is done with the page. */
    tools: sharedValue<HTMLElement | null>(null),
    /** At the end of the second row: what moves around in the page. */
    place: sharedValue<HTMLElement | null>(null),
    /** The page's own edge: its sections. */
    edge: sharedValue<HTMLElement | null>(null),
    decision: sharedValue<HTMLElement | null>(null),
    /** Rows of the ⋯ menu: the page's own, and what only this moment offers for the task. */
    menu: sharedValue<readonly MenuPart[]>([]),
    moment: sharedValue<readonly MenuPart[]>([]),
    /** The file that is read in the page's place: the first row names it. */
    reading: sharedValue<Reading | null>(null),
    /** What stands in the place of a step's file that is not written yet. */
    missing: sharedValue<string | null>(null),
    /** The page is being edited: its hint stands where the facts were, and the decision waits. */
    editing: sharedValue<string | null>(null),
  }
}

export type TaskBar = ReturnType<typeof createBar>

const TaskBarContext = createContext<TaskBar | null>(null)

export function TaskBarProvider({ children }: { children: ReactNode }) {
  const [bar] = useState(createBar)
  return <TaskBarContext value={bar}>{children}</TaskBarContext>
}

/** The bars of the task on screen; a page or a header drawn alone has bars of its own. */
export function useTaskBar(): TaskBar {
  const given = useContext(TaskBarContext)
  const [own] = useState(createBar)
  return given ?? own
}

/** One fact of the page in the first row; its children are what a click opens under it. */
export function BarFact({
  id,
  rank,
  icon,
  strong,
  words,
  tone,
  title,
  behind,
  onOpen,
  children,
}: Pick<Fact, "icon" | "strong" | "words" | "tone" | "title"> & {
  id: string
  rank: number
  /** It changes no decision: it stands under the page (BehindPage.tsx), not in the row. */
  behind?: boolean
  onOpen?: (() => void) | undefined
  children?: ReactNode
}) {
  const bar = useTaskBar()
  const panel = bar.panel.use()
  const shown = bar.open.use() === id
  const latest = useRef(onOpen)
  latest.current = onOpen
  const acts = onOpen !== undefined
  const opens = children !== undefined
  useLayoutEffect(() => {
    const { facts } = bar
    const others = () => facts.get().filter(({ key }) => key !== id)
    const mine = {
      key: id,
      rank,
      icon,
      strong,
      words,
      tone,
      title,
      opens,
      ...(behind ? { behind } : {}),
    }
    const open = acts ? { open: () => latest.current?.() } : {}
    facts.set([...others(), { ...mine, ...open }].sort((a, b) => a.rank - b.rank))
    return () => facts.set(others())
  }, [bar, id, rank, icon, strong, words, tone, title, opens, acts, behind])
  return shown && panel !== null && opens ? createPortal(children, panel) : null
}

/** What can be done with the page that is open, beside the decision in the first row. */
export function BarTools({ children }: { children: ReactNode }) {
  const host = useTaskBar().tools.use()
  return host === null ? null : createPortal(children, host)
}

/** What moves around in the page that is open, at the end of the second row. */
export function BarPlace({ children }: { children: ReactNode }) {
  const host = useTaskBar().place.use()
  return host === null ? null : createPortal(children, host)
}

/** The page's sections, at its own edge; where a page has none, they stand where they are drawn. */
export function PageEdge({ children }: { children: ReactNode }) {
  const host = useTaskBar().edge.use()
  return host === null ? children : createPortal(children, host)
}

/** What the person starts from this page where nothing is approved, in the decision's place. */
export function BarDecision({ children }: { children: ReactNode }) {
  const host = useTaskBar().decision.use()
  return host === null ? null : createPortal(children, host)
}

/** Rows of the ⋯ menu, as menu items: the page's own, or with `part` what only this moment offers. */
export function BarMenu({
  id,
  rank = 0,
  part = "menu",
  children,
}: {
  id: string
  rank?: number
  part?: "menu" | "moment"
  children: ReactNode
}) {
  const slot = useTaskBar()[part]
  useEffect(() => {
    const others = slot.get().filter((each) => each.id !== id)
    slot.set([...others, { id, rank, rows: children }].sort((a, b) => a.rank - b.rank))
  }, [slot, id, rank, children])
  useEffect(() => () => slot.set(slot.get().filter((each) => each.id !== id)), [slot, id])
  return null
}

/** The rows that were given for one part of the menu; null while there are none. */
export function useMenuRows(part: "menu" | "moment"): ReactNode {
  const parts = useTaskBar()[part].use()
  return parts.length === 0
    ? null
    : parts.map(({ id, rows }) => <Fragment key={id}>{rows}</Fragment>)
}

/** Says that the page is being edited, and in `hint` how. */
export function useBarEditing(hint: string | null) {
  const { editing } = useTaskBar()
  useEffect(() => {
    editing.set(hint)
    return () => editing.set(null)
  }, [editing, hint])
}

/** Says that a file is read in the page's place, and where Back leads. */
export function useBarReading({ name, step, back: { label, onClick } }: Reading) {
  const { reading } = useTaskBar()
  const latest = useRef(onClick)
  latest.current = onClick
  useLayoutEffect(() => {
    reading.set({ name, step, back: { label, onClick: () => latest.current() } })
    return () => reading.set(null)
  }, [reading, name, step, label])
}
