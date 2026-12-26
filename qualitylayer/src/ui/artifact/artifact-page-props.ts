// What the artifact viewer is given, and what a mark made in it says.

import type { ReactNode } from "react"
import type { Artifact } from "../../core/artifact/format.ts"
import type { ArtifactManager } from "./ArtifactManage.tsx"
import type { ArtifactMark } from "./ArtifactPageFrame.tsx"
import type { ArtifactMarkControls } from "./use-artifact-selection.ts"

/** A mark on the page being shown: its file (a folder artifact's page), its page name and source. */
export type ArtifactPageMark = ArtifactMark & {
  file: string | null
  page?: string
  /** The page as it was drawn when marked; its hash is the revision the agent is told. */
  html: string
  /** Annotate's selection this mark ends: every place, the path to widen, Send's pins. */
  controls?: ArtifactMarkControls
  /** Whether the page still shows what was marked: a revision landing under it moves every place. */
  current?: () => boolean
}

export type ArtifactPageProps = {
  title: string
  artifact: Artifact | null
  /** The page with the App's bridge in it; null while it loads. */
  html: string | null
  error?: string | null
  /** A spot or area marked with Annotate, or words marked from their chip; absent when read-only. */
  onMark?: (mark: ArtifactPageMark) => void
  /** Annotate's places were cleared (Escape, Annotate off): the field that asks about them closes. */
  onUnmark?: () => void
  /** `labelled`: a task's artifact leads its bar with the words "Back to the Plan", not only the arrow. */
  back: { label: string; onClick: () => void; labelled?: boolean }
  /** After the title: what a task's draft builds on (its Draft mark and the Library artifact), once. */
  relation?: ReactNode
  /** The compact status pill; Home's artifacts have none. */
  status?: ReactNode
  /** The artifact's agent: the chip that opens its conversation. */
  agent?: ReactNode
  /** The Share control after the agent: Share, Shared, or Shared with newer edits waiting. */
  share?: ReactNode
  onOpenBrowser: (location: { file?: string; section?: string }) => void
  /** The right sidebar's button in the bar; a task's artifact has the shell header's instead. */
  rail?: { open: boolean; onToggle: () => void; what?: string }
  fullScreen: boolean
  onFullScreen: (on: boolean) => void
  /** The left sidebar is hidden: the bar brings it back (Menu in a narrow window). */
  menu?: { compact: boolean; onOpen: () => void } | null
  /** A narrow window: the bar wraps onto two rows. */
  compact?: boolean
  readOnly?: boolean
  collection?: {
    artifacts: Artifact[]
    load: (file: string) => Promise<string>
    onOpen: (artifact: Artifact) => void
  }
  manager?: ArtifactManager
  /**
   * The page of a folder artifact (its file as `artifact.pages` names it), as the bridge-ready HTML. A
   * artifact with more than one page shows the page picker and switches on a link inside the artifact.
   */
  loadPage?: (file: string) => Promise<string>
  /** A lasting artifact's identity, within the shared toolbar. */
  header?: ReactNode
  /** The Artifacts shell owns this stable slot above both canvas and sidebar. */
  toolbarHost?: HTMLElement | null
  /** That slot is inside a task's header, which has the way back: the bar joins its one row. */
  inHeader?: boolean
  /** Combine Library management and the viewer's tools in one menu. */
  actions?: (tools: ReactNode) => ReactNode
  notice?: ReactNode
  /** A mark after a page's title in the page picker, by the page's file name (`settings.html`): a task changes it. */
  pageMarks?: Record<string, ReactNode>
  /** Items at the top of the ⋯ menu. */
  moreItems?: ReactNode
  /** Read the entry page again after it failed to load. */
  onRetry?: () => void
  /** The page (as `artifact.pages` names its file) the artifact opens on; the entry when absent. */
  initialPage?: string
  /** Exact id or data-screen-label requested by an agent's link. */
  section?: string
  /** The actual selected page, including navigation inside the preview. */
  onPageChange?: (file: string) => void
}
