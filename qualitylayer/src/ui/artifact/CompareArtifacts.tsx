// Visual comparison for a task's draft vs its base artifact:
// Before / Split / Side-by-Side / After modes with interactive split slider and click-to-pin inline comments.

import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { Api } from "../api.ts"
import { DEFAULT_WIDTH } from "./ArtifactPage.tsx"
import { type ArtifactLayout, ArtifactPageFrame } from "./ArtifactPageFrame.tsx"
import { useArtifactTheme } from "./artifact-page-hooks.ts"
import {
  type CompareMode,
  type ComparePin,
  ComparePinTray,
  CompareToolbar,
  PinOverlay,
} from "./CompareArtifactsParts.tsx"
import "./task-lasting.css"

/** One page of either side: its name in the artifact, its title and the file the artifact routes know it by. */
export type ComparePage = { page: string; title: string; file: string }

export type CompareSides = {
  api: Pick<Api, "artifactPage">
  /** The task whose draft it is, and the project the lasting artifact belongs to. */
  task: { id: string }
  project: string
  /** The lasting artifact. */
  artifact: { name: string; title: string; pages: ComparePage[] }
  /** The task's draft; its pages carry the names they will have in the artifact. */
  draft: { name: string; title: string; pages: ComparePage[] }
  /** The page to open on. */
  page?: string
  /** False where a note on the comparison has nobody to go to. */
  pinning?: false
}

const HEIGHT = 480

function useSideHtml(load: (() => Promise<string>) | null) {
  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A side is drawn again for another page (its `key`), so it reads its page once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per mount
  useEffect(() => {
    if (load === null) return
    let live = true
    load().then(
      (text) => live && setHtml(text),
      (cause: Error) => live && setError(cause.message),
    )
    return () => {
      live = false
    }
  }, [])
  return { html, error }
}

function useElementWidth(box: React.RefObject<HTMLDivElement | null>): number {
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (el === null) return
    const measure = () => setRoom(el.clientWidth)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const watcher = new ResizeObserver(measure)
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [box])
  return room
}

function Side({
  label,
  testid,
  load,
  title,
  empty,
  onPage,
  armed,
  pins,
  onDropPin,
}: {
  label: string
  testid: string
  load: (() => Promise<string>) | null
  title: string
  empty: string
  onPage: (page: string) => void
  armed: boolean
  pins: readonly ComparePin[]
  onDropPin: (x: number, y: number) => void
}) {
  const { html, error } = useSideHtml(load)
  const [theme] = useArtifactTheme()
  const [layout, setLayout] = useState<ArtifactLayout | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const room = useElementWidth(box)
  const width = Math.max(DEFAULT_WIDTH, layout?.width ?? 0)
  const scale = room > 0 ? Math.min(1, room / width) : 0.5
  return (
    <section className="cmp-side" aria-label={label} data-testid={testid}>
      <h3 className="cmp-label">{label}</h3>
      <div ref={box} className="cmp-shot" style={{ height: HEIGHT }}>
        {error !== null ? (
          <p className="cmp-empty" role="alert">
            {error}
          </p>
        ) : load === null ? (
          <p className="cmp-empty">{empty}</p>
        ) : html === null ? (
          <p className="cmp-empty" role="status">
            Loading…
          </p>
        ) : (
          <ArtifactPageFrame
            html={html}
            title={title}
            width={width}
            height={Math.ceil(HEIGHT / scale)}
            scale={scale}
            theme={theme}
            onLayout={setLayout}
            onPage={onPage}
            className="cmp-frame"
          />
        )}
        <PinOverlay armed={armed} pins={pins} onDrop={onDropPin} />
      </div>
    </section>
  )
}

function SplitStage({
  beforeLoad,
  afterLoad,
  beforeTitle,
  afterTitle,
  onPage,
  armed,
  pins,
  onDropPin,
}: {
  beforeLoad: (() => Promise<string>) | null
  afterLoad: (() => Promise<string>) | null
  beforeTitle: string
  afterTitle: string
  onPage: (page: string) => void
  armed: boolean
  pins: readonly ComparePin[]
  onDropPin: (x: number, y: number) => void
}) {
  const before = useSideHtml(beforeLoad)
  const after = useSideHtml(afterLoad)
  const [theme] = useArtifactTheme()
  const [split, setSplit] = useState(50)
  const [layout, setLayout] = useState<ArtifactLayout | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const room = useElementWidth(box)
  const width = Math.max(DEFAULT_WIDTH, layout?.width ?? 0)
  const scale = room > 0 ? Math.min(1, room / width) : 0.5
  const frameHeight = Math.ceil(HEIGHT / scale)

  return (
    <section className="cmp-side" aria-label="Split comparison" data-testid="compare-split">
      <div
        ref={box}
        className="cmp-shot cmp-split-stage"
        style={{ height: HEIGHT, "--cmp-split": `${split}%` } as CSSProperties}
      >
        {after.html !== null ? (
          <ArtifactPageFrame
            html={after.html}
            title={afterTitle}
            width={width}
            height={frameHeight}
            scale={scale}
            theme={theme}
            onLayout={setLayout}
            onPage={onPage}
            className="cmp-frame"
          />
        ) : (
          <p className="cmp-empty">{after.error ?? "Loading After…"}</p>
        )}
        {before.html !== null ? (
          <div className="cmp-split-overlay">
            <ArtifactPageFrame
              html={before.html}
              title={beforeTitle}
              width={width}
              height={frameHeight}
              scale={scale}
              theme={theme}
              onPage={onPage}
              className="cmp-frame"
            />
          </div>
        ) : null}
        <span className="cmp-split-tag left">Before</span>
        <span className="cmp-split-tag right">After</span>
        <div className="cmp-split-line" aria-hidden="true" />
        <PinOverlay armed={armed} pins={pins} onDrop={onDropPin} />
      </div>
      <input
        type="range"
        className="cmp-split-range"
        min={5}
        max={95}
        value={split}
        aria-label="Drag to split Before and After"
        onChange={(e) => setSplit(Number(e.target.value))}
      />
    </section>
  )
}

function ComparePageTabs({
  pages,
  artifactPages,
  current,
  onSelect,
}: {
  pages: readonly ComparePage[]
  artifactPages: readonly ComparePage[]
  current: string
  onSelect: (page: string) => void
}) {
  if (pages.length <= 1) return null
  return (
    <div className="cmp-tabs" role="tablist" aria-label="Pages">
      {pages.map((each) => (
        <button
          key={each.page}
          type="button"
          role="tab"
          aria-selected={each.page === current}
          className="cmp-tab"
          onClick={() => onSelect(each.page)}
        >
          {each.title}
          {artifactPages.some((other) => other.page === each.page) ? null : (
            <span className="cmp-new">new</span>
          )}
        </button>
      ))}
    </div>
  )
}

export function CompareView({ api, task, project, artifact, draft, page, pinning }: CompareSides) {
  const pages = draft.pages
  const [current, setCurrent] = useState(
    pages.find((each) => each.page === page)?.page ?? pages[0]?.page ?? "",
  )
  const [mode, setMode] = useState<CompareMode>("side-by-side")
  const [pinArmed, setPinArmed] = useState(false)
  const [pins, setPins] = useState<ComparePin[]>([])
  const [pendingPin, setPendingPin] = useState<{
    side: ComparePin["side"]
    x: number
    y: number
  } | null>(null)
  const [draftNote, setDraftNote] = useState("")

  const mine = pages.find((each) => each.page === current)
  const theirs = artifact.pages.find((each) => each.page === current)
  const open = (name: string) => {
    if (pages.some((each) => each.page === name)) setCurrent(name)
  }
  const beforeLoad = theirs
    ? () => api.artifactPage({ scope: "project", id: project }, theirs.file)
    : null
  const afterLoad = mine ? () => api.artifactPage({ scope: "task", id: task.id }, mine.file) : null
  const commitPin = () => {
    if (!pendingPin || draftNote.trim() === "") return
    setPins((prev) => [...prev, { id: prev.length + 1, ...pendingPin, note: draftNote.trim() }])
    setPendingPin(null)
    setDraftNote("")
  }

  return (
    <div className="cmp" data-testid="compare" data-compare-mode={mode}>
      <CompareToolbar
        mode={mode}
        pinArmed={pinArmed}
        pinCount={pins.length}
        onMode={setMode}
        onTogglePin={pinning === false ? undefined : () => setPinArmed((on) => !on)}
      />
      <ComparePageTabs
        pages={pages}
        artifactPages={artifact.pages}
        current={current}
        onSelect={setCurrent}
      />
      {mode === "split" ? (
        <SplitStage
          key={`split:${current}`}
          beforeLoad={beforeLoad}
          afterLoad={afterLoad}
          beforeTitle={`${artifact.title}, ${theirs?.title ?? current}`}
          afterTitle={`${draft.title}, ${mine?.title ?? current}`}
          onPage={open}
          armed={pinArmed}
          pins={pins.filter((p) => p.side === "split")}
          onDropPin={(x, y) => setPendingPin({ side: "split", x, y })}
        />
      ) : (
        <div className={mode === "side-by-side" ? "cmp-cols" : "cmp-single"}>
          {[
            ...(mode !== "after"
              ? [
                  {
                    side: "before" as const,
                    key: `lasting:${current}`,
                    label: "Before",
                    testid: "compare-lasting",
                    title: `${artifact.title}, ${theirs?.title ?? current}`,
                    load: beforeLoad,
                    empty: "New page in this draft.",
                  },
                ]
              : []),
            ...(mode !== "before"
              ? [
                  {
                    side: "after" as const,
                    key: `draft:${current}`,
                    label: "After",
                    testid: "compare-draft",
                    title: `${draft.title}, ${mine?.title ?? current}`,
                    load: afterLoad,
                    empty: "Not present in draft.",
                  },
                ]
              : []),
          ].map((pane) => (
            <Side
              key={pane.key}
              label={pane.label}
              testid={pane.testid}
              title={pane.title}
              load={pane.load}
              empty={pane.empty}
              onPage={open}
              armed={pinArmed}
              pins={pins.filter((p) => p.side === pane.side)}
              onDropPin={(x, y) => setPendingPin({ side: pane.side, x, y })}
            />
          ))}
        </div>
      )}
      <ComparePinTray
        pins={pins}
        pendingPin={pendingPin}
        draftNote={draftNote}
        onDraftNote={setDraftNote}
        onCommit={commitPin}
        onCancel={() => setPendingPin(null)}
        onRemove={(id) => setPins((prev) => prev.filter((item) => item.id !== id))}
      />
    </div>
  )
}

export function CompareDialog({
  sides,
  onClose,
}: {
  sides: CompareSides | null
  onClose: () => void
}) {
  return (
    <Dialog open={sides !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      {sides !== null ? (
        <DialogContent
          className="cmp-dialog sm:max-w-[min(1240px,calc(100vw-2rem))]"
          data-testid="compare-dialog"
        >
          <DialogHeader>
            <DialogTitle>
              {sides.artifact.title} → {sides.draft.title}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Visual comparison of Before and After screens with pin annotations.
            </DialogDescription>
          </DialogHeader>
          <CompareView {...sides} />
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
