// One screen of a design on the viewer's canvas: its States strip and Detail on the artboard's top
// edge, the screen drawn to fill the room, and the marks of the parts chosen on it.

import { useRef } from "react"
import type {
  ArtifactFidelity,
  DesignModel,
  DesignScreen,
  ScreenPartLink,
} from "../../core/design/schema.ts"
import { ArtifactStates } from "../artifact/ArtifactStates.tsx"
import { DesignMarks } from "./DesignMarks.tsx"
import { DesignRenderer } from "./DesignRenderer.tsx"
import type { StateEntry } from "./design-states.ts"
import { type DesignPlaces, useDesignSelection } from "./use-design-selection.ts"

export function DesignScreenView({
  model,
  artifactName,
  screen,
  base,
  variantId,
  instancePath,
  states,
  state,
  fidelity,
  playHotspots,
  selecting,
  onFidelity,
  onState,
  onNavigate,
  onPlaces,
  onAskAgent,
}: {
  model: DesignModel
  artifactName: string
  screen: DesignScreen
  /** The screen `screen` is a state of, or itself. */
  base: DesignScreen
  variantId: string | null
  instancePath?: string
  states: readonly StateEntry[]
  state: string
  fidelity: ArtifactFidelity
  playHotspots: boolean
  /** A click chooses the part it lands on. */
  selecting: boolean
  onFidelity: (next: ArtifactFidelity) => void
  onState: (entry: StateEntry) => void
  onNavigate: (link: ScreenPartLink) => void
  onPlaces?: (places: DesignPlaces | null) => void
  onAskAgent?: (prompt: string) => void
}) {
  const canvas = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const variant = screen.variants?.find((v) => v.id === variantId)?.name
  const label = variant ? `${screen.name} · ${variant}` : screen.name
  const section = `screen:${screen.id}${variantId ? `:${variantId}` : ""}`
  const names = states.map((entry) => entry.name)
  const marks = useDesignSelection({
    canvas,
    model,
    screenLabel: label,
    masterLabel: screen.masterId ? model.screens[screen.masterId]?.name : undefined,
    section,
    resetKey: `${section}|${fidelity}|${playHotspots}|${selecting}`,
    enabled: selecting,
    onChange: (places) => onPlaces?.(places),
  })
  /** + on the States strip: the field opens under it, ready to ask for another state. */
  const askForState = () => {
    if (!onPlaces) {
      onAskAgent?.(`Add a state to ${artifactName} / ${screen.name}: `)
      return
    }
    const add = strip.current?.querySelector(".as-add")?.getBoundingClientRect()
    if (!add) return
    const name = `States · ${names.join(", ")}`
    onPlaces({
      id: `state-${Date.now()}`,
      section,
      places: [
        {
          nodeId: "",
          name,
          path: [label, name],
          quote: state,
          box: { x: 0, y: 0, width: 0, height: 0 },
          rect: { x: add.left, y: add.top, width: add.width, height: add.height },
        },
      ],
      clear: () => onPlaces(null),
      prefill: "Add a state: ",
    })
  }
  return (
    <div className="ql-des-board">
      <div ref={strip}>
        <ArtifactStates
          label={`Variants of ${base.name}`}
          states={names}
          value={state}
          onChange={(name) => {
            const entry = states.find((each) => each.name === name)
            if (entry) onState(entry)
          }}
          onAdd={onPlaces || onAskAgent ? askForState : undefined}
          detail={{ value: fidelity, onChange: onFidelity }}
        />
      </div>
      <div className="ql-des-screen">
        <div ref={canvas} className={selecting ? "ql-des-pick" : undefined}>
          <DesignRenderer
            model={model}
            screen={screen}
            fidelity={fidelity}
            playHotspots={playHotspots}
            activeVariantId={variantId}
            instancePath={instancePath}
            onNavigate={onNavigate}
            onSelectNode={
              onPlaces
                ? undefined
                : (nodeId, part) =>
                    onAskAgent?.(
                      `Design annotation on ${artifactName} / ${screen.name} [${nodeId}] (${part}): `,
                    )
            }
          />
        </div>
        <DesignMarks marks={marks} />
      </div>
    </div>
  )
}
