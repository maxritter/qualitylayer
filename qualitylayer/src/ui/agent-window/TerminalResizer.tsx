import type { KeyboardEvent } from "react"
import { useSplitter } from "../useSplitter.ts"
import { useTerminalLayout } from "./layout.tsx"

/** The narrowest the sidebar goes before it collapses. */
const MIN_WIDTH = 320

function isPlainEnter(event: KeyboardEvent): boolean {
  const noModifiers = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
  return event.key === "Enter" && noModifiers
}

function handleResizerKey(
  event: KeyboardEvent,
  options: {
    size: number
    maxWidth: number
    resize: (width: number) => void
    cancelDrag: () => void
    onCollapse?: () => void
  },
) {
  if (options.onCollapse && isPlainEnter(event)) {
    event.preventDefault()
    event.stopPropagation()
    options.cancelDrag()
    options.onCollapse()
    return
  }
  const increase = event.key === "ArrowLeft"
  const decrease = event.key === "ArrowRight"
  if (increase || decrease) {
    event.preventDefault()
    options.resize(options.size + (increase ? 1 : -1) * (event.shiftKey ? 50 : 10))
    return
  }
  if (event.key === "Home" || event.key === "End") {
    event.preventDefault()
    options.resize(event.key === "Home" ? MIN_WIDTH : options.maxWidth)
  }
}

export function TerminalResizer({
  sidebar = false,
  onCollapse,
}: {
  sidebar?: boolean
  onCollapse?: () => void
}) {
  const layout = useTerminalLayout()
  const size = layout?.width ?? 520
  const splitter = useSplitter({
    label: sidebar ? "Resize sidebar width" : "Resize terminal width",
    title: onCollapse
      ? "Drag towards the outer edge to collapse; Enter collapses; double-click resets"
      : "Drag to resize; use arrow keys or double-click to reset",
    value: size,
    min: MIN_WIDTH,
    max: layout?.maxWidth ?? size,
    direction: -1,
    onResize: (next) => {
      if (onCollapse && next <= 80) {
        splitter.cancel()
        onCollapse()
        return
      }
      layout?.resize(Math.max(MIN_WIDTH, next))
    },
    onReset: () => layout?.reset(),
    onKeyDown: (event) => {
      if (!layout) return
      handleResizerKey(event, {
        size,
        maxWidth: layout.maxWidth,
        resize: layout.resize,
        cancelDrag: splitter.cancel,
        ...(onCollapse ? { onCollapse } : {}),
      })
    },
  })
  if (!layout) return null
  return (
    <div
      {...splitter.props}
      className={`q-terminal-resizer vertical${splitter.dragging ? " dragging" : ""}`}
      data-terminal-sidebar-resizer={sidebar ? "" : undefined}
    />
  )
}
