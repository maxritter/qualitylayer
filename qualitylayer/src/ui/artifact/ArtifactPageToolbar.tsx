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
  PencilIcon,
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
import { EditTools } from "./edit/EditTools.tsx"
import type { PageEditor } from "./edit/use-page-editor.ts"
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

function EditButton({ labelled, onStart }: { labelled: boolean; onStart: () => void }) {
  return (
    <button
      type="button"
      className="dg-t dg-fb"
      aria-label="Edit"
      title="Change the words on the page yourself"
      data-testid="artifact-edit"
      onClick={onStart}
    >
      <PencilIcon aria-hidden="true" />
      {labelled ? <span className="dg-fb-label">Edit</span> : null}
    </button>
  )
}

/** The folds so far, as Edit's tools read them (edit-tools.css): `1 2 3`. */
const foldNames = (fold: number) => Array.from({ length: fold }, (_, at) => at + 1).join(" ")

type Props = {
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
  /** Edit on the page; null where nobody changes it here. */
  editor: PageEditor | null
  /** How many variations the page has. */
  variations: number
  onStartEdit: () => void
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
}

/** What stands to the right of the artifact's name while it is read: its views, marks and exports. */
function ReadingTools(props: Props & { children: ReactNode }) {
  const { views, narrow, fold, agent, share, actions, header, fullScreen, children } = props
  return (
    <>
      {views ? <ViewSwitch {...views} narrow={narrow || fold >= 6} /> : null}
      {views?.value === "variations" ? null : (
        <ArtifactViewControls
          fold={fold}
          zoom={props.zoom}
          scale={props.scale}
          theme={props.theme}
          viewport={props.viewport}
          onStep={props.onStep}
          onResetZoom={props.onResetZoom}
          onTheme={props.onTheme}
          onViewport={props.onViewport}
        />
      )}
      <span className="dg-vs" aria-hidden="true" />
      {agent}
      {share ? <span className="dg-share-slot">{share}</span> : null}
      <MarkTools {...props} />
      {actions && header !== undefined && !fullScreen ? (
        actions(children)
      ) : (
        <MoreTools>{children}</MoreTools>
      )}
    </>
  )
}

function MarkTools(props: Props) {
  const { narrow, fold, artifact, exportWidth, editor } = props
  const labelled = !narrow && fold < 5
  const sharedFile = artifact?.file ?? props.shownFile
  return (
    <span className="dg-mark-tools">
      {props.canMark ? (
        <FeedbackButton
          ref={props.feedbackButton}
          armed={props.armed}
          labelled={labelled}
          onToggle={props.onToggleFeedback}
        />
      ) : null}
      {editor ? <EditButton labelled={labelled} onStart={props.onStartEdit} /> : null}
      <ArtifactExport
        api={props.manager?.api}
        artifact={artifact && exportWidth ? { ...artifact, width: exportWidth } : artifact}
        title={props.title}
        html={props.pageHtml}
        pages={[...props.pages]}
        currentFile={props.shownFile}
        {...(sharedFile && props.manager
          ? { place: { where: props.manager.where, file: sharedFile } }
          : {})}
        partial={exportWidth !== undefined}
        section={props.exportSection}
        state={props.exportState}
        loadPage={props.loadPage}
      />
    </span>
  )
}

function LeaveFullScreen({ onLeave }: { onLeave: () => void }) {
  return (
    <Hint label="Leave full screen · Esc">
      <button type="button" className="dg-t" aria-label="Leave full screen" onClick={onLeave}>
        <Minimize2Icon aria-hidden="true" />
      </button>
    </Hint>
  )
}

/** The tools in their one place: reading's, or Edit's while the page is being changed. */
function BarTools(props: Props) {
  const { editor, pageManager, onToggleManage } = props
  const hasMutate = Boolean(pageManager?.api.artifactMutate)
  if (editor?.on)
    return (
      <EditTools
        editor={editor}
        variations={props.variations}
        onSource={hasMutate ? onToggleManage : undefined}
      />
    )
  return (
    <ReadingTools {...props}>
      <ArtifactToolMenuItems
        moreItems={props.moreItems}
        hasMutate={hasMutate}
        hasCollection={props.hasCollection}
        updated={props.updated}
        status={props.status}
        onToggleManage={onToggleManage}
        onOpenOverview={props.onOpenOverview}
        onOpenBrowser={props.onOpenBrowser}
      />
    </ReadingTools>
  )
}

export function ArtifactPageToolbar(props: Props) {
  const { inHeader = false, fullScreen, compact, narrow, header, menu, fold, rail } = props
  const joined = inHeader && !fullScreen
  return (
    <ToolbarHost target={fullScreen ? null : props.toolbarHost}>
      <div
        ref={props.toolbar}
        className={cn(
          "dg-bar tools",
          { unified: props.toolbarHost !== undefined && !inHeader, joined, compact, narrow },
          { folded: fold >= 3, "folded-more": fold >= 4 },
        )}
        role="toolbar"
        aria-label="Artifact"
        data-fold={props.editor?.on ? foldNames(fold) : undefined}
        data-testid={header !== undefined && !fullScreen ? "artifact-header" : undefined}
      >
        {!fullScreen && menu !== null ? (
          <TaskListToggle look="artifact" compact={menu.compact} onOpen={menu.onOpen} />
        ) : null}
        <WayBack back={props.back} joined={joined} />
        <ToolbarHeading
          header={header}
          fullScreen={fullScreen}
          title={props.title}
          updated={props.updated}
          paged={props.paged}
          pages={props.pages}
          current={props.current}
          entryPage={props.entryPage}
          pageMarks={props.pageMarks}
          relation={props.relation}
          onSwitchPage={props.onSwitchPage}
        />
        <BarTools {...props} />
        {fullScreen ? <LeaveFullScreen onLeave={props.onLeaveFullScreen} /> : null}
        {!fullScreen && rail !== undefined ? <RailToggle rail={rail} /> : null}
      </div>
      {props.notice}
    </ToolbarHost>
  )
}
