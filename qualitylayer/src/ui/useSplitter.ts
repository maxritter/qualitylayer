// The handle between two panes, a WAI-ARIA window splitter: a separator a Tab reaches, which says how
// wide its pane is and takes the arrow keys, a drag and a double-click.

import type { HTMLAttributes, KeyboardEvent } from "react"
import { useResizeDrag } from "./useResizeDrag.ts"

type SplitterOptions = {
  label: string
  title: string
  /** The width of the pane it sizes, and how far that goes. */
  value: number
  min: number
  max: number
  /** Said instead of the number: "Collapsed; …". */
  valueText?: string
  /** 1 when a drag to the right widens the pane, -1 when it narrows it. */
  direction: 1 | -1
  onResize: (width: number) => void
  onDragging?: (active: boolean) => void
  onReset: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  /** A press puts the keyboard on the handle too, for one whose keys fold the pane. */
  focusOnPress?: boolean
}

export function useSplitter(options: SplitterOptions) {
  const drag = useResizeDrag({
    axis: "x",
    size: options.value,
    direction: options.direction,
    onResize: options.onResize,
    onDragging: options.onDragging,
  })
  const props: HTMLAttributes<HTMLDivElement> = {
    role: "separator",
    tabIndex: 0,
    title: options.title,
    "aria-orientation": "vertical",
    "aria-label": options.label,
    "aria-valuenow": options.value,
    "aria-valuemin": options.min,
    "aria-valuemax": options.max,
    "aria-valuetext": options.valueText,
    onPointerDown: (event) => {
      if (options.focusOnPress) event.currentTarget.focus({ preventScroll: true })
      drag.start(event)
    },
    onDoubleClick: options.onReset,
    onKeyDown: options.onKeyDown,
  }
  return { props, dragging: drag.active, cancel: drag.cancel }
}
