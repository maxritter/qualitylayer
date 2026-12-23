// The scrolling log of the Conversation. Turns are drawn only near the window, so a session of
// thousands of turns costs what a screen of them costs. Opening shows the latest exchange from its
// message; new output follows the end only while the reader is there.
import { useVirtualizer } from "@tanstack/react-virtual"
import { ArrowDownIcon } from "lucide-react"
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { askedWords } from "./asked-words.ts"
import { Divider, latestTurn, TurnView } from "./Blocks.tsx"
import { type ChangedFiles, isFinished } from "./fold.ts"
import { JumpMarks, MARK_PITCH, type Mark } from "./JumpMarks.tsx"
import type { LogContext } from "./Log.tsx"
import { type Block, clock } from "./model.ts"
import { useThinkingVisibility } from "./thinking.ts"
import "./turns.css"

/** Within this many pixels of the end the reader counts as at the bottom. */
const NEAR_BOTTOM = 32
/** What a turn takes before it is measured. */
const TURN_HEIGHT = 150
const DIVIDER_HEIGHT = 36
/** Turns drawn beyond the window on each side. */
const OVERSCAN = 4
/** The height of a window the browser has not measured yet. */
const FIRST_HEIGHT = 800
const MARK_WORDS = 80
/** How long after older turns arrive the window is held to its turn: they are measured as they are drawn. */
const HOLD_MS = 400
/** How far below the top of the window a turn is placed, so its first line has room. */
const PLACE_GAP = 8

const estimate = (block: Block | undefined) =>
  block?.kind === "divider" ? DIVIDER_HEIGHT : TURN_HEIGHT

/** A mark for each turn that starts with the person's message. */
function marksOf(blocks: readonly Block[]): Mark[] {
  return blocks.flatMap((block, index) => {
    if (block.kind !== "turn" || !block.user) return []
    const at = clock(block.user.at)
    const words = askedWords(block.user.text).words.replace(/\s+/g, " ").trim().slice(0, MARK_WORDS)
    return [{ index, id: block.id, label: `${at ? `${at} · ` : ""}${words}` }]
  })
}

type Props = {
  /** The scrolling element, for what reads or moves the position from outside. */
  scroll: RefObject<HTMLDivElement | null>
  /** Whether new output moves the view to the end; the owner sets it false to hold a place. */
  follow: RefObject<boolean>
  label: string
  blocks: readonly Block[]
  ctx: LogContext
  /** The agent still works or waits: its latest turn stays open. */
  live: boolean
  /** A request waits for the person: the newest turn stays open. */
  asking: boolean
  changes: ReadonlyMap<string, ChangedFiles>
  /** Notes above the first turn. */
  head: ReactNode
  /** What follows the last turn: requests and answers. */
  foot: ReactNode
  /** Shown instead of the turns when there are none. */
  empty: ReactNode
}

/**
 * Moves the window, and tells the virtualizer at once: it learns the position from scroll events, which
 * arrive a frame late, and until then it would take the turns measured above the window for turns below it.
 */
function moveTo(node: HTMLDivElement, top: number): void {
  const before = node.scrollTop
  node.scrollTop = Math.max(0, top)
  if (node.scrollTop !== before) node.dispatchEvent(new Event("scroll"))
}

/** The turns whose folded work the reader has opened. */
function useFolds() {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string) =>
    setOpened((held) => {
      const next = new Set(held)
      if (!next.delete(id)) next.add(id)
      return next
    })
  return { opened, toggle }
}

/**
 * Placed once, by `place`, when there is something to show; then moved to the end after each draw while
 * the reader is there. `away` says the reader is not.
 */
function useEnd(
  scroll: RefObject<HTMLDivElement | null>,
  follow: RefObject<boolean>,
  ready: boolean,
  place: (node: HTMLDivElement) => void,
) {
  const placed = useRef(false)
  const [away, setAway] = useState(false)
  const settle = () => {
    const node = scroll.current
    if (!node) return
    const near = node.scrollHeight - node.scrollTop - node.clientHeight <= NEAR_BOTTOM
    follow.current = near
    setAway(!near)
  }
  useLayoutEffect(() => {
    const node = scroll.current
    if (!node || !ready) return
    if (!placed.current) {
      placed.current = true
      place(node)
    } else if (follow.current) node.scrollTop = node.scrollHeight
    settle()
  })
  const toEnd = () => {
    const node = scroll.current
    if (!node) return
    node.scrollTop = node.scrollHeight
    follow.current = true
    setAway(false)
  }
  return { away, settle, toEnd }
}

type VirtualTurns = ReturnType<typeof useVirtualizer<HTMLDivElement, Element>>

/**
 * Older turns arrive above the first one drawn. The turn at the top of the window and how far below the
 * top it sat is remembered as the reader scrolls; when turns are added before it, the window is put back
 * on it, and kept there while the new turns are measured and change the height above it.
 */
function useAnchor(
  scroll: RefObject<HTMLDivElement | null>,
  virtualizer: VirtualTurns,
  blocks: readonly Block[],
) {
  const anchor = useRef<{ id: string; offset: number }>(undefined)
  const hold = useRef<{ id: string; offset: number; until: number }>(undefined)
  const first = useRef<string>(undefined)
  const note = () => {
    const node = scroll.current
    const top = virtualizer.getVirtualItems().find((item) => item.end > (node?.scrollTop ?? 0))
    const block = top ? blocks[top.index] : undefined
    if (node && top && block) anchor.current = { id: block.id, offset: top.start - node.scrollTop }
  }
  useLayoutEffect(() => {
    const node = scroll.current
    const prepended = first.current !== undefined && first.current !== blocks[0]?.id
    first.current = blocks[0]?.id
    if (prepended && anchor.current)
      hold.current = { ...anchor.current, until: Date.now() + HOLD_MS }
    const kept = hold.current
    if (!kept || Date.now() >= kept.until) {
      hold.current = undefined
      note()
      return
    }
    const index = blocks.findIndex((block) => block.id === kept.id)
    if (!node || index < 1) return
    const [start] = virtualizer.getOffsetForIndex(index, "start") ?? [0]
    // The offset asked for already leaves the placement gap above the turn.
    const target = Math.max(0, start + PLACE_GAP - kept.offset)
    if (Math.abs(node.scrollTop - target) > 1) moveTo(node, target)
  })
  return {
    note,
    release: () => {
      hold.current = undefined
    },
  }
}

/** The mark of the turn at the top of the window; the last one while the reader is at the end. */
function turnInView(marks: readonly Mark[], virtualizer: VirtualTurns, away: boolean): number {
  if (!away) return marks.length - 1
  const top =
    virtualizer
      .getVirtualItems()
      .find((item) => item.end > (virtualizer.scrollOffset ?? 0) + PLACE_GAP)?.index ?? 0
  return Math.max(
    0,
    marks.findLastIndex((mark) => mark.index <= top),
  )
}

export function LogView({
  scroll,
  follow,
  label,
  blocks,
  ctx,
  live,
  asking,
  changes,
  head,
  foot,
  empty,
}: Props) {
  const thinking = useThinkingVisibility()
  const context = { ...ctx, thinking }
  const list = useRef<HTMLDivElement>(null)
  const [margin, setMargin] = useState(0)
  const { opened, toggle } = useFolds()
  const latest = latestTurn(blocks)
  const getItemKey = useCallback((index: number) => blocks[index]?.id ?? index, [blocks])
  const virtualizer = useVirtualizer({
    count: blocks.length,
    getScrollElement: () => scroll.current,
    estimateSize: (index) => estimate(blocks[index]),
    getItemKey,
    overscan: OVERSCAN,
    // Measuring a turn happens while React commits it: the redraw waits for the commit.
    useFlushSync: false,
    scrollMargin: margin,
    scrollPaddingStart: PLACE_GAP,
    initialRect: { width: 0, height: FIRST_HEIGHT },
    // The first frame already draws the turns the reader will be placed at.
    initialOffset: () =>
      blocks.slice(0, latest).reduce((height, block) => height + estimate(block), 0),
  })
  const marks = useMemo(() => marksOf(blocks), [blocks])

  // The notes above the turns change height: the turns' offset from the top of the scroller follows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the notes' content is what moves the list
  useLayoutEffect(() => {
    const node = list.current
    if (node) setMargin(node.offsetTop)
  }, [head])

  const { note: noteAnchor, release: releaseAnchor } = useAnchor(scroll, virtualizer, blocks)
  const { away, settle, toEnd } = useEnd(scroll, follow, blocks.length > 0, (node) => {
    // The first turn is where the window already is.
    const top = virtualizer.getOffsetForIndex(latest, "start")?.[0] ?? 0
    if (top > 0) moveTo(node, top)
  })
  const jump = (mark: Mark) => {
    releaseAnchor()
    follow.current = false
    virtualizer.scrollToIndex(mark.index, { align: "start" })
  }
  const fit = Math.max(4, Math.floor(((virtualizer.scrollRect?.height ?? 0) - 28) / MARK_PITCH))
  return (
    <div className="cv-logwrap">
      <JumpMarks
        marks={marks}
        current={turnInView(marks, virtualizer, away)}
        fit={fit}
        onJump={jump}
      />
      <div
        className="cv-log"
        ref={scroll}
        role="log"
        aria-live="off"
        aria-label={label}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users must be able to scroll the conversation
        tabIndex={0}
        onScroll={() => {
          settle()
          noteAnchor()
        }}
      >
        <div>{head}</div>
        <div className="cv-vlist" ref={list} style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const block = blocks[item.index]
            return block ? (
              <div
                key={item.key}
                ref={virtualizer.measureElement}
                data-index={item.index}
                className="cv-vitem"
                style={{ transform: `translateY(${item.start - margin}px)` }}
              >
                {block.kind === "divider" ? (
                  <Divider block={block} />
                ) : (
                  <TurnView
                    turn={block}
                    ctx={context}
                    finished={isFinished(block, item.index === latest, live, asking)}
                    open={opened.has(block.id)}
                    onToggle={toggle}
                    changes={changes.get(block.id)}
                  />
                )}
              </div>
            ) : null
          })}
        </div>
        {blocks.length === 0 ? empty : null}
        {foot}
      </div>
      {away ? (
        <button
          type="button"
          className="cv-jump"
          onClick={() => {
            releaseAnchor()
            toEnd()
          }}
        >
          <ArrowDownIcon size={13} aria-hidden="true" />
          Jump to latest
        </button>
      ) : null}
    </div>
  )
}
