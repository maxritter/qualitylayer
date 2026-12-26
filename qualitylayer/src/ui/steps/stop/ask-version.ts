// "New variation" on a stop's page: the words go to the task's agent with the version they start from.

import type { CanvasRequest } from "../../../core/artifact/canvas-assignment-types.ts"
import { PREVIEW_SURFACE, type PreviewAsk } from "../../artifact/use-preview-ask.ts"
import { openQuickAsk } from "../../quick-ask/store.ts"

export function askForVersion(
  ask: PreviewAsk | undefined,
  file: string,
  title: string,
  html: string,
) {
  if (ask === undefined) return undefined
  return (text: string, anchor: DOMRect, canvas?: CanvasRequest) => {
    const box = { x: anchor.left, y: anchor.top, width: anchor.width, height: anchor.height }
    const mark = ask.mark(file, title, {
      mark: "spot",
      x: 0,
      y: 0,
      quote: text,
      boxes: [box],
      file,
      html,
      ...(canvas === undefined ? {} : { canvas }),
    })
    openQuickAsk({ ...mark, surface: PREVIEW_SURFACE })
  }
}
