// A structured design in the library: the canvas view, its place on the Board, and the quick field that
// asks the agent about what is selected on it.

import { lazy, type ReactNode, Suspense, useRef } from "react"
import type { LastingArtifact } from "../../core/artifact/format.ts"
import { BoardLinks } from "../board/BoardLinks.tsx"
import type { DesignPlaces } from "../design/design-parts.ts"
import { LoadingState } from "../kit/LoadingState.tsx"
import { forgetProductDesignOrigin, productDesignOrigin } from "../product/design-origin.ts"
import { closeQuickAsk, openQuickAsk, type QuickAskMark } from "../quick-ask/store.ts"
import type { useArtifactSide } from "./ArtifactViewerShell.tsx"
import {
  artifactContextTarget,
  askArtifactAgentAt,
  designArtifactMark,
} from "./artifact-context.ts"
import type { LastingViewerProps } from "./useLastingArtifact.tsx"

const LazyDesignArtifactView = lazy(() =>
  import("../design/DesignArtifactView.tsx").then((m) => ({ default: m.DesignArtifactView })),
)

type Back = { label: string; onClick: () => void }

/** A design opened from the Product page goes back there. */
function useDesignBack({ route, name, go }: LastingViewerProps, back: Back): Back {
  const product = productDesignOrigin(route.project, name, route.at)
  if (!product) return back
  return {
    label: "Product",
    onClick: () => {
      forgetProductDesignOrigin()
      go(product)
    },
  }
}

export function LastingDesign({
  props,
  entry,
  file,
  back,
  side,
  openAgent,
  ...parts
}: {
  props: LastingViewerProps
  entry: LastingArtifact
  file: string
  back: Back
  side: ReturnType<typeof useArtifactSide>
  openAgent: () => void
  agent: ReactNode
  toolbarHost: HTMLElement | null
  header: ReactNode
  actions: ReactNode
  notice: ReactNode
}) {
  const { api, route, go } = props
  const shown = useRef<QuickAskMark | null>(null)
  const designBack = useDesignBack(props, back)
  const target = artifactContextTarget(window.location.href, route.project, file)
  const showMark = (selection: DesignPlaces | null) => {
    const mark = selection
      ? designArtifactMark({ api, target, title: entry.title, file, selection })
      : null
    const before = shown.current
    shown.current = mark
    if (mark) openQuickAsk(mark)
    else if (before) closeQuickAsk(before)
  }
  return (
    <Suspense
      fallback={<LoadingState kind="artifact" what={`Opening ${entry.title}`} back={designBack} />}
    >
      <LazyDesignArtifactView
        {...parts}
        projectId={route.project}
        artifactName={entry.name}
        title={entry.title}
        revision={`${entry.revision ?? ""}:${entry.updated}`}
        section={route.at}
        menu={props.menu}
        compact={props.compact}
        exportFile={api.exportFile}
        place={{ where: { scope: "project", id: route.project }, file }}
        back={designBack}
        relation={(section) => (
          <BoardLinks
            project={route.project}
            title={entry.title}
            go={go}
            target={{ file, section }}
          />
        )}
        rail={{ open: side.open, onToggle: () => side.show(!side.open) }}
        onAskAgent={(prompt) =>
          askArtifactAgentAt({
            ...{ api, target, title: entry.title, open: openAgent },
            mark: { x: 0, y: 0, quote: prompt, file, html: "" },
          })
        }
        onPlaces={showMark}
      />
    </Suspense>
  )
}
