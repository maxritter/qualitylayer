import { ArrowLeftIcon } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { sameCanvas } from "../../../core/artifact/canvas-assignment.ts"
import type { CanvasRequest } from "../../../core/artifact/canvas-authority.ts"
import type { CanvasScreen } from "../../../core/artifact/canvas-source.ts"
import type {
  CanvasDocument,
  CanvasOperation,
  Placement,
} from "../../../core/artifact/canvas-types.ts"
import { withBridge } from "../../../server/artifact-bridge.ts"
import { artifactCanvas } from "../../api-artifacts.ts"
import { artifactRunFor } from "../../app-runs.ts"
import { LoadingState } from "../../kit/LoadingState.tsx"
import { useOptionalRuns } from "../../run-context.tsx"
import { taskAgentRuns } from "../../runs-api.ts"
import type { ArtifactManager } from "../ArtifactManage.tsx"
import type { ArtifactLayout } from "../ArtifactPageFrame.tsx"
import { CanvasInspector } from "./CanvasInspector.tsx"
import { CanvasNotices } from "./CanvasNotices.tsx"
import { CanvasStage } from "./CanvasStage.tsx"
import { CanvasToolbar } from "./CanvasToolbar.tsx"
import { canvasRequest, withTarget } from "./canvas-request.ts"
import {
  type CanvasView,
  elementsIn,
  openingFrame,
  sameView,
  viewed,
  viewLabel,
} from "./canvas-view.ts"
import { FirstVariation, newVariation } from "./FirstVariation.tsx"
import { PictureCache } from "./picture-cache.ts"
import { transitions } from "./preview-links.ts"
import { ScreenMap } from "./ScreenMap.tsx"
import { useCanvasFollow } from "./use-canvas-follow.ts"
import "./bar.css"
import "./canvas.css"

export type CanvasMode = "design" | "preview" | "map" | "links"
type Props = {
  pages: readonly import("../../../core/artifact/format.ts").ArtifactPageInfo[]
  openSourcePage: (file: string) => void
  manager: ArtifactManager
  html: string
  layout: ArtifactLayout | null
  /** What Focus showed: its state and theme carry over. */
  view: CanvasView
  mode: CanvasMode
  change: (mode: CanvasMode | null) => void
  /** How many variations the page has now, for the switch above. */
  onCount: (count: number) => void
  ask?: (text: string, anchor: DOMRect, canvas?: CanvasRequest) => void
  onPage: (page: string, section?: string) => void
  onTarget: (target: { html: string; section?: string; state?: string; width: number }) => void
}
/** A click landed on a part the page draws itself: a way on, not a failure to reload from. */
const PICK_ELEMENT =
  "Choose the exact element in the inspector or use Feedback to ask for a change."

function allScreens(doc: CanvasDocument, layout: ArtifactLayout | null) {
  const result = doc.screens.slice()
  for (const part of layout?.parts ?? []) {
    if (!result.some((s) => s.id === part.id))
      result.push({ id: part.id, title: part.label, state: part.state, elements: [] })
  }
  for (const state of layout?.states ?? [])
    if (!result.some((s) => s.state === state))
      result.push({ id: "", title: state, state, elements: [] })
  if (result.length > 1 && !result.some((s) => s.id === ""))
    result.unshift({ title: "Full page", id: "", elements: [] })
  if (doc.sourceRevision === "demo" && result.some((s) => s.id === "default"))
    return result.filter((s) => s.id !== "" || s.state)
  return result
}
function remember(id: string) {
  try {
    return window.sessionStorage.getItem(id) ?? "main"
  } catch {
    return "main"
  }
}
function CanvasOpening({
  error,
  back,
  retry,
}: {
  error: string
  back: () => void
  retry: () => void
}) {
  return (
    <div className="av-work av-chrome">
      <div className="av-tools">
        <button type="button" onClick={back}>
          <ArrowLeftIcon aria-hidden="true" />
          Page
        </button>
      </div>
      <LoadingState
        kind="artifact"
        what="Opening the canvas"
        error={error ? new Error(error) : null}
        failedTitle="The canvas didn't open"
        onRetry={retry}
      />
    </div>
  )
}

export function DesignCanvas({
  pages,
  openSourcePage,
  manager,
  html,
  layout,
  view,
  mode,
  change,
  onCount,
  ask,
  onPage,
  onTarget,
}: Props) {
  const {
    file,
    where: { id, scope },
  } = manager
  const address = JSON.stringify(["canvas", scope, id, file])
  const [saved, setDoc] = useState<CanvasDocument>()
  const doc = useMemo(() => (saved ? viewed(saved, view) : undefined), [saved, view])
  const [error, setError] = useState("")
  const [conflict, keepEdit] = useState<Extract<CanvasOperation, { kind: "recover" }>>()
  const [attachments, setAttachments] = useState<CanvasRequest["targets"]>([])
  const [selected, setSelected] = useState(() => [remember(address)])
  const [returnMode, setReturnMode] = useState<"map" | "links">("map")
  const [focus, setFocus] = useState<Placement>()
  const [element, setElement] = useState<string>()
  const [note, setNote] = useState(false)
  const [query, setQuery] = useState("")
  const [wasPreview, setWasPreview] = useState(false)
  const [zoom, setZoom] = useState(0)
  const [busy, setBusy] = useState(false)
  const [attempt, retry] = useState(0)
  const scroll = useRef(0)
  const scaleRef = useRef(1)
  const cache = useRef(new PictureCache())
  const inputs = useRef(new Map<string, Map<string, string>>())
  const count = saved?.variations.length
  useEffect(() => {
    if (count !== undefined) onCount(count)
  }, [count, onCount])
  const active = focus ?? doc?.frames.find((f) => f.id === selected[0]) ?? doc?.frames[0]
  const variation = doc?.variations.find((v) => v.id === active?.source)
  const source = variation ? variation.html : html
  const opening = useRef(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the first opening follows Focus's state
  useEffect(() => {
    if (!doc || !opening.current) return
    opening.current = false
    setSelected(([last = "main"]) => [openingFrame(doc, view, last)])
  }, [doc])
  useEffect(() => {
    let alive = true
    if (attempt > 0) cache.current.clear()
    setError("")
    void artifactCanvas({ id, scope }, file).then(
      (data) => {
        if (alive) setDoc(data)
      },
      (e) => {
        if (alive) setError(e.message)
      },
    )
    return () => {
      alive = false
    }
  }, [id, scope, file, attempt])
  useEffect(() => {
    if (active && !active.note)
      onTarget({ html: source, section: active.section, state: active.state, width: active.width })
  }, [active, source, onTarget])
  function select(f: Placement, multi = false) {
    setFocus(undefined)
    setElement(undefined)
    setSelected((prev) =>
      multi
        ? prev.includes(f.id) && prev.length > 1
          ? prev.filter((k) => k !== f.id)
          : [f.id, ...prev.filter((k) => k !== f.id)]
        : [f.id],
    )
    try {
      window.sessionStorage.setItem(address, f.id)
    } catch {}
  }
  const isMap = mode === "map" || mode === "links"
  const close = () => change(null)
  const runs = useOptionalRuns()?.runs ?? []
  const run =
    scope === "task"
      ? taskAgentRuns(runs, id).find((r) => r.status === "running")
      : artifactRunFor(runs, { scope, id, file })
  const pendingPoint = useRef<AbortController | null>(null)
  const point = run?.canvasPoint
  const follow = useCanvasFollow({
    address: { scope, owner: id, file },
    point,
    recipient: run?.id,
    select: (frame, element) => {
      if (!doc || !point || busy || mode === "preview") return
      pendingPoint.current?.abort()
      const request = new AbortController()
      pendingPoint.current = request
      void artifactCanvas({ scope, id }, file)
        .then((latest) => {
          if (request.signal.aborted) return
          const target = latest.frames.find((f) => f.id === frame)
          if (!target || target.note) return
          const revision =
            target.source === "original"
              ? latest.sourceRevision
              : latest.variations.find((v) => v.id === target.source)?.revision
          if (revision !== point.sourceRevision) return
          if (doc.sourceRevision !== latest.sourceRevision) manager.onChanged(file)
          setDoc(latest)
          select(target)
          setElement(element)
          change("design")
          setZoom(0)
        })
        .catch(() => {
          if (!request.signal.aborted) setError("Refresh the workspace to see the agent’s change.")
        })
    },
  })
  // The page or the agent's work on the canvas moved on: read it again, and leave the view the person has.
  const agentAt = point && sameCanvas(point, { scope, owner: id, file }) ? point.at : 0
  const readAt = useRef({ html, agentAt })
  useEffect(() => {
    if (busy || (readAt.current.html === html && readAt.current.agentAt === agentAt)) return
    readAt.current = { html, agentAt }
    let alive = true
    void artifactCanvas({ scope, id }, file).then(
      (latest) => {
        if (alive) setDoc(latest)
      },
      () => {
        if (alive) setError("Refresh the workspace to see the agent’s change.")
      },
    )
    return () => {
      alive = false
    }
  }, [html, agentAt, busy, scope, id, file])
  useEffect(() => {
    if (!follow.following || busy || mode === "preview") pendingPoint.current?.abort()
  }, [follow.following, busy, mode])
  const recipientKey = run?.status === "running" ? run.id + "-" + run.generation : null
  const priorRecipient = useRef(recipientKey)
  useEffect(() => {
    if (priorRecipient.current !== recipientKey) follow.cancel()
    priorRecipient.current = recipientKey
    return () => pendingPoint.current?.abort()
  }, [recipientKey, follow.cancel])
  if (!doc || !active)
    return <CanvasOpening error={error} back={close} retry={() => retry((i) => i + 1)} />
  const revision = (f: Placement) =>
    doc.variations.find((v) => v.id === f.source)?.revision ?? doc.sourceRevision
  const send = async (op: CanvasOperation) => {
    if (busy || manager.readOnly) return
    const from = "from" in op ? op.from : "frame" in op ? op.frame : active.id
    const origin = doc.frames.find((f) => f.id === from)
    const requestedRevision = revision(origin ?? active)
    setError("")
    setBusy(true)
    try {
      const latest = op.kind === "recover" ? await artifactCanvas({ scope, id }, file) : doc
      const next = await artifactCanvas({ scope, id }, file, {
        ...op,
        expected: latest.revision,
        sourceRevision:
          op.kind === "recover" && origin
            ? origin.source === "original"
              ? latest.sourceRevision
              : latest.variations.find((v) => v.id === origin.source)?.revision
            : requestedRevision,
      })
      setDoc(next)
      if (op.kind === "recover" || op.kind === "edit") keepEdit(undefined)
      if (op.kind === "adopt") {
        // The page shows what changed, with Undo, as after an agent's edit.
        manager.onChanged(file)
        close()
        return
      }
      if (["place", "fork", "note", "recover"].includes(op.kind)) {
        const created = next.frames.at(-1)
        if (created) select(created)
        setZoom(0)
        change("design")
      } else if (!next.frames.some((f) => f.id === active.id) && next.frames[0])
        select(next.frames[0])
      if (next.sourceRevision !== doc.sourceRevision) manager.onChanged(file)
    } catch (e) {
      if (op.kind === "edit") keepEdit({ ...op, kind: "recover", revision: requestedRevision })
      setError(e instanceof Error ? e.message : "Could not save this view.")
    } finally {
      setBusy(false)
    }
  }
  const screens = allScreens(doc, layout)
  const screenList = variation?.screens ?? screens
  const elements = elementsIn(screenList, active)
  const open = (screen: CanvasScreen, f: Placement) => {
    setReturnMode(mode === "links" ? "links" : "map")
    setFocus({ ...f, state: screen.state, section: screen.id })
    setElement(undefined)
    change("preview")
  }
  const go = (f: Placement) => {
    select(f)
    change("preview")
  }
  const readOnly = manager.readOnly
  const onPick = (text: string, key?: string) => {
    setElement(undefined)
    setError("")
    const matches = elements.filter(
      (e) =>
        e.id === key && e.text.trim().replace(/\s+/g, " ") === text.trim().replace(/\s+/g, " "),
    )
    if (matches.length === 1) setElement(matches[0]?.id)
    else setError(PICK_ELEMENT)
  }
  const target = {
    label: viewLabel(active, elements.find((e) => e.id === element)?.text).slice(0, 100),
    frame: active.id,
    source: active.source,
    sourceRevision: revision(active),
    ...(element ? { element } : {}),
  }
  const attach = () => setAttachments((items) => withTarget(items, target))
  const request = ask
    ? (text: string, anchor: DOMRect, base?: Placement) => {
        const start: CanvasRequest["targets"] =
          base && !attachments.some((t) => t.frame === base.id)
            ? [
                {
                  frame: base.id,
                  label: base.name,
                  source: base.source,
                  sourceRevision: revision(base),
                },
              ]
            : []
        const assigned = canvasRequest(
          doc,
          withTarget([...attachments, ...start], target),
          revision,
          { scope, owner: id, file },
        )
        // A canvas to look at takes no assignment: the words name the view, and the agent drafts.
        if (readOnly) ask(text, anchor)
        else if (assigned) ask(text, anchor, assigned)
        else setError("An attached view changed. Remove it and select the current version.")
      }
    : undefined
  const askForVariation = request
    ? (anchor: DOMRect) => request(newVariation(active), anchor, active)
    : undefined
  function back() {
    if (focus) {
      setFocus(undefined)
      change(returnMode)
    } else close()
  }
  const switchMode = (value: CanvasMode) => {
    if (value === mode) return
    if (error === PICK_ELEMENT) setError("")
    setWasPreview(mode === "preview")
    if (focus && value === "design") {
      const existing = doc.frames.find((f) => sameView(f, focus, view.first))
      if (existing || manager.readOnly) select(existing ?? active)
      else {
        void send({
          kind: "place",
          from: focus.id,
          section: focus.section,
          state: focus.state,
        })
        return
      }
    }
    setFocus(undefined)
    change(value)
  }
  const visible = doc.frames.filter((f) => f.page === active.page)
  const preview = mode === "preview" || (isMap && wasPreview)
  return (
    <div className="av-work av-chrome" data-mode={mode}>
      <CanvasToolbar
        {...{
          mode,
          doc,
          active,
          focus,
          follow,
          readOnly,
          zoom,
          scaleRef,
          select,
          setZoom,
          setError,
          note,
          setNote,
          send,
        }}
        running={run?.status === "running"}
        back={back}
        switchMode={switchMode}
        onNew={doc.variations.length && !readOnly && !active.note ? askForVariation : undefined}
      />
      <CanvasNotices
        conflict={conflict?.text}
        busy={busy}
        recover={() => conflict && void send(conflict)}
        discard={() => keepEdit(undefined)}
        error={error}
        reload={error === PICK_ELEMENT ? undefined : () => retry((i) => i + 1)}
        dismiss={() => setError("")}
        noting={note}
        addNote={(text) => {
          void send({ kind: "note", text, page: active.page })
          setNote(false)
        }}
        closeNote={() => setNote(false)}
      />
      {isMap ? (
        <ScreenMap
          refresh={() => retry((n) => n + 1)}
          attempt={attempt}
          pages={pages}
          openSourcePage={openSourcePage}
          {...{ manager, doc, screens, query, setQuery, send, readOnly, scroll, open }}
          links={mode === "links"}
          cache={cache.current}
        />
      ) : null}
      {isMap && !wasPreview ? null : (
        <div className="av-body" hidden={isMap}>
          <CanvasStage
            inputs={inputs.current}
            onPan={follow.cancel}
            scaleRef={scaleRef}
            {...{ active, selected, select, zoom, send, manager, revision, onPick, onPage }}
            routes={transitions(doc, active, elements)}
            navigate={(id) => {
              const target = doc.frames.find((f) => f.id === id)
              if (target) go(target)
            }}
            frames={preview ? [{ ...active, x: 0, y: 0 }] : visible}
            cache={cache.current}
            html={variation ? withBridge(variation.html) : html}
            play={preview}
            first={
              !preview && !readOnly && doc.variations.length === 0 ? (
                <FirstVariation
                  onAsk={askForVariation}
                  onCopy={() => void send({ kind: "fork", from: active.id, state: active.state })}
                />
              ) : undefined
            }
          />
          {!preview ? (
            <CanvasInspector
              key={active.id}
              {...{ manager, doc, send, elements, busy, readOnly, ask: request, go }}
              frame={active}
              attach={attach}
              targets={attachments}
              removeTarget={(index) =>
                setAttachments((items) => items.filter((_, i) => i !== index))
              }
              groupSelection={selected}
              selectFrame={select}
              selected={element}
              choose={setElement}
            />
          ) : null}
        </div>
      )}
    </div>
  )
}
