import { useEffect, useMemo, useRef } from "react"
import { resolveProjectScreen } from "../../core/design/project-components.ts"
import type { ArtifactFidelity, DesignModel, DesignScreen } from "../../core/design/schema.ts"
import { tokenStyle } from "./design-styles.ts"
import { ProjectNode, type RenderOptions } from "./ProjectNode.tsx"

type RenderProps = RenderOptions & {
  model: DesignModel
  screen: DesignScreen
  activeVariantId?: string | null
}

export function DesignRenderer({ model, screen, activeVariantId, ...options }: RenderProps) {
  const root = useRef<HTMLDivElement>(null)
  const { instancePath } = options
  useEffect(() => {
    if (instancePath)
      root.current?.querySelector("[data-focused-instance]")?.scrollIntoView?.({ block: "nearest" })
  }, [instancePath])
  const resolved = useMemo(
    () => resolveProjectScreen(model, screen, activeVariantId),
    [model, screen, activeVariantId],
  )
  return (
    <div
      ref={root}
      className="ql-des-canvas ql-project-components"
      data-testid="design-screen-canvas"
      data-fidelity={options.fidelity}
      data-screen-id={screen.id}
      style={tokenStyle(model)}
    >
      {resolved.masterIssue && (
        <p className="ql-pc-unavailable">Master preview unavailable. {resolved.masterIssue}</p>
      )}
      <ProjectNode
        key={`${screen.id}:${activeVariantId ?? ""}:${options.playHotspots}`}
        part={resolved.root}
        options={options}
      />
      {options.playHotspots &&
        !options.exporting &&
        (screen.hotspots ?? []).map((hotspot) => (
          <button
            key={hotspot.id}
            type="button"
            className="q-btn sm ql-des-hotspot"
            data-testid={`hotspot-${hotspot.id}`}
            onClick={() => {
              if (hotspot.goesTo) options.onNavigate?.(hotspot.goesTo)
            }}
          >
            {hotspot.label ?? `Go to ${hotspot.goesTo?.screenId ?? "screen"}`}
          </button>
        ))}
    </div>
  )
}

export function ProjectComponentPreview({
  model,
  componentId,
  variant,
  state,
  props,
  fidelity = "high",
  playHotspots = true,
}: {
  model: DesignModel
  componentId: string
  variant?: string
  state?: string
  props?: Record<string, unknown>
  fidelity?: ArtifactFidelity
  playHotspots?: boolean
}) {
  const screen = useMemo<DesignScreen>(
    () => ({
      id: "component-preview",
      name: model.components[componentId]?.name ?? componentId,
      root: { id: "preview", componentId, props, variant, state },
    }),
    [model, componentId, variant, state, props],
  )
  return (
    <DesignRenderer
      key={`${componentId}:${variant ?? ""}:${state ?? ""}`}
      model={model}
      screen={screen}
      fidelity={fidelity}
      playHotspots={playHotspots}
    />
  )
}
