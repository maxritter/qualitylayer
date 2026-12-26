// The Factories page: Standard, the repositories' own factories, then the built-in ones for one kind
// of work. The scope picker narrows it to one repository.
import {
  BotIcon,
  CopyIcon,
  FolderGit2Icon,
  LayoutGridIcon,
  PackageIcon,
  PlusIcon,
} from "lucide-react"
import { type ReactElement, useMemo, useState } from "react"
import { type FactoryDiscoveryEntry, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { PageHead, PageNoMatch, PageSearch } from "../kit/PageHead.tsx"
import { blueprintName, FactoryCard, StandardCard, type StartFactory } from "./FactoryCards.tsx"
import { FactoryScopeMenu, RepoTile, type ScopeSection } from "./FactoryScopeMenu.tsx"
import { plural, sortBuiltins } from "./factory-helpers.ts"
import { roleName } from "./factory-words.ts"

export type DirectoryProject = { id: string; name: string }

export type FactoryDirectoryProps = {
  scope: string
  projects: readonly DirectoryProject[]
  builtins: readonly FactoryDiscoveryEntry[]
  repoFactories: readonly FactoryDiscoveryEntry[]
  /** Factory each repository starts new tasks with (`ql/standard` when unset). */
  defaultFor: (projectId: string) => string
  loading: boolean
  error: string | null
  onScope: (scope: string) => void
  onOpen: (factoryId: string, projectId?: string, tab?: "runs") => void
  onNewFactory: (projectId?: string, template?: string) => void
  onCopy: (factoryId: string) => void
  onAsk: (entry: FactoryDiscoveryEntry) => void
  onNewTask?: StartFactory
  onRetry: () => void
}

export function directoryScopeSections(
  projects: readonly DirectoryProject[],
  builtinCount: number,
  defaultFor: (projectId: string) => string,
  withBuiltin = true,
): ScopeSection[] {
  const builtin = {
    value: "builtin",
    label: "Built-in",
    sub: `${plural(builtinCount, "factory", "factories")}, in every repository`,
    icon: PackageIcon,
  }
  const top: ScopeSection = {
    items: [
      { value: "all", label: "All repositories", sub: "And the built-in", icon: LayoutGridIcon },
      ...(withBuiltin ? [builtin] : []),
    ],
  }
  if (projects.length === 0) return [top]
  return [
    top,
    {
      head: "Repositories",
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

/** Tasks first, then what a review or a schedule starts. */
const KIND_ORDER = ["task", "review", "automation"]
const byKind = (a: FactoryDiscoveryEntry, b: FactoryDiscoveryEntry) =>
  KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)

type OwnFactory = { entry: FactoryDiscoveryEntry; project: DirectoryProject }

/** The factories the given repositories hold, repository by repository; one in several checkouts once. */
function ownFactories(
  projects: readonly DirectoryProject[],
  factories: readonly FactoryDiscoveryEntry[],
): OwnFactory[] {
  return [...projects]
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((project) =>
      factories
        .filter(
          (entry, at) =>
            entry.projectId === project.id &&
            factories.findIndex((f) => f.projectId === project.id && f.id === entry.id) === at,
        )
        .sort((a, b) => byKind(a, b) || a.name.localeCompare(b.name))
        .map((entry) => ({ entry, project })),
    )
}

/** "Default in acme/web", or in how many; empty where nothing uses it. */
function defaultWords(used: readonly DirectoryProject[]): string {
  const [first] = used
  if (!first) return ""
  return `Default in ${used.length === 1 ? first.name : plural(used.length, "repository", "repositories")}`
}

/** No factory of its own: what the one repository in view uses instead, or that there is none yet. */
function NoOwnFactory({
  project,
  registered,
  uses,
  onNewFactory,
}: {
  project: DirectoryProject | undefined
  /** At least one repository is registered. */
  registered: boolean
  uses: string
  onNewFactory: () => void
}) {
  if (!registered)
    return (
      <div className="fac-empty-row">
        <FolderGit2Icon size={15} aria-hidden="true" />
        <span>Add a project to give it factories of its own.</span>
      </div>
    )
  return (
    <div className="fac-empty-row" data-testid="no-own-factory">
      {project ? <RepoTile {...project} /> : <FolderGit2Icon size={15} aria-hidden="true" />}
      <span>{project ? `New tasks in ${project.name} use ${uses}` : "None yet"}</span>
      <button
        type="button"
        className="q-btn sm quiet"
        aria-label={project ? `New factory in ${project.name}` : undefined}
        onClick={onNewFactory}
      >
        <PlusIcon size={14} aria-hidden="true" />
        New factory
      </button>
    </div>
  )
}

function OwnFactories({
  own,
  defaultFor,
  onOpen,
  onAsk,
  onNewFactory,
  onNewTask,
}: Pick<FactoryDirectoryProps, "defaultFor" | "onOpen" | "onAsk" | "onNewFactory" | "onNewTask"> & {
  own: readonly OwnFactory[]
}) {
  return (
    <div className="fac-bpc-grid" data-testid="own-factories">
      {own.map(({ entry, project: at }) => (
        <FactoryCard
          key={`${at.id} ${entry.id}`}
          entry={entry}
          repository={at}
          usedBy={defaultFor(at.id) === entry.id ? defaultWords([at]) : ""}
          onOpen={() => onOpen(entry.id, at.id)}
          actions={[
            {
              label: "Refine with agent",
              Icon: BotIcon,
              onSelect: () => onAsk(entry),
            },
            {
              label: `New factory in ${at.name}`,
              Icon: PlusIcon,
              onSelect: () => onNewFactory(at.id),
            },
          ]}
          projectId={at.id}
          {...(onNewTask ? { onNewTask } : {})}
        />
      ))}
    </div>
  )
}

/** What New task needs from a card; empty where no task can start. */
type StartProps = { onNewTask?: StartFactory; projectId?: string }

function BuiltinFactories({
  cards,
  usedBy,
  start,
  onOpen,
  onCopy,
  onAsk,
}: Pick<FactoryDirectoryProps, "onOpen" | "onCopy" | "onAsk"> & {
  cards: readonly FactoryDiscoveryEntry[]
  usedBy: (factoryId: string) => string
  start: StartProps
}) {
  return (
    <section className="fac-dir-sec" aria-label="Built-in factories">
      <h2 className="fac-grp-h">For one kind of work</h2>
      <div className="fac-bpc-grid" data-testid="blueprint-gallery">
        {cards.map((entry) => (
          <FactoryCard
            key={entry.id}
            entry={entry}
            usedBy={usedBy(entry.id)}
            onOpen={() => onOpen(entry.id)}
            actions={[
              {
                label: "Copy to repository…",
                Icon: CopyIcon,
                onSelect: () => onCopy(entry.id),
              },
              {
                label: "Adapt with agent",
                Icon: BotIcon,
                onSelect: () => onAsk(entry),
              },
            ]}
            {...start}
          />
        ))}
      </div>
    </section>
  )
}

/** What the scope and the search leave to show. */
function directoryView(
  { scope, projects, builtins, repoFactories, defaultFor, loading, error }: FactoryDirectoryProps,
  others: readonly FactoryDiscoveryEntry[],
  query: string,
) {
  const matches = (...text: (string | undefined)[]) => text.join(" ").toLowerCase().includes(query)
  const cards = others.filter((b) => matches(b.name, blueprintName(b.id), b.description))
  const standard =
    builtins.some((b) => b.id === STANDARD_FACTORY_ID) &&
    matches("Standard Plan Implement Verify Recommended")
  const project = projects.find((p) => p.id === scope)
  const inScope = project ? [project] : projects
  const showOwn = scope !== "builtin"
  const own = showOwn
    ? ownFactories(inScope, repoFactories).filter(({ entry, project: at }) =>
        matches(at.name, entry.name, entry.id, entry.description),
      )
    : []
  const settled = !loading || error !== null
  // Until the repositories answered, only Standard stands: their cards come above the built-in ones.
  const listed = !showOwn || settled || repoFactories.length > 0
  const named = inScope.filter((p) => matches(p.name))
  const noneShown = showOwn && !loading && !error && own.length === 0
  const none = noneShown && (named.length === 1 || query === "")
  const usedBy = (id: string) => defaultWords(inScope.filter((p) => defaultFor(p.id) === id))
  const nothing = !standard && cards.length === 0 && own.length === 0 && !none
  const alone = named.length === 1 ? named[0] : undefined
  return { cards, standard, project, own, listed, none, alone, usedBy, nothing }
}

export function FactoryDirectory(props: FactoryDirectoryProps): ReactElement {
  const { scope, projects, builtins, defaultFor, loading, error } = props
  const { onOpen, onNewFactory, onNewTask } = props
  const [find, setFind] = useState("")
  const others = useMemo(
    () =>
      sortBuiltins(builtins)
        .filter((b) => b.id !== STANDARD_FACTORY_ID)
        .sort(byKind),
    [builtins],
  )
  const { cards, standard, project, own, listed, none, alone, usedBy, nothing } = directoryView(
    props,
    others,
    find.trim().toLowerCase(),
  )
  const nameOf = (id: string) => builtins.find((b) => b.id === id)?.name ?? roleName(id)
  const start: StartProps = onNewTask
    ? { onNewTask, ...(project ? { projectId: project.id } : {}) }
    : {}

  return (
    <main className="fac-root" aria-label="Factories" data-testid="factory-directory">
      <PageHead
        title="Factories"
        lead={
          <FactoryScopeMenu
            label="Scope"
            value={scope}
            sections={directoryScopeSections(projects, builtins.length, defaultFor)}
            onChange={props.onScope}
            testId="factory-scope"
          />
        }
        search={
          <PageSearch
            label="Find a factory or repository"
            placeholder="Find a factory"
            value={find}
            onChange={setFind}
            hideClear={nothing}
          />
        }
        actions={
          <button
            type="button"
            className="q-btn sm primary"
            data-testid="new-factory"
            onClick={() => onNewFactory(project?.id)}
          >
            <PlusIcon size={14} aria-hidden="true" />
            New factory
          </button>
        }
      />
      {error ? (
        <div className="fac-error fac-dir-error" role="alert">
          <span>{error}</span>
          <button type="button" className="q-btn xs" onClick={props.onRetry}>
            Retry
          </button>
        </div>
      ) : null}
      <div className="fac-dir-body" aria-busy={loading}>
        {standard ? (
          <StandardCard
            usedBy={usedBy(STANDARD_FACTORY_ID)}
            onOpen={() => onOpen(STANDARD_FACTORY_ID)}
            onRuns={() => onOpen(STANDARD_FACTORY_ID, undefined, "runs")}
            {...start}
          />
        ) : null}
        {listed ? null : (
          <p className="fac-note" role="status">
            Loading factories…
          </p>
        )}
        {own.length > 0 || none ? (
          <section className="fac-dir-sec" aria-label="Your factories">
            <h2 className="fac-grp-h">Your factories</h2>
            {own.length > 0 ? (
              <OwnFactories own={own} {...props} />
            ) : (
              <NoOwnFactory
                project={alone}
                registered={projects.length > 0}
                uses={alone ? nameOf(defaultFor(alone.id)) : ""}
                onNewFactory={() => onNewFactory(alone?.id)}
              />
            )}
          </section>
        ) : null}
        {listed && cards.length > 0 ? (
          <BuiltinFactories cards={cards} usedBy={usedBy} start={start} {...props} />
        ) : null}
        {nothing && listed ? (
          <PageNoMatch title="No factory matches">
            <button type="button" className="q-btn sm" onClick={() => setFind("")}>
              Clear search
            </button>
          </PageNoMatch>
        ) : null}
      </div>
    </main>
  )
}
