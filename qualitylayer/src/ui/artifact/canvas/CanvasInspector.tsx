// The inspector beside the canvas, in the order a person works: what the selected view is, what to
// do with it, how it looks, what is inside, and last its removal.

import { LinkIcon, Trash2Icon } from "lucide-react"
import type { CanvasRequest } from "../../../core/artifact/canvas-assignment-types.ts"
import { removalProblem } from "../../../core/artifact/canvas-layout.ts"
import type { CanvasElement } from "../../../core/artifact/canvas-source.ts"
import type {
  CanvasDocument,
  CanvasOperation,
  Placement,
} from "../../../core/artifact/canvas-types.ts"
import type { ArtifactManager } from "../ArtifactManage.tsx"
import { CanvasEvidence } from "./CanvasEvidence.tsx"
import { viewLabel } from "./canvas-view.ts"
import {
  AskAbout,
  type AskCanvas,
  IncludeInRequest,
  UseThisVersion,
  VariationButton,
  viewIcon,
} from "./InspectorActions.tsx"
import { AdjustView, VariationEdits } from "./InspectorAdjust.tsx"
import { ElementEditor, ElementList, LayerList } from "./InspectorElements.tsx"
import { InspectorRow } from "./InspectorParts.tsx"

type Props = {
  manager: ArtifactManager
  groupSelection: string[]
  targets: CanvasRequest["targets"]
  attach: () => void
  removeTarget: (index: number) => void
  selectFrame: (frame: Placement) => void
  frame: Placement
  doc: CanvasDocument
  elements: CanvasElement[]
  selected?: string
  busy: boolean
  readOnly: boolean
  choose: (key: string) => void
  send: (op: CanvasOperation) => void
  go: (frame: Placement) => void
  ask?: AskCanvas
}

function kindOf(frame: Placement, doc: CanvasDocument) {
  if (frame.note) return frame.image ? "Reference image" : "Note on the canvas"
  const uses = doc.frames.filter((f) => f.source === frame.source).length
  if (uses > 1) return `Edits affect ${uses} linked views`
  return frame.source === "original" ? "The page as it is" : "A variation of the page"
}

function InspectorHead({ frame, doc }: Pick<Props, "frame" | "doc">) {
  const Icon = viewIcon(frame)
  return (
    <header className="av-inspector-head">
      <h3 title={viewLabel(frame)}>
        <Icon aria-hidden="true" />
        <span>{viewLabel(frame)}</span>
      </h3>
      <p>{kindOf(frame, doc)}</p>
      {frame.note && !frame.image ? <p className="av-note-text">{frame.note}</p> : null}
    </header>
  )
}

function ViewActions({
  revision,
  element,
  ...props
}: Props & { revision: string; element: CanvasElement | undefined }) {
  const { frame, doc, send, ask, readOnly, targets } = props
  const include =
    ask && !readOnly ? (
      <IncludeInRequest
        targets={targets}
        frame={frame.id}
        element={props.selected}
        attach={props.attach}
      />
    ) : null
  const fork = () => send({ kind: "fork", from: frame.id, state: frame.state })
  const variation = !frame.note && frame.source !== "original"
  const adopt =
    variation && !readOnly && revision !== doc.sourceRevision
      ? () => send({ kind: "adopt", frame: frame.id })
      : undefined
  return (
    <section className="av-group" aria-label="Actions">
      {adopt ? <UseThisVersion onClick={adopt} /> : null}
      {ask ? (
        <AskAbout
          frame={frame}
          doc={doc}
          element={element?.text}
          targets={targets}
          ask={ask}
          quiet={adopt !== undefined}
          removeTarget={props.removeTarget}
        />
      ) : null}
      {readOnly || frame.note ? (
        include
      ) : (
        <CanvasEvidence
          key={frame.id + doc.revision + revision}
          manager={props.manager}
          frame={frame}
          revision={revision}
          expected={doc.revision}
          selectedText={element?.text}
          ask={ask}
          beside={<VariationButton onClick={fork} />}
        >
          {include}
          <InspectorRow
            Icon={LinkIcon}
            title="A second view of the same source: an edit changes both"
            onClick={() => send({ kind: "place", from: frame.id, state: frame.state })}
          >
            Duplicate linked view
          </InspectorRow>
        </CanvasEvidence>
      )}
    </section>
  )
}

export function CanvasInspector(props: Props) {
  const { frame, doc, send, selected, readOnly, elements } = props
  const element = elements.find((e) => e.id === selected)
  const variation = doc.variations.find((v) => v.id === frame.source)
  const revision = variation?.revision ?? doc.sourceRevision
  const fixed = removalProblem(doc.frames, frame)
  return (
    <aside aria-label="Inspector" className="av-inspector">
      <InspectorHead frame={frame} doc={doc} />
      <fieldset disabled={props.busy}>
        {element ? (
          <ElementEditor
            key={element.id + element.text}
            element={element}
            frame={frame}
            doc={doc}
            send={send}
            readOnly={readOnly}
            go={props.go}
          />
        ) : null}
        <ViewActions {...props} revision={revision} element={element} />
        {variation && !readOnly ? (
          <VariationEdits variation={variation} frame={frame} send={send} />
        ) : null}
        {readOnly ? null : (
          <AdjustView
            frame={frame}
            pages={doc.pages}
            selection={props.groupSelection}
            send={send}
          />
        )}
        {elements.length || doc.frames.length > 1 ? (
          <section className="av-group av-folds" aria-label="Inside">
            {elements.length ? (
              <ElementList elements={elements} selected={selected} choose={props.choose} />
            ) : null}
            {doc.frames.length > 1 ? (
              <LayerList
                doc={doc}
                frame={frame}
                readOnly={readOnly}
                send={send}
                selectFrame={props.selectFrame}
              />
            ) : null}
          </section>
        ) : null}
        {readOnly ? null : (
          <section className="av-group" aria-label="Remove">
            <InspectorRow
              Icon={Trash2Icon}
              data-danger=""
              disabled={fixed !== null}
              title={fixed ?? undefined}
              onClick={() => send({ kind: "remove", frame: frame.id })}
            >
              Remove view
            </InspectorRow>
          </section>
        )}
      </fieldset>
    </aside>
  )
}
