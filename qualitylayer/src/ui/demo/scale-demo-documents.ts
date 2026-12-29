// Markdown document scaling for `?scale=large` (scale-demo-task.ts).

import { LARGE } from "./scale-counts.ts"
import { growBullets, growNumbered, mapSections } from "./scale-markdown.ts"
import { TASK_FILES } from "./task/index.ts"

const DOC_SCALERS: Record<string, (text: string) => string> = {
  [TASK_FILES.plan]: (text) =>
    mapSections(text, {
      "Done means": (t) => growNumbered(t, LARGE.doneMeans),
      Out: (t) => growBullets(t, 8),
      Decisions: (t) => growBullets(t, LARGE.decisions),
      "Decided with you": (t) => growBullets(t, 12),
    }),
  [TASK_FILES.implement]: (text) =>
    mapSections(text, {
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
