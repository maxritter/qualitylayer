// Structured `kind: "design"` Artifact viewer: the artifact viewer's header, one bar with the views
// (Screen, Flow, Components, Checks), the screens and Play, and the view itself on the rest of the
// page. A click on the screen chooses a part and the quick field opens under
// it; Play makes the screen's links work instead.

import {
  BlocksIcon,
  CircleCheckIcon,
  FrameIcon,
  type LucideIcon,
  PlayIcon,
  SearchXIcon,
  TriangleAlertIcon,
  WorkflowIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { checkDesignModel, type DesignFinding } from "../../core/design/checks.ts"
import type { DesignModel } from "../../core/design/schema.ts"
import { defaultProductDesignClient, type ProductDesignClient } from "../api-product.ts"
import { ViewModes } from "../artifact/canvas/BarTools.tsx"
import { LoadingState } from "../kit/LoadingState.tsx"
import { ComponentInspector } from "./ComponentInspector.tsx"
import { DesignBar, type DesignFrame } from "./DesignBar.tsx"
import { DesignChecks } from "./DesignChecks.tsx"
import { ScreenList, ScreenPicker } from "./DesignScreens.tsx"
import { DesignScreenView } from "./DesignScreenView.tsx"
import { useDesignScreens } from "./design-states.ts"
import { type DesignViewTab, flowsFrom, useDesignModel, useDesignPlace } from "./design-view.ts"
import { FlowGraph } from "./FlowGraph.tsx"
import type { DesignPlaces } from "./use-design-selection.ts"
import { useDesignZoom } from "./use-design-zoom.ts"
import "../artifact/canvas/bar.css"
import "./design.css"
import "./design-view.css"
import "./project-components.css"

export type { DesignViewTab }

export type DesignArtifactViewProps = DesignFrame & {
  projectId: string
  artifactName: string
  title: string
  initialModel?: DesignModel
  /** Changes when the design's files do: the model is read again, on the same screen and state. */
  revision?: string | number
  section?: string
  /** Told which place is in view, for the links that name it. */
  onSection?: ((section?: string) => void) | undefined
  client?: ProductDesignClient
  /** Puts the words in the agent panel; resolves true once they wait there. */
  onAskAgent?: (prompt: string) => Promise<boolean> | undefined
  /** Parts chosen on the screen (or + on the States strip): the quick field opens under them. */
  onPlaces?: (places: DesignPlaces | null) => void
}

export function DesignArtifactView(props: DesignArtifactViewProps) {
  const { projectId, artifactName, section, initialModel, revision } = props
  const client = props.client ?? defaultProductDesignClient
  const { model, error, retry } = useDesignModel({
    projectId,
    artifactName,
    initialModel,
    client,
    revision,
  })
  if (!model)
    return (
      <LoadingState
        kind="artifact"
        what={`Opening ${props.title}`}
        error={error === null ? null : new Error(error)}
        failedTitle="This design didn't open"
        onRetry={retry}
        back={props.back}
      />
    )
  return (
    <DesignWorkspace
      key={JSON.stringify([projectId, artifactName, section])}
      {...props}
      model={model}
    />
  )
}

/** The address of what is in view, for the links that name it. */
function shownSection(
  props: { section?: string; missing?: string; tab: DesignViewTab; flowId?: string },
  screen: { id: string } | null,
  variantId: string | null,
) {
  if (props.missing) return props.section
  if (props.tab === "flow") return props.flowId ? `flow:${props.flowId}` : undefined
  if (props.tab !== "screen" || !screen) return undefined
  return `screen:${screen.id}${variantId ? `:${variantId}` : ""}`
}

/** Play and Feedback take turns on the screen: each one brings the screen forward when it starts. */
function useScreenModes(onScreen: boolean, canPoint: boolean, showScreen: () => void) {
  const [playHotspots, setPlayHotspots] = useState(false)
  const [pointing, setPointing] = useState(true)
  const playing = playHotspots && onScreen
  const selecting = canPoint && pointing && !playHotspots && onScreen
  const togglePlay = () => {
    setPlayHotspots(!playing)
    if (!onScreen) showScreen()
  }
  const toggleFeedback = () => {
    setPointing(!selecting)
    if (selecting) return
    setPlayHotspots(false)
    if (!onScreen) showScreen()
  }
  return { playHotspots, playing, selecting, togglePlay, toggleFeedback }
}

function fixPrompt(artifactName: string, finding: DesignFinding): string {
  const fix = finding.suggestedFix ? ` Suggested fix: ${finding.suggestedFix}` : ""
  return `Fix design check finding on ${artifactName} (${finding.rule}): ${finding.message}${fix}`
}

/** Hands a finding to the agent; absent where no agent takes it. */
function fixSender(artifactName: string, onAskAgent: DesignArtifactViewProps["onAskAgent"]) {
  if (!onAskAgent) return undefined
  const send = async (finding: DesignFinding) => {
    if (await onAskAgent(fixPrompt(artifactName, finding)))
      toast.success("Ready in the agent panel")
  }
  return (finding: DesignFinding) => void send(finding)
}

function DesignWorkspace({
  artifactName,
  title,
  model,
  section,
  onSection,
  onAskAgent,
  onPlaces,
  ...frame
}: DesignArtifactViewProps & { model: DesignModel }) {
  const { place, openTab, openScreen } = useDesignPlace(model, section)
  const { tab, variantId, missing } = place
  const { screens, active, base, states, state } = useDesignScreens(
    model,
    place.screenId,
    variantId,
  )
  const report = useMemo(() => checkDesignModel(model), [model])
  const flows = useMemo(() => flowsFrom(model, place.flowId), [model, place.flowId])
  const onScreen = tab === "screen" && !missing
  const { playHotspots, playing, selecting, togglePlay, toggleFeedback } = useScreenModes(
    onScreen,
    onPlaces !== undefined,
    () => openTab("screen"),
  )
  const pickable = onScreen ? base : null
  const { scale, zoom } = useDesignZoom()
  const shownAt = shownSection({ ...place, section }, active, variantId)
  useEffect(() => onSection?.(shownAt), [onSection, shownAt])

  const views: Record<DesignViewTab, () => ReactNode> = {
    screen: () =>
      active && base ? (
        <DesignScreenView
          model={model}
          artifactName={artifactName}
          screen={active}
          base={base}
          variantId={variantId}
          instancePath={place.instancePath}
          states={states}
          state={state}
          playHotspots={playHotspots}
          scale={scale}
          selecting={selecting}
          onState={(entry) => openScreen(entry.screenId, entry.variantId)}
          onNavigate={(link) => openScreen(link.screenId, link.variantId ?? null)}
          onPlaces={onPlaces}
          onAskAgent={onAskAgent}
        />
      ) : (
        <DesignNote Icon={FrameIcon} title="No screens yet" />
      ),
    flow: () => (
      <FlowGraph
        model={flows}
        activeScreenId={active?.id}
        onSelectScreen={(id) => openScreen(id)}
      />
    ),
    components: () => (
      <ComponentInspector
        model={model}
        onOpenScreen={(id, variant, instance) =>
          openScreen(id, variant ?? null, instance?.join("/"))
        }
      />
    ),
    checks: () => (
      <DesignChecks
        report={report}
        onOpenScreen={(id) => openScreen(id)}
        onSendFix={fixSender(artifactName, onAskAgent)}
      />
    ),
  }

  return (
    <div className="ql-des-wrap" data-testid="design-artifact-view">
      <DesignBar
        title={title}
        model={model}
        screens={screens}
        shown={active ? { screen: active, variantId, playHotspots } : undefined}
        zoom={onScreen && active ? zoom : undefined}
        feedback={onPlaces ? { on: selecting, onToggle: toggleFeedback } : undefined}
        frame={frame}
      />
      <DesignTools
        tab={missing ? undefined : tab}
        components={Object.keys(model.components).length}
        findings={report.findings.length}
        playing={playing}
        onTab={openTab}
        onPlay={togglePlay}
      >
        {pickable ? (
          <ScreenPicker screens={screens} current={pickable} onPick={(id) => openScreen(id)} />
        ) : null}
      </DesignTools>
      <div className="ql-des-body">
        {pickable ? (
          <ScreenList screens={screens} current={pickable} onPick={(id) => openScreen(id)} />
        ) : null}
        <div className="ql-des-room" data-tab={tab} data-quick-ask-bounds>
          {missing ? <DesignNote Icon={SearchXIcon} title={missing} /> : views[tab]()}
        </div>
      </div>
    </div>
  )
}

function DesignTools({
  tab,
  components,
  findings,
  playing,
  onTab,
  onPlay,
  children,
}: {
  tab: DesignViewTab | undefined
  components: number
  findings: number
  playing: boolean
  onTab: (tab: DesignViewTab) => void
  onPlay: () => void
  children?: ReactNode
}) {
  return (
    <div className="av-chrome av-bar-room">
      <div className="av-tools">
        <ViewModes<DesignViewTab>
          label="Design view"
          value={tab}
          onChange={onTab}
          modes={[
            { value: "screen", label: "Screen", Icon: FrameIcon },
            { value: "flow", label: "Flow", Icon: WorkflowIcon },
            { value: "components", label: "Components", Icon: BlocksIcon, end: components },
            {
              value: "checks",
              label: "Checks",
              Icon: findings ? TriangleAlertIcon : CircleCheckIcon,
              end: findings || undefined,
            },
          ]}
        />
        {children}
        <span className="av-space" />
        <button
          type="button"
          className="av-outlined"
          aria-pressed={playing}
          data-testid="design-play-toggle"
          title="Play hotspots: the screen's links lead to their screens"
          aria-label="Play hotspots"
          onClick={onPlay}
        >
          <PlayIcon aria-hidden="true" />
          <span className="av-play-word">Play</span>
        </button>
      </div>
    </div>
  )
}

function DesignNote({ Icon, title }: { Icon: LucideIcon; title: string }) {
  return (
    <div className="ql-des-empty">
      <Icon aria-hidden="true" />
      <p role="status">{title}</p>
    </div>
  )
}
