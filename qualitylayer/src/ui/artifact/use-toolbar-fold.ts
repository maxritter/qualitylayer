// How far the viewer's bar gives up its parts: one step more each time a name in it is cut or it runs over.

import { type RefObject, useLayoutEffect, useState } from "react"
import { PICKER_WIDTH_CAP } from "./PagePicker.tsx"

export function useToolbarFold(
  toolbar: RefObject<HTMLDivElement | null>,
  barRoom: number,
  foldKey: string,
  /** In a task's header three more steps follow: the words of Export, of Annotate, of the switch. */
  most = 3,
): number {
  const [folded, setFolded] = useState<{ key: string; fold: number }>({ key: "", fold: 0 })
  const fold =
    most === 3 && barRoom > 0 && barRoom <= 480 ? 3 : folded.key === foldKey ? folded.fold : 0
  useLayoutEffect(() => {
    const bar = toolbar.current
    if (bar === null || fold >= most) return
    const cut = Array.from(bar.querySelectorAll<HTMLElement>(".ds-name, .dg-pp-nm, .nm")).some(
      (el) =>
        el.scrollWidth > el.clientWidth + 1 &&
        (el.closest(".dg-pp")?.getBoundingClientRect().width ?? 0) < PICKER_WIDTH_CAP - 1,
    )
    if (cut || bar.scrollWidth > bar.clientWidth + 1) setFolded({ key: foldKey, fold: fold + 1 })
  }, [toolbar, fold, foldKey, most])
  return fold
}
