// Markdown document scaling for `?scale=large` (scale-demo-task.ts).

import { LARGE } from "./scale-counts.ts"
import {
  cutSections,
  growBullets,
  growNumbered,
  joinSections,
  mapSections,
} from "./scale-markdown.ts"
import { TASK_FILES } from "./task/index.ts"

/** Every slice with its tasks grown, and more slices like them; as large a part is ticked as before. */
function growSlices(text: string): string {
  const cut = cutSections(text)
  const isSlice = (part: { text: string }) => /^- \[/m.test(part.text)
  const own = cut.parts.filter(isSlice)
  if (own.length === 0) return text
  const marks = (parts: { text: string }[], mark: RegExp) =>
    parts.reduce((sum, part) => sum + (part.text.match(mark)?.length ?? 0), 0)
  const share = marks(own, /^- \[x\]/gm) / marks(own, /^- \[/gm)
  let left = Math.ceil(share * LARGE.slices * LARGE.sliceTasks)
  const slices = Array.from({ length: LARGE.slices }, (_, at) => {
    const { title, text: slice } = own[at % own.length] as (typeof own)[number]
    const grown = growBullets(slice, LARGE.sliceTasks)
      .replace(/^## \d+/, `## ${at + 1}`)
      .replace(/^- \[[ x]\]/gm, () => `- [${left-- > 0 ? "x" : " "}]`)
    return { title, text: grown }
  })
  return joinSections({ ...cut, parts: [...slices, ...cut.parts.filter((p) => !isSlice(p))] })
}

const DOC_SCALERS: Record<string, (text: string) => string> = {
  [TASK_FILES.plan]: (text) =>
    mapSections(text, {
      "Done means": (t) => growNumbered(t, LARGE.doneMeans),
      Out: (t) => growBullets(t, 8),
      Decisions: (t) => growBullets(t, LARGE.decisions),
      "Decided with you": (t) => growBullets(t, 12),
    }),
  [TASK_FILES.implement]: (text) =>
    mapSections(growSlices(text), {
      "What was done": (t) => growBullets(t, 12),
      "Changed files": (t) => growBullets(t, 60),
    }),
  [TASK_FILES.verify]: (text) =>
    mapSections(text, {
      "Done means": (t) => growNumbered(t, LARGE.doneMeans),
      Checks: (t) => growBullets(t, 12),
    }),
}

/** A step document of the demo task with the lists of the large demo. */
export function scaleDocument(name: string, text: string): string {
  const scaler = DOC_SCALERS[name]
  return scaler === undefined ? text : scaler(text)
}
