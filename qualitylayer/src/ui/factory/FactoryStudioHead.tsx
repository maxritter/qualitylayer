// The header of one factory: back to Factories, its name with the switch to another one, where it
// comes from, and its four views in the second row beside whose defaults they show.
import {
  ArrowLeftIcon,
  BotIcon,
  CalendarClockIcon,
  CopyIcon,
  FolderGit2Icon,
  FolderTreeIcon,
  HistoryIcon,
  LayersIcon,
  type LucideIcon,
  PackageIcon,
  TriangleAlertIcon,
  WorkflowIcon,
} from "lucide-react"
import {
  type FactoryDiscoveryEntry,
  type FactorySpec,
  type FactoryTeammateReadiness,
  STANDARD_FACTORY_ID,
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
  const items = (own: boolean) =>
    factories
      .filter((entry) => entry.builtIn !== own)
      .map((entry) => ({
        value: entry.id,
        label: entry.name,
        icon: own ? FolderGit2Icon : blueprintIcon(entry.id),
        ...(drafted.has(entry.id)
          ? { sub: "Unsaved changes" }
          : entry.preview
            ? { sub: "Preview" }
            : {}),
      }))
  const own = items(true)
  return [
    ...(own.length > 0 ? [{ head: project?.name ?? "Repository", items: own }] : []),
    { head: "Built-in", items: items(false) },
  ]
}

function Source({ spec, readiness }: { spec: FactorySpec; readiness: FactoryTeammateReadiness }) {
  const { overall } = readiness.gitVisibility
  const [Icon, words] = spec.builtIn
    ? ([PackageIcon, "Built-in"] as const)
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

/** Whose defaults Standard shows: mine, or one repository's. */
export function defaultsSections(
  projects: readonly Project[],
  defaultFor: (projectId: string) => string,
): ScopeSection[] {
  const mine = { value: "", label: "My defaults", sub: "Every repository", icon: PackageIcon }
  if (projects.length === 0) return [{ items: [mine] }]
  return [
    { items: [mine] },
    {
      head: "Only in one repository",
      items: projects.map((p) => {
        const id = defaultFor(p.id)
        return {
          value: p.id,
          label: p.name,
          repository: true,
          sub: `Uses ${id === STANDARD_FACTORY_ID ? "Standard" : roleName(id)}`,
        }
      }),
    },
  ]
}

export function FactoryStudioHead({
  factoryId,
  factories,
  drafted,
  spec,
  readiness,
  project,
  projects,
  defaultFor,
  checkoutId,
  tab,
  onTab,
  onBack,
  onSelect,
  onDefaultsFor,
  onNewFactory,
  onCopy,
  onAsk,
  onNewTask,
}: {
  factoryId: string
  factories: readonly FactoryDiscoveryEntry[]
  drafted: ReadonlySet<string>
  spec: FactorySpec | null
  readiness: FactoryTeammateReadiness | null
  project: Project | undefined
  projects: readonly Project[]
  defaultFor: (projectId: string) => string
  checkoutId?: string
  tab: FactoryStudioTab
  onTab: (tab: FactoryStudioTab) => void
  onBack: () => void
  onSelect: (factoryId: string) => void
  /** Standard's settings for one repository, or everywhere with an empty id. */
  onDefaultsFor: (projectId: string) => void
  onNewFactory: () => void
  onCopy: () => void
  onAsk: () => void
  onNewTask?: StartFactory
}) {
  const entry = factories.find((each) => each.id === factoryId)
  const isStandard = factoryId === STANDARD_FACTORY_ID
  const name = entry?.name || spec?.name || roleName(blueprintName(factoryId))
  return (
    <PageHead
      title={name}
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
          {spec?.builtIn && !isStandard ? (
            <button type="button" className="q-btn sm" onClick={onCopy}>
              <CopyIcon size={14} aria-hidden="true" />
              Copy to repository…
            </button>
          ) : null}
          {spec && !isStandard ? (
            <button type="button" className="q-btn sm" onClick={onAsk}>
              <BotIcon size={14} aria-hidden="true" />
              {spec.builtIn ? "Adapt with agent" : "Refine with agent"}
            </button>
          ) : null}
          {onNewTask && entry?.valid ? (
            <StartButton
              factory={{ ...entry, name }}
              {...(project ? { projectId: project.id } : {})}
              className="primary"
              onNewTask={onNewTask}
            />
          ) : null}
          <FactoryActionsMenu
            projectId={project?.id ?? ""}
            {...(checkoutId ? { checkoutId } : {})}
            factoryName={name}
            onNewFactory={onNewFactory}
          />
        </>
      }
      tabs={<PageTabs label="Factory views" tabs={TABS} active={tab} onSelect={onTab} sections />}
      tools={
        isStandard ? (
          <FactoryScopeMenu
            label="Defaults for"
            value={project?.id ?? ""}
            sections={defaultsSections(projects, defaultFor)}
            onChange={onDefaultsFor}
            testId="standard-scope"
          />
        ) : null
      }
    />
  )
}
