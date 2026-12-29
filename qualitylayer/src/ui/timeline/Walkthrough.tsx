// The change of a task as the review draws it: the rows its slices make for the code workspace, and
// the screens compared (the designed picture and the built one, side by side).

import { useState } from "react"
import type { WalkScreen } from "../../core/review/screen-pairs.ts"
import { ArtifactPreview } from "../artifact/ArtifactPreview.tsx"
import { FullscreenDialog } from "../reader/VisualParts.tsx"
import { WireframeBlock } from "../reader/WireframeBlock.tsx"
import { type LoadEvidence, useEvidence } from "./parts.tsx"
import {
  artifactReferenceForScreen,
  leadScreens,
  type ReviewFileGroups,
  rowsOf,
} from "./walkthrough-model.ts"
import "./walkthrough.css"

export { artifactReferenceForScreen, leadScreens, type ReviewFileGroups, rowsOf }

// ------------------------------------------------------------------ the parts

export function ScreenImage({ src, title }: { src: string; title: string }) {
  const [full, setFull] = useState(false)
  return (
    <>
      <button
        type="button"
        className="wt-screen-image"
        aria-label={`Open ${title} full size`}
        onClick={() => setFull(true)}
      >
        <img src={src} alt={title} />
      </button>
      <FullscreenDialog
        open={full}
        onClose={() => setFull(false)}
        title={title}
        bar={<span>{title}</span>}
        testId="screen-fullscreen"
      >
        <img className="wt-screen-full" src={src} alt={title} />
      </FullscreenDialog>
    </>
  )
}

/** The screen as the Plan designed it: the approved picture, else the artifact drawn from its source. */
export function DesignedScreen({
  screen,
  title,
  onOpen,
}: {
  screen: WalkScreen
  title: string
  /** Open the artifact in its card, where the page can (the live Review). */
  onOpen?: () => void
}) {
  if (screen.image) return <ScreenImage src={screen.image} title={title} />
  if (screen.artifact?.kind === "wireframe")
    return <WireframeBlock source={screen.artifact.source} theme={screen.theme} />
  // The same preview card as the Plan's Interface draws: one look for an artifact on every step.
  const reference = artifactReferenceForScreen(screen.key)
  if (screen.artifact && reference !== null)
    return (
      <ArtifactPreview
        path={reference}
        title={title}
        load={async () => screen.artifact?.source ?? ""}
        {...(onOpen !== undefined ? { onOpen } : {})}
      />
    )
  return <p className="wt-screen-empty">Artifact picture unavailable.</p>
}

export function BuiltScreen({
  screen,
  load,
  title,
}: {
  screen: WalkScreen
  load: LoadEvidence
  title: string
}) {
  const { evidence, error } = useEvidence(screen.file ?? "", load)
  if (error !== null) return <p className="wt-screen-empty">{error}</p>
  if (evidence === null) return <p className="wt-screen-empty">Loading built screen…</p>
  return evidence.kind === "image" ? (
    <ScreenImage title={title} src={`data:${evidence.type};base64,${evidence.base64}`} />
  ) : (
    <p className="wt-screen-empty">The capture is not a picture.</p>
  )
}
