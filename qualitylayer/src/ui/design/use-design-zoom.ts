// How large a design's screen is drawn. Fitted, it fills the room at its own size; the steps are the ones
// every artifact has.

import { useState } from "react"
import type { ZoomToolsProps } from "../artifact/ArtifactBarTools.tsx"
import { nextZoomStep } from "../artifact/artifact-page-keys.ts"

export function useDesignZoom(): { scale: number; zoom: ZoomToolsProps } {
  const [chosen, setChosen] = useState<"fit" | number>("fit")
  const scale = chosen === "fit" ? 1 : chosen
  const onStep = (by: 1 | -1) => setChosen(nextZoomStep(scale, by))
  return { scale, zoom: { zoom: chosen, scale, onStep, onZoom: setChosen } }
}
