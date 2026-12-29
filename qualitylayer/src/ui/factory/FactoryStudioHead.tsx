// The header of one factory: back to Factories, its name with the switch to another one, where it
// comes from, and its four views in the second row.
import {
  ArrowLeftIcon,
  CalendarClockIcon,
  FolderGit2Icon,
  FolderTreeIcon,
  HistoryIcon,
  LayersIcon,
  type LucideIcon,
  MonitorIcon,
  PackageIcon,
  TriangleAlertIcon,
  WorkflowIcon,
} from "lucide-react"
import { personalDir } from "../../core/factory/personal-dir.ts"
import type {
  FactoryDiscoveryEntry,
  FactorySpec,
  FactoryTeammateReadiness,
} from "../../factory-contracts.ts"
import type { FactoryStudioTab } from "../hooks-route.ts"
import { PageHead, PageTabs } from "../kit/PageHead.tsx"
import { FactoryActionsMenu } from "./FactoryActionsMenu.tsx"
import {
  blueprintIcon,
  blueprintName,
  PreviewChip,
  StartButton,
  type StartFactory,
  THIS_COMPUTER,
} from "./FactoryCards.tsx"
import { FactoryScopeMenu, type ScopeSection } from "./FactoryScopeMenu.tsx"
import { gitStateLabel } from "./factory-helpers.ts"
import { roleName } from "./factory-words.ts"

const TABS: { id: FactoryStudioTab; label: string; icon: LucideIcon }[] = [
  { id: "blueprint", label: "Blueprint", icon: WorkflowIcon },
  { id: "runs", label: "Runs", icon: HistoryIcon },
  { id: "automations", label: "Automations", icon: CalendarClockIcon },
  { id: "definition", label: "Definition", icon: FolderTreeIcon },
]

type Project = { id: string; name: string }

function switchSections(
  factories: readonly FactoryDiscoveryEntry[],
  drafted: ReadonlySet<string>,
  project: Project | undefined,
): ScopeSection[] {
  const items = (own: boolean, personal = false) =>
    factories
      .filter((entry) => entry.builtIn !== own && Boolean(entry.personal) === personal)
      .map((entry) => ({
        value: entry.id,
        label: entry.name,
        icon: personal ? MonitorIcon : own ? FolderGit2Icon : blueprintIcon(entry.id),
        ...(drafted.has(entry.id)
          ? { sub: "Unsaved changes" }
          : entry.preview
            ? { sub: "Preview" }
            : {}),
      }))
  const own = items(true)
  const mine = items(true, true)
  return [
    ...(own.length > 0 ? [{ head: project?.name ?? "Repository", items: own }] : []),
    ...(mine.length > 0 ? [{ head: THIS_COMPUTER, items: mine }] : []),
    { head: "Built-in", items: items(false) },
  ]
}

function Source({ spec, readiness }: { spec: FactorySpec; readiness: FactoryTeammateReadiness }) {
  const { overall } = readiness.gitVisibility
  const [Icon, words] = spec.builtIn
    ? ([PackageIcon, "Built-in"] as const)
    : personalDir(spec.relDir)
      ? ([MonitorIcon, THIS_COMPUTER] as const)
      : spec.extendsRef
        ? ([LayersIcon, `Builds on ${roleName(spec.extendsRef)}`] as const)
        : ([FolderGit2Icon, gitStateLabel(overall)] as const)
  const ignored = !spec.builtIn && overall === "ignored"
  return (
    <span className="fac-origin">
      {ignored ? (
        <TriangleAlertIcon size={13} aria-hidden="true" />
      ) : (
        <Icon size={13} aria-hidden="true" />
      )}
      {ignored ? gitStateLabel(overall) : words}
    </span>
  )
}

export function FactoryStudioHead({
  factoryId,
  missing = false,
  factories,
  drafted,
  spec,
  readiness,
  project,
  tab,
  onTab,
  onBack,
  onSelect,
  onNewFactory,
  onEject,
  onNewTask,
}: {
  factoryId: string
  /** No factory has this ID: there is a way to another one and back, and nothing to open. */
  missing?: boolean
  factories: readonly FactoryDiscoveryEntry[]
  drafted: ReadonlySet<string>
  spec: FactorySpec | null
  readiness: FactoryTeammateReadiness | null
  project: Project | undefined
  tab: FactoryStudioTab
  onTab: (tab: FactoryStudioTab) => void
  onBack: () => void
  onSelect: (factoryId: string) => void
  onNewFactory: () => void
  /** A factory that builds on another one can stand on its own instead. */
  onEject?: () => void
  onNewTask?: StartFactory
}) {
  const entry = factories.find((each) => each.id === factoryId)
  const name = entry?.name || spec?.name || roleName(blueprintName(factoryId))
  return (
    <PageHead
      title={missing ? "Factory not found" : name}
      back={
        <button type="button" className="q-btn sm quiet fac-back" onClick={onBack}>
          <ArrowLeftIcon size={15} aria-hidden="true" /> Factories
        </button>
      }
      lead={
        <>
          <FactoryScopeMenu
            label="Switch factory"
            value={factoryId}
            sections={switchSections(factories, drafted, project)}
            onChange={onSelect}
            testId="factory-switch"
            compact
          />
          {spec && readiness ? <Source spec={spec} readiness={readiness} /> : null}
          {drafted.has(factoryId) ? <span className="fac-kind">Unsaved</span> : null}
          {entry?.preview ? <PreviewChip title={entry.preview} /> : null}
        </>
      }
      actions={
        <>
          {onNewTask && entry?.valid ? (
            <StartButton
              factory={{ ...entry, name }}
              {...(project ? { projectId: project.id } : {})}
              className="primary"
              onNewTask={onNewTask}
            />
          ) : null}
          <FactoryActionsMenu onNewFactory={onNewFactory} {...(onEject ? { onEject } : {})} />
        </>
      }
      tabs={
        missing ? null : (
          <PageTabs label="Factory views" tabs={TABS} active={tab} onSelect={onTab} sections />
        )
      }
    />
  )
}
