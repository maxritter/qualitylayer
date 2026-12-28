// A structured design's bar: the one every artifact has (ArtifactBar.tsx). Nobody types on a design, so
// its one door is Comment, and its screens are drawn in the light theme they are made in.

import type { ReactNode, RefObject } from "react"
import { designExportPages } from "../../core/design/export-html.ts"
import type { DesignModel, DesignScreen } from "../../core/design/schema.ts"
import { artifactExportInput } from "../../core/export/prepare.ts"
import type { ExportFormat, ExportInput } from "../../core/export/types.ts"
import type { SharePlace } from "../api-share.ts"
import { ArtifactBar, type ArtifactPanel, type Back } from "../artifact/ArtifactBar.tsx"
import {
  Divider,
  EditDoor,
  PageTools,
  ZoomTools,
  type ZoomToolsProps,
} from "../artifact/ArtifactBarTools.tsx"
import { ArtifactMenu } from "../artifact/ArtifactMenu.tsx"
import { type ExportScope, type ExportWriter, ShareCard } from "../export/ShareCard.tsx"
import type { Fact } from "../shell/bar-facts.ts"
import type { ProjectFacts } from "../sidebar/project-model.ts"

/** What the artifact's place in the App gives its bar; a design opened from Product has less. */
export type DesignFrame = {
  back?: Back
  project?: ProjectFacts
  facts?: readonly Fact[]
  /** The rows of the ⋯ menu: what belongs to the page, and what belongs to the artifact. */
  moreItems?: ReactNode
  ownItems?: ReactNode
  menuButton?: RefObject<HTMLButtonElement | null>
  notice?: ReactNode
  /** The left sidebar is hidden: the bar brings it back. */
  menu?: { compact: boolean; onOpen: () => void } | null
  panel?: ArtifactPanel | undefined
  /** The shell's slot above the design and its sidebar. */
  toolbarHost?: HTMLElement | null
  exportFile?: ExportWriter
  /** The artifact it is, for a link; a design opened from Product has none. */
  place?: SharePlace
}

export type ShownScreen = {
  screen: DesignScreen
  variantId: string | null
  playHotspots: boolean
}

type DesignInView = {
  title: string
  model: DesignModel
  screens: readonly DesignScreen[]
  /** The screen in view, in its state; absent when the design has none. */
  shown: ShownScreen | undefined
}

/** The shown screen in its state, or every screen as a page of its own. */
async function exportPages(
  { title, model, screens, shown }: DesignInView,
  scope: ExportScope,
  format: ExportFormat,
): Promise<ExportInput> {
  const chosen: ShownScreen[] =
    shown && scope === "current"
      ? [shown]
      : screens.map((screen) => ({
          screen,
          variantId: null,
          playHotspots: false,
        }))
  const states = chosen.map(({ screen, ...state }) => ({ screenId: screen.id, ...state }))
  return artifactExportInput(title, format, designExportPages(title, model, states))
}

export function DesignBar({
  zoom,
  feedback,
  frame,
  ...view
}: DesignInView & {
  /** How large the screen is drawn; absent where no screen is in view. */
  zoom?: ZoomToolsProps | undefined
  feedback?: { on: boolean; onToggle: () => void }
  frame: DesignFrame
}) {
  const { title, screens, shown } = view
  const { back, project, facts, menu, panel, moreItems, ownItems, toolbarHost, notice } = frame
  const more =
    moreItems || ownItems ? (
      <ArtifactMenu ref={frame.menuButton} own={ownItems}>
        {moreItems}
      </ArtifactMenu>
    ) : null
  return (
    <ArtifactBar
      {...{ title, project, back, menu, panel, notice, more }}
      facts={facts}
      host={toolbarHost}
      tools={
        <>
          {zoom ? (
            <>
              <ZoomTools {...zoom} />
              <Divider />
            </>
          ) : null}
          <PageTools>
            {feedback ? (
              <EditDoor commentsOnly pressed={feedback.on} onStart={feedback.onToggle} />
            ) : null}
            <ShareCard
              title={title}
              kind="artifact"
              unit="screen"
              pages={shown ? screens.length : 1}
              write={frame.exportFile}
              {...(frame.place ? { place: frame.place } : {})}
              prepare={(format, scope) => exportPages(view, scope, format)}
            />
          </PageTools>
        </>
      }
    />
  )
}
