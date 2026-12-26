import { type CSSProperties, type ReactNode, useState } from "react"
import { createPortal } from "react-dom"
import type { WalkScreen } from "../../../core/review/screen-pairs.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { BuiltScreen, DesignedScreen, ScreenImage } from "../../timeline/Walkthrough.tsx"
import type { LoadEvidence } from "../evidence-pictures.ts"
import { roundPairOf, SideBySideCompare } from "./ScreenAnnotator.tsx"

export type ScreenSide = "built" | "designed" | "side-by-side" | "compare"

function SwipeCompare({
  beforeNode,
  afterNode,
  name,
}: {
  beforeNode: ReactNode
  afterNode: ReactNode
  name: string
}) {
  const [pos, setPos] = useState(50)
  return (
    <div className="rvw-swipe" data-testid="screen-swipe">
      <div className="rvw-swipe-stage" style={{ "--swipe-pos": `${pos}%` } as CSSProperties}>
        {afterNode}
        <div className="rvw-swipe-overlay">{beforeNode}</div>
        <span className="rvw-swipe-badge left">Before</span>
        <span className="rvw-swipe-badge right">After</span>
        <div className="rvw-swipe-line" aria-hidden="true" />
      </div>
      <input
        type="range"
        className="rvw-swipe-range"
        min={5}
        max={95}
        value={pos}
        aria-label={`Split between Before and After for ${name}`}
        onChange={(e) => setPos(Number(e.target.value))}
      />
    </div>
  )
}

function SideBySideNodes({
  beforeNode,
  afterNode,
}: {
  beforeNode: ReactNode
  afterNode: ReactNode
}) {
  return (
    <div className="rvw-sbs" data-testid="screen-side-by-side">
      <figure className="rvw-sbs-card m-0">
        <figcaption className="rvw-sbs-head">
          <span>Before</span>
        </figcaption>
        {beforeNode}
      </figure>
      <figure className="rvw-sbs-card m-0">
        <figcaption className="rvw-sbs-head">
          <span>After</span>
        </figcaption>
        {afterNode}
      </figure>
    </div>
  )
}

function renderBuiltScreen(
  screen: WalkScreen,
  name: string,
  loadEvidence: LoadEvidence | undefined,
) {
  if (screen.built) return <ScreenImage src={screen.built} title={`Built ${name}`} />
  if (!loadEvidence) return null
  return (
    <BuiltScreen key={screen.file} screen={screen} load={loadEvidence} title={`Built ${name}`} />
  )
}

function renderSideBySide(
  screen: WalkScreen,
  name: string,
  designedNode: ReactNode,
  builtNode: ReactNode,
) {
  const pair = roundPairOf(screen)
  if (!pair) return <SideBySideNodes beforeNode={designedNode} afterNode={builtNode} />
  const leftLabel = pair.leftLabel === "Designed" ? "Before" : pair.leftLabel
  const rightLabel = pair.rightLabel === "Built" ? "After" : pair.rightLabel
  return (
    <SideBySideCompare
      leftLabel={leftLabel}
      leftSrc={pair.leftSrc}
      rightLabel={rightLabel}
      rightSrc={pair.rightSrc}
      name={name}
    />
  )
}

function renderSwipeNode(src: string | undefined, alt: string, fallback: ReactNode) {
  if (!src) return fallback
  return <img src={src} alt={alt} className="rvw-swipe-img" />
}

export function ScreenPicture({
  screen,
  name,
  side,
  hasBuilt,
  canCompare,
  loadEvidence,
  open,
}: {
  screen: WalkScreen
  name: string
  side: ScreenSide
  hasBuilt: boolean
  canCompare: boolean
  loadEvidence: LoadEvidence | undefined
  open: (() => void) | undefined
}) {
  const designedNode = (
    <DesignedScreen
      screen={screen}
      title={hasBuilt ? `Before ${name}` : name}
      {...(open !== undefined ? { onOpen: open } : {})}
    />
  )
  const builtNode = renderBuiltScreen(screen, name, loadEvidence)
  if (side === "side-by-side") {
    return renderSideBySide(screen, name, designedNode, builtNode)
  }
  if (side === "compare" && canCompare) {
    return (
      <SwipeCompare
        beforeNode={renderSwipeNode(screen.image, `Before ${name}`, designedNode)}
        afterNode={renderSwipeNode(screen.built, `After ${name}`, builtNode)}
        name={name}
      />
    )
  }
  return side === "built" ? builtNode : designedNode
}

export function ScreenVerdictLine({
  verdict,
  refresh,
  below,
}: {
  verdict: string
  refresh: string
  below: HTMLElement | null
}) {
  if (verdict === "" && refresh === "") return null
  const node = (
    <p className="pl-cap" data-testid="screen-verdict">
      {refresh}
      {refresh !== "" && verdict !== "" ? " · " : null}
      {verdict !== "" ? <InlineMarkdown text={verdict} /> : null}
    </p>
  )
  return below === null ? node : createPortal(node, below)
}
