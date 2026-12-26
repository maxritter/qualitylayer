// How far the viewer's bar gives up its parts: one step more each time a name in it is cut or it runs
// over. While the page is edited the bar holds Edit's tools, which fold by the room there is
// (edit-tools.css) and take no part in the count.

import { type RefObject, useLayoutEffect, useState } from "react"
import { watchFolds, watchRow } from "../kit/tool-folds.ts"
import { PICKER_WIDTH_CAP } from "./PagePicker.tsx"

const namesIn = (bar: HTMLElement) =>
  Array.from(bar.querySelectorAll<HTMLElement>(".ds-pn, .ds-name, .dg-pp-nm, .nm"))

/** A name at its own widest is cut however much room there is. */
const isWidest = (el: HTMLElement) =>
  (el.closest(".dg-pp")?.getBoundingClientRect().width ?? 0) >= PICKER_WIDTH_CAP - 1 ||
  el.clientWidth >= Number.parseFloat(getComputedStyle(el).maxWidth) - 1

/** The bar runs over, or a name in it is cut for want of room. */
const isFull = (bar: HTMLElement) =>
  bar.scrollWidth > bar.clientWidth + 1 ||
  namesIn(bar).some((el) => el.scrollWidth > el.clientWidth + 1 && !isWidest(el))

/** Edit's words, then its alignment tools, its gaps, and the word beside its count. */
const EDIT_FOLDS = 6

export function useToolbarFold(
  toolbar: RefObject<HTMLDivElement | null>,
  barRoom: number,
  foldKey: string,
  { editing, most }: { editing: boolean; most: number },
): number {
  const [folded, setFolded] = useState<{ key: string; fold: number }>({ key: "", fold: 0 })
  const counted = folded.key === foldKey ? folded.fold : 0
  const fold = most === 3 && barRoom > 0 && barRoom <= 480 ? 3 : counted
  useLayoutEffect(() => {
    const bar = toolbar.current
    if (editing || bar === null || fold >= most) return
    const measure = () => {
      if (isFull(bar)) setFolded({ key: foldKey, fold: fold + 1 })
    }
    measure()
    // What a tool reads for itself comes later than the bar, and takes room from the names.
    return watchRow(bar, measure, namesIn(bar))
  }, [toolbar, fold, foldKey, most, editing])
  useLayoutEffect(() => {
    const bar = toolbar.current
    return editing && bar !== null ? watchFolds(bar, EDIT_FOLDS, isFull) : undefined
  }, [toolbar, editing])
  return editing ? 0 : fold
}
