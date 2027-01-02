// The parts of an artifact's bar as the page on the screen fills them: its pages and variations, what is
// known of it, how it is drawn, Edit, Share and the ⋯ menu. The Library's one row holds them here; a
// task takes them into its own two rows (`bar`).

import { CheckIcon, LayoutGridIcon, LinkIcon, MessageSquareIcon } from "lucide-react"
import { type ReactNode, type RefObject, useRef } from "react"
import type { SharePlace } from "../api-share.ts"
import { ArtifactExport } from "../export/ArtifactExport.tsx"
import { useLiveLink } from "../export/use-live-link.ts"
import type { Fact } from "../shell/bar-facts.ts"
import { ArtifactBar } from "./ArtifactBar.tsx"
import { Divider, EditDoor, PageTools } from "./ArtifactBarTools.tsx"
import { ArtifactMenu, ArtifactMenuItems } from "./ArtifactMenu.tsx"
import type { ArtifactPageProps } from "./artifact-page-props.ts"
import { EditActions } from "./edit/EditActions.tsx"
import { editCount, editHint } from "./edit/edit-notes.ts"
import { sendsOf } from "./edit/use-edit-delivery.ts"
import { joinableTo } from "./JoinDialog.tsx"
import { PagePicker } from "./PagePicker.tsx"
import { ReviewTools } from "./ReviewTools.tsx"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import { VersionMenu, VersionNews } from "./VersionMenu.tsx"
import { ViewSwitch } from "./ViewSwitch.tsx"

/** What a task's rows take from the page; the Library's row takes the same. */
export type ArtifactBarParts = {
  /** The page picker, beside the name. */
  picker: ReactNode
  /** The page, or its variations beside it: from the first variation on. */
  views: ReactNode
  facts: readonly Fact[]
  /** How to edit, while the page is edited; it stands where the facts were. */
  hint: string | null
  /** Edit and Share. */
  tools: ReactNode
  /** How large and in which theme it is drawn. */
  look: ReactNode
  /** The part of the ⋯ menu that belongs to the page. */
  menu: ReactNode
}

type Input = { viewer: ArtifactViewer; props: ArtifactPageProps }
/** `openShare` opens the Share card from a fact beside it. */
type Shared = Input & { openShare: RefObject<(() => void) | null> }
type BarInput = Input & { requestFullScreen: (on: boolean) => void }

/** Edit ends, and its edits are told, before another page takes the place; comments wait on this one. */
function switchTo({ editor, folder }: ArtifactViewer, file: string | null) {
  if (!editor?.on) {
    folder.switchPage(file)
    return
  }
  void editor.rest().then((ended) => {
    if (ended) folder.switchPage(file)
  })
}

function Picker({ viewer, props }: Input) {
  const { folder } = viewer
  if (!folder.paged || folder.current === undefined) return null
  return (
    <PagePicker
      pages={folder.pages.map((page) => ({
        key: page.file,
        label: page.title,
        mark: props.pageMarks?.[page.page],
        group: page.group,
        groupFolded: page.groupFolded,
      }))}
      value={folder.current.file}
      onPick={(file) => switchTo(viewer, file === folder.entryPage?.file ? null : file)}
    />
  )
}

function Views({ viewer }: Input) {
  const { variations, inCanvas, showView } = viewer
  if (!inCanvas && (!viewer.canVary || variations.count === 0)) return null
  return (
    <ViewSwitch
      value={inCanvas ? "variations" : "page"}
      count={variations.count}
      onChange={showView}
    />
  )
}

/** What is known of the page: words that were not sent first, then where the last ones went. */
function factsOf({ viewer, props }: Input, link: Fact[]): Fact[] {
  const { feedback, delivery, editor } = viewer
  const { queued } = feedback.comments
  const waiting = queued ? "" : editCount(0, feedback.comments.count)
  const said = queued ? `${props.tell?.agentName ?? "The agent"} reads it next` : delivery.said
  return [
    ...(waiting && editor
      ? [
          {
            key: "unsent",
            icon: MessageSquareIcon,
            strong: waiting,
            words: "not sent",
            tone: "warn" as const,
            title: "Open Edit to send or remove them",
            open: viewer.startEdit,
          },
        ]
      : []),
    ...(said ? [{ key: "sent", icon: CheckIcon, words: said }] : []),
    ...(props.facts ?? []),
    ...link,
  ]
}

/** What is shared: the artifact as a whole, whichever of its pages is open. */
function placeOf({ viewer, props }: Input): SharePlace | null {
  const file = props.artifact?.file ?? viewer.folder.shownFile
  return file && props.manager ? { where: props.manager.where, file } : null
}

function Share({ viewer, props, openShare }: Shared) {
  const { folder, view, canvasMode, target } = viewer
  const { artifact, manager } = props
  const shown = canvasMode === null ? undefined : target
  const place = placeOf({ viewer, props })
  const width = shown?.width
  return (
    <ArtifactExport
      api={manager?.api}
      artifact={artifact && width ? { ...artifact, width } : artifact}
      title={props.title}
      html={shown ? shown.html : viewer.page.html}
      pages={[...folder.pages]}
      currentFile={folder.shownFile}
      {...(place ? { place } : {})}
      openRef={openShare}
      partial={width !== undefined}
      section={canvasMode ? shown?.section || undefined : view.exportSection}
      state={canvasMode ? shown?.state : view.activeState}
      loadPage={props.loadPage}
    />
  )
}

function Tools(input: Shared) {
  const { viewer, props } = input
  const { editor, feedback } = viewer
  const waiting = feedback.comments.count
  return (
    <>
      {editor?.on ? (
        <EditActions editor={editor} comments={waiting} sends={sendsOf(props.tell, waiting)} />
      ) : (
        <PageTools>
          {editor && viewer.versions.older === undefined ? (
            <EditDoor commentsOnly={viewer.commentsOnly} onStart={viewer.startEdit} />
          ) : null}
          <Share {...input} />
        </PageTools>
      )}
    </>
  )
}

/** Beside the variations of one page: every artifact of the place on one canvas. */
const Artboards = ({ onOpen }: { onOpen: () => void }) => (
  <button type="button" className="ar-action" title="Compare artboards" onClick={onOpen}>
    <LayoutGridIcon size={15} aria-hidden="true" />
    <span className="ar-label">Compare artboards</span>
  </button>
)

function useParts(input: BarInput): ArtifactBarParts {
  const { viewer, props, requestFullScreen } = input
  const { folder, editor, setOverview, versions, inCanvas } = viewer
  const editing = editor?.on === true
  const openShare = useRef<(() => void) | null>(null)
  const live = useLiveLink(placeOf(input))
  const link: Fact[] = live
    ? [{ key: "link", icon: LinkIcon, words: live.words, open: () => openShare.current?.() }]
    : []
  const canJoin =
    versions.can &&
    joinableTo(props.manager?.file ?? "", props.collection?.artifacts ?? []).length > 0
  return {
    picker: (
      <>
        <Picker viewer={viewer} props={props} />
        {inCanvas ? null : <VersionMenu viewer={viewer} />}
        {inCanvas ? null : <VersionNews viewer={viewer} />}
      </>
    ),
    views: <Views viewer={viewer} props={props} />,
    facts: editing ? [] : factsOf(input, link),
    hint: editing && !viewer.inCanvas ? editHint(editor) : null,
    tools: <Tools viewer={viewer} props={props} openShare={openShare} />,
    look: inCanvas ? (
      props.collection ? (
        <Artboards onOpen={() => setOverview(true)} />
      ) : null
    ) : (
      <ReviewTools
        viewer={viewer}
        onFullScreen={props.fullScreen ? undefined : () => requestFullScreen(true)}
      />
    ),
    menu: (
      <ArtifactMenuItems
        onVary={viewer.canVary && !inCanvas ? () => viewer.showView("variations") : undefined}
        onJoin={canJoin ? () => viewer.setJoining(true) : undefined}
        onBrowser={() =>
          props.onOpenBrowser({
            file: folder.shownFile ?? undefined,
            section: viewer.view.partInView(),
          })
        }
      />
    ),
  }
}

export function ArtifactPageBar(input: BarInput) {
  const { viewer, props, requestFullScreen } = input
  const parts = useParts(input)
  if (props.bar !== undefined && !props.fullScreen) return props.bar(parts)
  return (
    <ArtifactBar
      title={props.title}
      project={props.project}
      back={props.back}
      menu={props.menu}
      pages={
        <>
          {parts.picker}
          {parts.views}
        </>
      }
      facts={parts.facts}
      hint={parts.hint}
      tools={
        <>
          {parts.look}
          <Divider />
          {parts.tools}
        </>
      }
      more={
        <ArtifactMenu ref={viewer.menuButton} own={props.ownItems}>
          {parts.menu}
        </ArtifactMenu>
      }
      panel={props.panel}
      onLeaveFullScreen={props.fullScreen ? () => requestFullScreen(false) : undefined}
      host={props.toolbarHost}
      notice={props.notice}
    />
  )
}
