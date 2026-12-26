// The open canvas: its toolbar and notices, the Screen map or the views themselves, and the inspector.

import type { CanvasElement, CanvasScreen } from "../../../core/artifact/canvas-source.ts"
import type { Variation } from "../../../core/artifact/canvas-types.ts"
import { withBridge } from "../../../server/artifact-bridge.ts"
import { CanvasInspector } from "./CanvasInspector.tsx"
import { CanvasNotices } from "./CanvasNotices.tsx"
import { CanvasStage } from "./CanvasStage.tsx"
import { CanvasToolbar } from "./CanvasToolbar.tsx"
import { canvasAsk } from "./canvas-ask.ts"
import { type CanvasMoves, canvasMoves } from "./canvas-moves.ts"
import { viewRevision } from "./canvas-revision.ts"
import { allScreens } from "./canvas-screens.ts"
import { canvasSender, type SendCanvas } from "./canvas-send.ts"
import { elementsIn } from "./canvas-view.ts"
import { PICK_ELEMENT, type Workspace } from "./canvas-workspace.ts"
import { FirstVariation } from "./FirstVariation.tsx"
import { transitions } from "./preview-links.ts"
import { ScreenMap } from "./ScreenMap.tsx"

type PartProps = {
  workspace: Workspace
  send: SendCanvas
  moves: CanvasMoves
}
type ViewProps = PartProps & {
  elements: CanvasElement[]
  asking: ReturnType<typeof canvasAsk>
}

function sendFrom({ page, doc, active, canvas, selection, work }: Workspace) {
  return canvasSender({
    ...{ doc, active },
    manager: page.manager,
    busy: work.busy,
    setBusy: work.setBusy,
    setError: canvas.setError,
    setDoc: canvas.setDoc,
    keepEdit: work.keepEdit,
    select: selection.select,
    showDesign: () => {
      work.setZoom(0)
      page.change("design")
    },
    close: () => page.change(null),
  })
}

function WorkspaceToolbar({ workspace, send, moves, asking }: Omit<ViewProps, "elements">) {
  const { page, doc, active, canvas, selection, work, agent } = workspace
  const { readOnly } = page.manager
  const { note, setNote, zoom, setZoom, scaleRef } = work
  const offersMore = doc.variations.length > 0 && !readOnly && !active.note
  return (
    <CanvasToolbar
      {...{ doc, active, readOnly, note, setNote, zoom, setZoom, scaleRef, send }}
      mode={page.mode}
      focus={selection.focus}
      select={selection.select}
      setError={canvas.setError}
      follow={agent.follow}
      running={agent.running}
      back={moves.back}
      switchMode={moves.switchMode}
      onNew={offersMore ? asking.askForVariation : undefined}
    />
  )
}

function WorkspaceNotices({ workspace, send }: Omit<PartProps, "moves">) {
  const { active, canvas, work } = workspace
  const { conflict } = work
  return (
    <CanvasNotices
      conflict={conflict?.text}
      busy={work.busy}
      recover={() => conflict && void send(conflict)}
      discard={() => work.keepEdit(undefined)}
      error={canvas.error}
      reload={canvas.error === PICK_ELEMENT ? undefined : canvas.retry}
      dismiss={() => canvas.setError("")}
      noting={work.note}
      addNote={(text) => {
        void send({ kind: "note", text, page: active.page })
        work.setNote(false)
      }}
      closeNote={() => work.setNote(false)}
    />
  )
}

function WorkspaceMap({
  workspace,
  send,
  moves,
  screens,
}: PartProps & { screens: CanvasScreen[] }) {
  const { page, doc, canvas, work } = workspace
  return (
    <ScreenMap
      {...{ doc, screens, send }}
      refresh={canvas.retry}
      attempt={canvas.attempt}
      cache={canvas.cache.current}
      pages={page.pages}
      openSourcePage={page.openSourcePage}
      manager={page.manager}
      readOnly={page.manager.readOnly}
      query={work.query}
      setQuery={work.setQuery}
      scroll={work.scroll}
      open={moves.open}
      links={page.mode === "links"}
    />
  )
}

const plain = (text: string) => text.trim().replace(/\s+/g, " ")

/** A click in the page selects the element it names, when exactly one fits. */
function pickElement({ canvas, selection }: Workspace, elements: readonly CanvasElement[]) {
  return (text: string, key?: string) => {
    selection.setElement(undefined)
    canvas.setError("")
    const matches = elements.filter((e) => e.id === key && plain(e.text) === plain(text))
    if (matches.length === 1) selection.setElement(matches[0]?.id)
    else canvas.setError(PICK_ELEMENT)
  }
}

function WorkspaceStage({
  workspace,
  send,
  moves,
  elements,
  asking,
  variation,
  preview,
}: ViewProps & { variation: Variation | undefined; preview: boolean }) {
  const { page, doc, active, canvas, selection, work, agent } = workspace
  const { manager } = page
  const views = preview
    ? [{ ...active, x: 0, y: 0 }]
    : doc.frames.filter((f) => f.page === active.page)
  const offersFirst = !preview && !manager.readOnly && doc.variations.length === 0
  return (
    <CanvasStage
      {...{ active, send, manager }}
      inputs={work.inputs.current}
      onPan={agent.follow.cancel}
      scaleRef={work.scaleRef}
      zoom={work.zoom}
      selected={selection.selected}
      select={selection.select}
      revision={(f) => viewRevision(doc, f)}
      onPick={pickElement(workspace, elements)}
      onPage={page.onPage}
      routes={transitions(doc, active, elements)}
      navigate={(id) => {
        const target = doc.frames.find((f) => f.id === id)
        if (target) moves.go(target)
      }}
      frames={views}
      cache={canvas.cache.current}
      html={variation ? withBridge(variation.html) : page.html}
      play={preview}
      first={
        offersFirst ? (
          <FirstVariation
            onAsk={asking.askForVariation}
            onCopy={() => void send({ kind: "fork", from: active.id, state: active.state })}
          />
        ) : undefined
      }
    />
  )
}

function WorkspaceInspector({ workspace, send, moves, elements, asking }: ViewProps) {
  const { page, doc, active, selection, work } = workspace
  const { manager } = page
  return (
    <CanvasInspector
      key={active.id}
      {...{ manager, doc, send, elements }}
      busy={work.busy}
      readOnly={manager.readOnly}
      ask={asking.request}
      go={moves.go}
      frame={active}
      attach={asking.attach}
      targets={work.attachments}
      removeTarget={(index) => work.setAttachments((items) => items.filter((_, i) => i !== index))}
      groupSelection={selection.selected}
      selectFrame={selection.select}
      selected={selection.element}
      choose={selection.setElement}
    />
  )
}

export function CanvasWorkspace(workspace: Workspace) {
  const { page, doc, active, work } = workspace
  const { mode, layout } = page
  const send = sendFrom(workspace)
  const part = { workspace, send, moves: canvasMoves(workspace, send) }
  const variation = doc.variations.find((v) => v.id === active.source)
  const screens = allScreens(doc, layout)
  const elements = elementsIn(variation?.screens ?? screens, active)
  const asking = canvasAsk(workspace, elements)
  const isMap = mode === "map" || mode === "links"
  const preview = mode === "preview" || (isMap && work.wasPreview)
  return (
    <div className="av-work av-chrome" data-mode={mode}>
      <WorkspaceToolbar {...part} asking={asking} />
      <WorkspaceNotices workspace={workspace} send={send} />
      {isMap ? <WorkspaceMap {...part} screens={screens} /> : null}
      {isMap && !work.wasPreview ? null : (
        <div className="av-body" hidden={isMap}>
          <WorkspaceStage {...{ ...part, elements, asking, variation, preview }} />
          {preview ? null : <WorkspaceInspector {...{ ...part, elements, asking }} />}
        </div>
      )}
    </div>
  )
}
