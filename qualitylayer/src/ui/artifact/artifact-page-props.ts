// What the artifact viewer is given, and what a mark made in it says.

import type { ReactNode } from "react"
import type { Artifact } from "../../core/artifact/format.ts"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import type { QuickAskResult } from "../quick-ask/deliver.ts"
import type { QuickAskMark } from "../quick-ask/store.ts"
import type { Fact } from "../shell/bar-facts.ts"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import type { ArtifactPanel, Back } from "./ArtifactBar.tsx"
import type { ArtifactBarParts } from "./ArtifactPageBar.tsx"
import type { ArtifactMark, ArtifactPlace, LocatedPlace } from "./ArtifactPageFrame.tsx"
import type { ArtifactManager } from "./artifact-manager.ts"
import type { ReviewRequestDraft } from "./record-artifact-comment.ts"
import type { ArtifactMarkControls } from "./use-artifact-selection.ts"
import type { CompareBase } from "./use-versions.ts"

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

/** The page's agent: how a request to it is put together, and sent. */
export type ArtifactTell = {
  agentName: string
  /** It is at work on this artifact, so it also hears of edits nobody commented on. */
  listening: boolean
  request: (mark: ArtifactPageMark) => QuickAskMark
  send: (draft: MessageDraft, requests?: readonly ReviewRequestDraft[]) => Promise<QuickAskResult>
}

/** Comments that came with a shared page: only shown. */
export type ReceivedComments = {
  /** Those of the page that is open; a stable array, or they are looked for again. */
  places: readonly ArtifactPlace[]
  /** Drawn over the page, in a box as large as it: `scale` turns page pixels into its own. */
  draw: (at: { located: readonly LocatedPlace[]; scale: number; file: string | null }) => ReactNode
}

export type ArtifactPageProps = {
  title: string
  artifact: Artifact | null
  /** The page with the App's bridge in it; null while it loads. */
  html: string | null
  error?: string | null
  /** A place chosen while editing, or words marked from their chip: opens the field; absent when read-only. */
  onMark?: (mark: ArtifactPageMark) => void
  /** The chosen places were let go: the field that asks about them closes. */
  onUnmark?: () => void
  /** Takes what Done sends; without it a page is edited and nobody is told. */
  tell?: ArtifactTell
  received?: ReceivedComments
  back: Back
  /** The project's tile leads the name. */
  project?: ProjectFacts
  /** What the host knows of the artifact: what a task's draft builds on. */
  facts?: readonly Fact[]
  onOpenBrowser: (location: { file?: string; section?: string }) => void
  /** The panel on the right and its agent, last in the bar; a task's own row has it instead. */
  panel?: ArtifactPanel
  taskPanel?: Pick<ArtifactPanel, "open" | "onToggle">
  /** A task draws the bar's parts in its own rows; without it the page has a row of its own. */
  bar?: (parts: ArtifactBarParts) => ReactNode
  fullScreen: boolean
  onFullScreen: (on: boolean) => void
  /** The left sidebar is hidden: the bar brings it back (Menu in a narrow window). */
  menu?: { compact: boolean; onOpen: () => void } | null
  readOnly?: boolean
  collection?: {
    artifacts: Artifact[]
    load: (file: string) => Promise<string>
    onOpen: (artifact: Artifact) => void
  }
  manager?: ArtifactManager
  /** What a draft builds on, to compare it with. */
  compareBase?: CompareBase
  /** The project's name, where "Is a newer version of…" names the pages beside this one. */
  place?: string
  /**
   * The page of a folder artifact (its file as `artifact.pages` names it), as the bridge-ready HTML. A
   * artifact with more than one page shows the page picker and switches on a link inside the artifact.
   */
  loadPage?: (file: string) => Promise<string>
  /** The Artifacts shell owns this stable slot above both canvas and sidebar. */
  toolbarHost?: HTMLElement | null
  notice?: ReactNode
  /** A mark after a page's title in the page picker, by the page's file name (`settings.html`): a task changes it. */
  pageMarks?: Record<string, ReactNode>
  /** The artifact's own part of the ⋯ menu: its name, Archive, Delete. */
  ownItems?: ReactNode
  /** Read the entry page again after it failed to load. */
  onRetry?: () => void
  /** The page (as `artifact.pages` names its file) the artifact opens on; the entry when absent. */
  initialPage?: string
  /** Exact id or data-screen-label requested by an agent's link. */
  section?: string
  /** The actual selected page, including navigation inside the preview. */
  onPageChange?: (file: string) => void
}
