// The screens a page has to show: what the canvas read, and what the page itself says once it runs.

import type { CanvasScreen } from "../../../core/artifact/canvas-source.ts"
import type { CanvasDocument } from "../../../core/artifact/canvas-types.ts"
import type { ArtifactLayout } from "../ArtifactPageFrame.tsx"

/** The screens with the parts and states only the running page declares. */
function withLayout(screens: readonly CanvasScreen[], layout: ArtifactLayout | null) {
  const result = screens.slice()
  for (const part of layout?.parts ?? [])
    if (!result.some((s) => s.id === part.id))
      result.push({ id: part.id, title: part.label, state: part.state, elements: [] })
  for (const state of layout?.states ?? [])
    if (!result.some((s) => s.state === state))
      result.push({ id: "", title: state, state, elements: [] })
  return result
}

export function allScreens(doc: CanvasDocument, layout: ArtifactLayout | null) {
  const result = withLayout(doc.screens, layout)
  if (result.length > 1 && !result.some((s) => s.id === ""))
    result.unshift({ title: "Full page", id: "", elements: [] })
  if (doc.sourceRevision === "demo" && result.some((s) => s.id === "default"))
    return result.filter((s) => s.id !== "" || s.state)
  return result
}
