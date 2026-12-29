import {
  BookOpenIcon,
  Columns2Icon,
  HammerIcon,
  HomeIcon,
  type LucideIcon,
  MonitorIcon,
  PencilRulerIcon,
  SettingsIcon,
  SplitSquareHorizontalIcon,
} from "lucide-react"
import { type ReactNode, useContext, useState } from "react"
import { createPortal } from "react-dom"
import { titleOfName } from "../../../core/artifact/format.ts"
import type { WalkScreen } from "../../../core/review/screen-pairs.ts"
import { useArtifactTitleLookup } from "../../artifact/ArtifactPreview.tsx"
import { frozenPlanReference } from "../../artifact/artifact-preview-still.ts"
import { useActionSlot } from "../../kit/action-slot.ts"
import { FigureBelow, GalleryTabs } from "../../step-page/kit/GalleryTabs.tsx"
import { artifactReferenceForScreen, leadScreens } from "../../timeline/Walkthrough.tsx"
import type { LoadEvidence } from "../evidence-pictures.ts"
import { BuiltScreenAnnotator, roundPairOf } from "./ScreenAnnotator.tsx"
import { resolveScreenSide, ScreenActionsBar, screenOpenAction } from "./ScreenAnnotatorTray.tsx"
import { ScreenPicture, type ScreenSide, ScreenVerdictLine } from "./ScreenCompareViews.tsx"

const icon = (Icon: LucideIcon) => <Icon className="size-[13px]" aria-hidden="true" />

/** "approve-menu" → "Approve menu", "dlq-replay-ui" → "DLQ replay UI": acronym-aware tab fallback. */
const nameOf = (key: string): string => {
  // A screen named by its artifact page ("settings/automations.html#automations-list") is called
  // by its section, or by the page when it names none: never by the path.
  const section = key.includes("#") ? key.slice(key.lastIndexOf("#") + 1) : ""
  const page = (key.split("#")[0] ?? key).split("/").filter(Boolean).pop() ?? key
  return titleOfName(section !== "" ? section : page)
}

/** The tab's icon by what the screen is, as the Plan's Interface picks it. */
const screenIcon = (name: string): LucideIcon => {
  if (/setting/i.test(name)) return SettingsIcon
  if (/first|start|home/i.test(name)) return HomeIcon
  if (/guide|doc|readme/i.test(name)) return BookOpenIcon
  return MonitorIcon
}

type SideOption = { id: ScreenSide; label: string; icon: ReactNode }

const SIDES: SideOption[] = [
  { id: "designed", label: "Before", icon: <PencilRulerIcon aria-hidden="true" /> },
  { id: "built", label: "After", icon: <HammerIcon aria-hidden="true" /> },
]

const SIDES_SIDE_BY_SIDE: SideOption[] = [
  { id: "designed", label: "Before", icon: <PencilRulerIcon aria-hidden="true" /> },
  { id: "side-by-side", label: "Side-by-Side", icon: <Columns2Icon aria-hidden="true" /> },
  { id: "built", label: "After", icon: <HammerIcon aria-hidden="true" /> },
]

const SIDES_COMPARE: SideOption[] = [
  { id: "designed", label: "Before", icon: <PencilRulerIcon aria-hidden="true" /> },
  { id: "compare", label: "Split", icon: <SplitSquareHorizontalIcon aria-hidden="true" /> },
  { id: "side-by-side", label: "Side-by-Side", icon: <Columns2Icon aria-hidden="true" /> },
  { id: "built", label: "After", icon: <HammerIcon aria-hidden="true" /> },
]

function pickSideOptions(canCompare: boolean, canSideBySide: boolean): SideOption[] {
  if (canCompare) return SIDES_COMPARE
  return canSideBySide ? SIDES_SIDE_BY_SIDE : SIDES
}

function renderSlotActions(actions: ReactNode, slot: ReturnType<typeof useActionSlot>): ReactNode {
  if (actions === null) return null
  if (slot === null) return actions
  return slot.shown && slot.element !== null ? createPortal(actions, slot.element) : null
}

function screenCapabilities(screen: WalkScreen, loadEvidence: LoadEvidence | undefined) {
  const hasBuilt =
    screen.outcome === "captured" &&
    (Boolean(screen.built) || (Boolean(screen.file) && loadEvidence !== undefined))
  const canCompare = hasBuilt
  const canSideBySide = hasBuilt || roundPairOf(screen) !== null
  const verdict = screen.verdict.trim() === "No comparison recorded." ? "" : screen.verdict.trim()
  const refresh = screen.stale ? `needs refresh · ${screen.staleReason ?? "the build changed"}` : ""
  return { hasBuilt, canCompare, canSideBySide, verdict, refresh }
}

function ScreenPanel({
  screen,
  name,
  loadEvidence,
  onOpen,
  taskId,
  onReload,
}: {
  screen: WalkScreen
  name: string
  loadEvidence: LoadEvidence | undefined
  onOpen: ((artifact: string) => void) | undefined
  taskId?: string | undefined
  onReload?: (() => void) | undefined
}) {
  const slot = useActionSlot()
  const below = useContext(FigureBelow)
  const [side, setSide] = useState<ScreenSide>("built")
  const [annotating, setAnnotating] = useState(false)
  const { hasBuilt, canCompare, canSideBySide, verdict, refresh } = screenCapabilities(
    screen,
    loadEvidence,
  )
  const effectiveSide = resolveScreenSide(hasBuilt, canSideBySide, canCompare, side)
  const built = effectiveSide === "built"
  const reference = artifactReferenceForScreen(screen.key)
  const frozen = reference && frozenPlanReference(reference)
  const open = screenOpenAction(screen, onOpen)
  const actions = hasBuilt ? (
    <ScreenActionsBar
      name={name}
      effectiveSide={effectiveSide}
      sideOptions={pickSideOptions(canCompare, canSideBySide)}
      built={built}
      taskId={taskId}
      annotating={annotating}
      open={open}
      onSide={setSide}
      onToggleAnnotate={() => setAnnotating((on) => !on)}
    />
  ) : null
  const picture = (
    <ScreenPicture
      screen={screen}
      name={name}
      side={effectiveSide}
      hasBuilt={hasBuilt}
      canCompare={canCompare}
      loadEvidence={loadEvidence}
      open={open}
    />
  )
  return (
    <div className="rvw-shot" data-testid="screen-compare" data-side={effectiveSide}>
      {renderSlotActions(actions, slot)}
      {taskId ? (
        <BuiltScreenAnnotator
          visible={built}
          capture={JSON.stringify([
            screen.key,
            screen.file,
            screen.width,
            screen.height,
            screen.theme,
            screen.run,
          ])}
          taskId={taskId}
          screenName={name}
          correctionContext={
            frozen ? [screen.step, reference].filter(Boolean).join(" · ") : undefined
          }
          armed={annotating}
          round={screen.rounds?.at(-1)?.round}
          onSubmitted={onReload}
        >
          {picture}
        </BuiltScreenAnnotator>
      ) : (
        picture
      )}
      {built ? <ScreenVerdictLine verdict={verdict} refresh={refresh} below={below} /> : null}
    </div>
  )
}

/**
 * Screens as the Plan's Interface draws them: one tab per screen led by its icon, the row ending in
 * the shown screen's actions. Every recorded size and theme keeps its own tab; each surface's
 * preferred capture stands first.
 */
export function ScreenTabs({
  screens,
  loadEvidence,
  onOpen,
  taskId,
  onReload,
}: {
  screens: readonly WalkScreen[]
  loadEvidence: LoadEvidence | undefined
  /** Open a designed artifact in the App, where the page can (the live Review). */
  onOpen?: ((artifact: string) => void) | undefined
  taskId?: string | undefined
  onReload?: (() => void) | undefined
}) {
  const titleLookup = useArtifactTitleLookup()
  const leads = leadScreens(screens, loadEvidence)
  if (leads.length === 0) return null
  const captures = leads.flatMap(({ key, lead }) => [
    lead,
    ...screens.filter((screen) => screen.key === key && screen !== lead),
  ])
  return (
    <GalleryTabs
      named
      label="Interface"
      tabs={captures.map((lead) => {
        const name = titleLookup(lead.key) ?? nameOf(lead.key)
        return {
          id: encodeURIComponent(
            `${lead.key}:${lead.width}:${lead.height ?? ""}:${lead.theme}:${lead.run ?? ""}:${lead.file ?? ""}`,
          ),
          icon: icon(screenIcon(name)),
          label:
            screens.filter((screen) => screen.key === lead.key).length > 1
              ? `${name} · ${lead.width} · ${lead.theme}`
              : name,
          panel: (
            <ScreenPanel
              screen={lead}
              name={name}
              loadEvidence={loadEvidence}
              onOpen={onOpen}
              taskId={taskId}
              onReload={onReload}
            />
          ),
        }
      })}
    />
  )
}
