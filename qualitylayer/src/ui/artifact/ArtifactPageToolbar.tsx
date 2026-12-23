import { cn } from "cn"
import {
  ArrowLeftIcon,
  Columns2Icon,
  EllipsisIcon,
  ExternalLinkIcon,
  HistoryIcon,
  Minimize2Icon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
} from "lucide-react"
import type { ReactNode, RefObject } from "react"
import { createPortal } from "react-dom"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Artifact, ArtifactPageInfo } from "../../core/artifact/format.ts"
import { ArtifactExport } from "../export/ArtifactExport.tsx"
import { appShortcut, CHORD } from "../kit/command-keys.ts"
import { offersHostActions } from "../machines/framed.ts"
import { TaskListToggle } from "../shell/TaskListToggle.tsx"
import { Hint } from "../sidebar/Hint.tsx"
import { FeedbackButton } from "./ArtifactFeedback.tsx"
import type { ArtifactManager } from "./ArtifactManage.tsx"
import { ArtifactViewControls } from "./ArtifactPageViewControls.tsx"
import { PagePicker } from "./PagePicker.tsx"
import { type ArtifactViews, ViewSwitch } from "./ViewSwitch.tsx"

export function ToolbarHost({
  target,
  children,
}: {
  target?: HTMLElement | null
  children: ReactNode
}) {
  return target ? createPortal(children, target) : children
}

function ArtifactToolMenuItems({
  moreItems,
  hasMutate,
  hasCollection,
  updated,
  status,
  onToggleManage,
  onOpenOverview,
  onOpenBrowser,
}: {
  moreItems?: ReactNode
  hasMutate: boolean
  hasCollection: boolean
  updated: string
  status?: ReactNode
  onToggleManage: () => void
  onOpenOverview: () => void
  onOpenBrowser: () => void
}) {
  return (
    <>
      {moreItems}
      {hasMutate ? (
        <DropdownMenuItem onClick={onToggleManage}>
          <HistoryIcon aria-hidden="true" />
          Source and history
        </DropdownMenuItem>
      ) : null}
      {hasCollection ? (
        <DropdownMenuItem onClick={onOpenOverview}>
          <Columns2Icon aria-hidden="true" />
          Compare artboards
        </DropdownMenuItem>
      ) : null}
      {offersHostActions() ? (
        <DropdownMenuItem onClick={onOpenBrowser}>
          <ExternalLinkIcon aria-hidden="true" />
          Open in browser
        </DropdownMenuItem>
      ) : null}
      {updated || status ? (
        <>
          <DropdownMenuSeparator />
          <div className="grid gap-2 px-2 py-1.5 text-xs text-muted-foreground">
            {updated}
            {status}
          </div>
        </>
      ) : null}
    </>
  )
}

export function RailToggle({
  rail,
}: {
  rail: { open: boolean; onToggle: () => void; what?: string }
}) {
  const railWhat = rail.what ?? "Files"
  return (
    <>
      <span className="dg-vs" aria-hidden="true" />
      <Hint
        label={appShortcut(
          rail.open
            ? `Hide ${railWhat} · Esc`
            : `${railWhat.charAt(0).toUpperCase()}${railWhat.slice(1)}`,
          CHORD.sidebar,
        )}
      >
        <button
          type="button"
          className="rs-hb show"
          aria-label={rail.open ? `Hide ${railWhat}` : `Show ${railWhat}`}
          data-testid={rail.open ? "artifact-rail-close" : "sidebar-button"}
          onClick={rail.onToggle}
        >
          {rail.open ? (
            <PanelRightCloseIcon aria-hidden="true" />
          ) : (
            <PanelRightOpenIcon aria-hidden="true" />
          )}
        </button>
      </Hint>
    </>
  )
}

function ToolbarHeading({
  header,
  fullScreen,
  title,
  updated,
  paged,
  pages,
  current,
  entryPage,
  pageMarks,
  relation,
  onSwitchPage,
}: {
  header?: ReactNode
  fullScreen: boolean
  title: string
  updated: string
  paged: boolean
  pages: readonly ArtifactPageInfo[]
  current: ArtifactPageInfo | undefined
  entryPage: ArtifactPageInfo | undefined
  pageMarks?: Record<string, ReactNode>
  relation?: ReactNode
  onSwitchPage: (file: string | null) => void
}) {
  return (
    <div className="dg-heading">
      {header !== undefined && !fullScreen ? (
        header
      ) : (
        <span
          className="nm"
          title={updated ? `${title} · ${updated}` : title}
          data-testid="artifact-name"
        >
          {title}
        </span>
      )}
      {paged && current !== undefined ? (
        <PagePicker
          pages={pages.map((p) => ({
            key: p.file,
            label: p.title,
            mark: pageMarks?.[p.page],
            group: p.group,
            groupFolded: p.groupFolded,
          }))}
          value={current.file}
          onPick={(file) => onSwitchPage(file === entryPage?.file ? null : file)}
        />
      ) : null}
      {relation}
    </div>
  )
}

/** The way back, or, inside a task's header that has it, the step from the task to the artifact. */
function WayBack({
  back,
  joined,
}: {
  back: { label: string; onClick: () => void; labelled?: boolean }
  joined: boolean
}) {
  if (joined)
    return (
      <span className="dg-pp-sl" aria-hidden="true">
        /
      </span>
    )
  const label = back.label.startsWith("Back to ") ? back.label : `Back to ${back.label}`
  return (
    <button
      type="button"
      className={cn("back", back.labelled && "labelled")}
      onClick={back.onClick}
      aria-label={label}
      title={label}
    >
      <ArrowLeftIcon aria-hidden="true" />
      {back.labelled ? label : null}
    </button>
  )
}

function MoreTools({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="dg-t"
            aria-label="More artifact tools"
            title="More artifact tools"
          />
        }
      >
        <EllipsisIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ArtifactPageToolbar({
  toolbar,
  toolbarHost,
  inHeader = false,
  fullScreen,
  compact,
  narrow,
  header,
  menu,
  back,
  title,
  updated,
  paged,
  pages,
  current,
  entryPage,
  pageMarks,
  relation,
  onSwitchPage,
  fold,
  zoom,
  scale,
  theme,
  viewport,
  onStep,
  onResetZoom,
  onTheme,
  onViewport,
  rail,
  agent,
  share,
  canMark,
  feedbackButton,
  armed,
  onToggleFeedback,
  manager,
  artifact,
  pageHtml,
  shownFile,
  views,
  exportWidth,
  exportSection,
  exportState,
  loadPage,
  actions,
  moreItems,
  pageManager,
  hasCollection,
  status,
  onToggleManage,
  onOpenOverview,
  onOpenBrowser,
  onLeaveFullScreen,
  notice,
}: {
  toolbar: RefObject<HTMLDivElement | null>
  toolbarHost?: HTMLElement | null
  /** Inside a task's header: no line of its own, and the header has the way back. */
  inHeader?: boolean
  fullScreen: boolean
  compact: boolean
  narrow: boolean
  header?: ReactNode
  menu: { compact: boolean; onOpen: () => void } | null
  back: { label: string; onClick: () => void; labelled?: boolean }
  title: string
  updated: string
  paged: boolean
  pages: readonly ArtifactPageInfo[]
  current: ArtifactPageInfo | undefined
  entryPage: ArtifactPageInfo | undefined
  pageMarks?: Record<string, ReactNode>
  relation?: ReactNode
  onSwitchPage: (file: string | null) => void
  fold: number
  zoom: "fit" | number
  scale: number
  theme: "light" | "dark"
  viewport: "desktop" | "phone"
  onStep: (by: 1 | -1) => void
  onResetZoom: () => void
  onTheme: (next: "light" | "dark") => void
  onViewport: (next: "desktop" | "phone") => void
  rail?: { open: boolean; onToggle: () => void; what?: string }
  agent?: ReactNode
  share?: ReactNode
  canMark: boolean
  feedbackButton: RefObject<HTMLButtonElement | null>
  armed: boolean
  onToggleFeedback: () => void
  manager?: ArtifactManager
  artifact: Artifact | null
  pageHtml: string | null
  shownFile: string | null
  /** The page, or its variations side by side; absent where nothing can be varied. */
  views?: ArtifactViews
  exportWidth?: number
  exportSection?: string
  exportState?: string
  loadPage?: (file: string) => Promise<string>
  actions?: (tools: ReactNode) => ReactNode
  moreItems?: ReactNode
  pageManager?: ArtifactManager
  hasCollection: boolean
  status?: ReactNode
  onToggleManage: () => void
  onOpenOverview: () => void
  onOpenBrowser: () => void
  onLeaveFullScreen: () => void
  notice?: ReactNode
}) {
  const joined = inHeader && !fullScreen
  const inCanvas = views?.value === "variations"
  const toolItems = (
    <ArtifactToolMenuItems
      moreItems={moreItems}
      hasMutate={Boolean(pageManager?.api.artifactMutate)}
      hasCollection={hasCollection}
      updated={updated}
      status={status}
      onToggleManage={onToggleManage}
      onOpenOverview={onOpenOverview}
      onOpenBrowser={onOpenBrowser}
    />
  )

  return (
    <ToolbarHost target={fullScreen ? null : toolbarHost}>
      <div
        ref={toolbar}
        className={cn(
          "dg-bar tools",
          { unified: toolbarHost !== undefined && !inHeader, joined, compact, narrow },
          { folded: fold >= 3, "folded-more": fold >= 4 },
        )}
        role="toolbar"
        aria-label="Artifact"
        data-testid={header !== undefined && !fullScreen ? "artifact-header" : undefined}
      >
        {!fullScreen && menu !== null ? (
          <TaskListToggle look="artifact" compact={menu.compact} onOpen={menu.onOpen} />
        ) : null}
        <WayBack back={back} joined={joined} />
        <ToolbarHeading
          header={header}
          fullScreen={fullScreen}
          title={title}
          updated={updated}
          paged={paged}
          pages={pages}
          current={current}
          entryPage={entryPage}
          pageMarks={pageMarks}
          relation={relation}
          onSwitchPage={onSwitchPage}
        />
        {views ? <ViewSwitch {...views} narrow={narrow || fold >= 6} /> : null}
        {inCanvas ? null : (
          <ArtifactViewControls
            fold={fold}
            zoom={zoom}
            scale={scale}
            theme={theme}
            viewport={viewport}
            onStep={onStep}
            onResetZoom={onResetZoom}
            onTheme={onTheme}
            onViewport={onViewport}
          />
        )}
        <span className="dg-vs" aria-hidden="true" />
        {agent}
        {share ? <span className="dg-share-slot">{share}</span> : null}
        <span className="dg-mark-tools">
          {canMark ? (
            <FeedbackButton
              ref={feedbackButton}
              armed={armed}
              labelled={!narrow && fold < 5}
              onToggle={onToggleFeedback}
            />
          ) : null}
          <ArtifactExport
            api={manager?.api}
            artifact={artifact && exportWidth ? { ...artifact, width: exportWidth } : artifact}
            title={title}
            html={pageHtml}
            pages={[...pages]}
            currentFile={shownFile}
            section={exportSection}
            state={exportState}
            loadPage={loadPage}
          />
        </span>
        {actions && header !== undefined && !fullScreen ? (
          actions(toolItems)
        ) : (
          <MoreTools>{toolItems}</MoreTools>
        )}
        {fullScreen ? (
          <Hint label="Leave full screen · Esc">
            <button
              type="button"
              className="dg-t"
              aria-label="Leave full screen"
              onClick={onLeaveFullScreen}
            >
              <Minimize2Icon aria-hidden="true" />
            </button>
          </Hint>
        ) : null}
        {!fullScreen && rail !== undefined ? <RailToggle rail={rail} /> : null}
      </div>
      {notice}
    </ToolbarHost>
  )
}
