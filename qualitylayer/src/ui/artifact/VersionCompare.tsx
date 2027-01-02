// Two versions in the page's place: side by side, or one over the other with a slider between them. Both
// keep the same section in view; the sections that differ are framed and can be stepped through.

import { ChevronsLeftRightIcon } from "lucide-react"
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import { type Compare, useCompare } from "./use-compare.ts"
import { CompareLine } from "./VersionLine.tsx"
import { useRoom, VersionStage, Waiting } from "./VersionStage.tsx"
import type { Mark, Side } from "./version-places.ts"

function Marks({ marks, scale, at }: { marks: readonly Mark[]; scale: number; at: number }) {
  return marks.map((mark) => {
    const grow = mark.gone ? 0 : 5
    const place = {
      left: mark.x * scale - grow,
      top: mark.y * scale - grow,
      width: mark.w * scale + grow * 2,
      height: mark.gone ? 26 : mark.h * scale + grow * 2,
    }
    return (
      <div
        key={mark.at}
        className="av-mark"
        data-on={mark.at === at}
        data-gone={mark.gone}
        style={place}
      >
        <i>{mark.at + 1}</i>
        {mark.gone ? <em>{mark.words}</em> : null}
      </div>
    )
  })
}

function Knob({ cut, onCut, label }: { cut: number; onCut: (cut: number) => void; label: string }) {
  const keys: Record<string, number> = {
    ...{ ArrowLeft: cut - 2, ArrowRight: cut + 2, PageDown: cut - 10, PageUp: cut + 10 },
    ...{ Home: 3, End: 97 },
  }
  const drag = (event: PointerEvent<HTMLButtonElement>) => {
    const room = event.currentTarget.parentElement?.getBoundingClientRect()
    if (room && event.currentTarget.hasPointerCapture(event.pointerId))
      onCut(((event.clientX - room.left) / room.width) * 100)
  }
  return (
    <button
      type="button"
      className="av-knob"
      role="slider"
      aria-label={label}
      aria-valuemin={3}
      aria-valuemax={97}
      aria-valuenow={Math.round(cut)}
      style={{ left: `${cut}%` }}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={drag}
      onKeyDown={(event: KeyboardEvent) => {
        const next = keys[event.key]
        if (next === undefined) return
        event.preventDefault()
        onCut(next)
      }}
    >
      <span>
        <ChevronsLeftRightIcon size={17} aria-hidden="true" />
      </span>
    </button>
  )
}

const SIDES = ["from", "to"] as const

function Pane({ viewer, compare, side }: { viewer: ArtifactViewer; compare: Compare; side: Side }) {
  const { pages, panes, layouts, width, scale, marks, at } = compare
  const { data, error, reload } = pages[side]
  const version = compare[side]
  const title = version === 0 ? (viewer.versions.base?.label ?? "") : `Version ${version}`
  const layout = layouts[side]
  return (
    <section
      ref={panes[side]}
      className="dg-cvs"
      data-side={side}
      aria-label={title}
      onScroll={() => compare.onScroll(side)}
    >
      {data === null ? (
        <Waiting error={error} retry={reload} close={viewer.versions.close} />
      ) : (
        <VersionStage
          key={version}
          viewer={viewer}
          stage={{
            html: data,
            title,
            width,
            scale,
            layout,
            onLayout: (l) => compare.onLayout(side, l),
          }}
          box={panes[side]}
        >
          <div className="av-marks">
            <Marks marks={marks[side]} scale={scale} at={at} />
          </div>
        </VersionStage>
      )}
    </section>
  )
}

function SideBySide({ viewer, compare }: { viewer: ArtifactViewer; compare: Compare }) {
  return SIDES.map((side) => (
    <div key={side} className="av-pane">
      <h3>
        {viewer.versions.nameOf(compare[side])}
        <span className="av-since">{viewer.versions.timeOf(compare[side])}</span>
      </h3>
      <Pane viewer={viewer} compare={compare} side={side} />
    </div>
  ))
}

function OneOverTheOther({ viewer, compare }: { viewer: ArtifactViewer; compare: Compare }) {
  const [cut, setCut] = useState(50)
  const [from, to] = [viewer.versions.nameOf(compare.from), viewer.versions.nameOf(compare.to)]
  return (
    <>
      {SIDES.map((side) => (
        <div
          key={side}
          className="av-layer"
          style={
            side === "from" ? { clipPath: `inset(0 ${100 - cut}% 0 0)`, zIndex: 2 } : undefined
          }
          data-side={side}
        >
          <Pane viewer={viewer} compare={compare} side={side} />
          <span className="av-vtag">{side === "from" ? from : to}</span>
        </div>
      ))}
      <Knob
        cut={cut}
        onCut={(next) => setCut(Math.min(97, Math.max(3, next)))}
        label={`Move between ${from} and ${to}`}
      />
    </>
  )
}

export function VersionCompare({ viewer }: { viewer: ArtifactViewer }) {
  const body = useRef<HTMLDivElement>(null)
  const compare = useCompare(viewer, useRoom(body))
  const beside = compare.look === "side"
  return (
    <div className="av-view" data-testid="version-compare">
      <CompareLine viewer={viewer} compare={compare} />
      <div ref={body} className={beside ? "av-panes" : "av-slide"}>
        {beside ? (
          <SideBySide viewer={viewer} compare={compare} />
        ) : (
          <OneOverTheOther viewer={viewer} compare={compare} />
        )}
      </div>
    </div>
  )
}
