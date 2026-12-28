// What of the open factory is on the page: the tab, the drawing's mode, the stage in focus and the
// window above it.
import { useState } from "react"
import { STANDARD_FACTORY_ID } from "../../../factory-contracts.ts"
import type { FactoryStudioTab } from "../../hooks-route.ts"
import { useStoredWidth } from "../../Resizer.tsx"
import type { BlueprintMode } from "../FactoryBlueprint.tsx"
import type { StudioProps } from "./studio-props.ts"
import { useFactoryReset } from "./use-factory-reset.ts"

export function useStudioView(
  { nav, navigate }: Pick<StudioProps, "nav" | "navigate">,
  factoryId: string,
) {
  const tab: FactoryStudioTab = nav.tab ?? "blueprint"
  const [mode, setMode] = useState<BlueprintMode>("visual")
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null)
  const [highlightedStageId, setHighlightedStageId] = useState<string | null>(null)
  const [runsStageId, setRunsStageId] = useState<string | null>(null)
  const [authorOpen, setAuthorOpen] = useState(false)
  const panelWidth = useStoredWidth("qualitylayer-factory-config-width", 420, 320, 560)

  // Standard's stages are the same for every repository: another one keeps the open stage.
  const project = factoryId === STANDARD_FACTORY_ID ? "" : (nav.project ?? "")
  useFactoryReset({ projectId: project, factoryId }, () => {
    setSelectedStageId(null)
    setHighlightedStageId(null)
    setRunsStageId(null)
  })

  const setTab = (next: FactoryStudioTab) => navigate({ ...nav, factoryId, tab: next }, true)

  return {
    tab,
    setTab,
    showBlueprint: () => {
      if (tab !== "blueprint") setTab("blueprint")
    },
    mode,
    setMode,
    selectedStageId,
    setSelectedStageId,
    highlightedStageId,
    setHighlightedStageId,
    runsStageId,
    setRunsStageId,
    authorOpen,
    setAuthorOpen,
    panelWidth,
  }
}
