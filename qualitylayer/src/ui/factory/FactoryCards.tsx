// The factories on the Factories page: Standard first and marked as the one to start with, then a
// card per factory, a repository's own or a built-in one made for one kind of work. A card opens its
// factory and starts work with it; everything else waits in its menu.
import {
  ActivityIcon,
  BookOpenIcon,
  BotIcon,
  BugIcon,
  CalendarClockIcon,
  ChevronsUpDownIcon,
  CircleArrowUpIcon,
  DatabaseIcon,
  EllipsisIcon,
  FileTextIcon,
  FlameIcon,
  FlaskConicalIcon,
  FolderGit2Icon,
  GaugeIcon,
  GitPullRequestIcon,
  HistoryIcon,
  ListChecksIcon,
  type LucideIcon,
  MonitorIcon,
  PackageIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  ScaleIcon,
  ScanEyeIcon,
  ShieldCheckIcon,
  ShieldIcon,
  SlidersHorizontalIcon,
  ThumbsUpIcon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react"
import { Fragment } from "react"
import { FLOW_STEPS } from "../../core/flow.ts"
import { ownValue } from "../../core/own-value.ts"
import { type FactoryDiscoveryEntry, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import type { FactoryStart } from "../app-workspace.ts"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx"
import { StepGlyph } from "../shell/StepTrack.tsx"
import { RepoTile } from "./FactoryScopeMenu.tsx"
import { plural } from "./factory-helpers.ts"
import { iconByName, surfaceIcon, surfaceTone } from "./factory-icons.ts"

const BLUEPRINT_ICONS: Readonly<Record<string, LucideIcon>> = {
  standard: PackageIcon,
  bugfix: BugIcon,
  hotfix: FlameIcon,
  delivery: ListChecksIcon,
  "security-hardening": ShieldCheckIcon,
  "migration-zero-downtime": DatabaseIcon,
  "data-logic-change": ScaleIcon,
  "pr-review-triage": GitPullRequestIcon,
  "ci-flake-healer": RefreshCwIcon,
  "version-upgrade": CircleArrowUpIcon,
  "performance-fix": GaugeIcon,
  "docs-and-release": FileTextIcon,
  "continuous-pr-maintainer": CalendarClockIcon,
  watcher: CalendarClockIcon,
  "quick-change": ZapIcon,
  "health-check": ActivityIcon,
  "missing-tests": FlaskConicalIcon,
  "small-cleanups": WrenchIcon,
  "security-review": ShieldIcon,
  "browser-walkthrough": MonitorIcon,
  "docs-keep-up": BookOpenIcon,
}

export function blueprintName(id: string): string {
  return id.startsWith("ql/") ? id.slice(3) : id
}

export function blueprintIcon(id: string): LucideIcon {
  return ownValue(BLUEPRINT_ICONS, blueprintName(id)) ?? PackageIcon
}

/** A repository's own factory, by what starts it. */
const OWN_ICONS: Readonly<Record<string, LucideIcon>> = {
  review: GitPullRequestIcon,
  automation: CalendarClockIcon,
}

const REVIEW = { label: "Review", Icon: ScanEyeIcon }
const BACKGROUND = { label: "Background", Icon: BotIcon }

/** What starts it, marked as its Automations tab does. */
function StartedBy({ startedBy, triggerSummary }: FactoryDiscoveryEntry) {
  const Icon = startedBy ? { schedule: CalendarClockIcon, event: ZapIcon }[startedBy] : PlayIcon
  return (
    <span className="fac-bpc-at" title={`Starts: ${triggerSummary}`}>
      <Icon size={13} aria-hidden="true" />
      <span>{triggerSummary}</span>
    </span>
  )
}

/** A built-in that no real run has proven yet, in the directory and on its own page. */
export function PreviewChip({ title }: { title: string }) {
  return (
    <span className="fac-kind" data-testid="factory-preview" title={title}>
      Preview
    </span>
  )
}

export type StartFactory = (factory: FactoryStart, button: HTMLElement) => void

/** Starts work with this factory: a task, or a review of a pull request. An automation starts itself. */
export function StartButton({
  factory,
  projectId,
  label,
  className,
  onNewTask,
}: {
  factory: Pick<FactoryDiscoveryEntry, "id" | "name" | "kind" | "taskTypes" | "background">
  projectId?: string
  /** How a screen reader names the factory; its name when absent. */
  label?: string
  className: string
  onNewTask: StartFactory
}) {
  const { id, name, kind, taskTypes } = factory
  // An agent starts a background factory; the App has nothing to begin with it.
  if (kind === "automation" || factory.background) return null
  const words = kind === "review" ? "New review" : "New task"
  return (
    <button
      type="button"
      className={`q-btn sm ${className}`}
      aria-label={`${words} with ${label ?? name}`}
      data-testid="factory-start"
      onClick={(event) =>
        onNewTask(
          { id, name, kind, taskTypes, ...(projectId ? { projectId } : {}) },
          event.currentTarget,
        )
      }
    >
      <PlusIcon size={14} aria-hidden="true" />
      {words}
    </button>
  )
}

type Start = { onNewTask?: StartFactory; projectId?: string }

export type CardAction = { label: string; Icon: LucideIcon; onSelect: () => void }

function CardMenu({ label, actions }: { label: string; actions: readonly CardAction[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="q-btn sm quiet icon fac-bpc-more"
        aria-label={`Actions for ${label}`}
        title="More actions"
      >
        <EllipsisIcon size={15} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={`Actions for ${label}`}>
        {actions.map((action) => (
          <DropdownMenuItem key={action.label} onClick={action.onSelect}>
            <action.Icon size={14} aria-hidden="true" />
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** One place that holds a factory: a repository, or without an `id` this computer. */
export type FactoryPlace = {
  id?: string
  name: string
  /** New tasks start with the factory there. */
  isDefault: boolean
  onOpen: () => void
}

export const THIS_COMPUTER = "This computer"

/** The stages a task goes through, as the drawing marks them. */
function StageStrip({ stages }: Pick<FactoryDiscoveryEntry, "stages">) {
  return (
    <ol className="fac-strip" aria-label="Stages">
      {stages.map((stage) => {
        const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
        return (
          <li key={stage.id}>
            <span className="fac-bp-ic" data-tone={surfaceTone(stage.surface)}>
              <Icon size={13} aria-hidden="true" />
            </span>
            <span className="sr-only">{stage.displayName}</span>
          </li>
        )
      })}
    </ol>
  )
}

function PlaceMark({ id, name }: Pick<FactoryPlace, "id" | "name">) {
  return id === undefined ? (
    <MonitorIcon size={13} aria-hidden="true" />
  ) : (
    <RepoTile id={id} name={name} />
  )
}

const placeNames = (places: readonly FactoryPlace[]): string =>
  [...new Set(places.map(({ name }) => name))].join(", ")

/** Where the same factory lies more than once: each copy opens from here. */
function CardPlaces({ places }: { places: readonly FactoryPlace[] }) {
  const names = placeNames(places)
  const words = places.every(({ isDefault }) => isDefault) ? `Default in ${names}` : names
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="fac-bpc-at fac-bpc-places"
        title={words}
        aria-label={`In ${names}`}
        data-testid="factory-places"
      >
        {places.map((place) => (
          <PlaceMark key={place.id ?? THIS_COMPUTER} {...place} />
        ))}
        <span>{words}</span>
        <ChevronsUpDownIcon size={12} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="fac-scope-menu" aria-label="Open it in">
        {places.map((place) => (
          <DropdownMenuItem
            key={place.id ?? THIS_COMPUTER}
            className="fac-scope-item"
            onClick={place.onOpen}
          >
            <PlaceMark {...place} />
            <span className="fac-scope-text">
              <b>{place.name}</b>
              {place.isDefault ? <small>Default for new tasks</small> : null}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Where a factory lives and where it is the default: the start of a card's last line. */
function CardPlace({ places, usedBy }: { places: readonly FactoryPlace[]; usedBy: string }) {
  const [place, ...more] = places
  if (more.length > 0) return <CardPlaces places={places} />
  if (!place && !usedBy) return null
  // A repository is named by where it is the default; this computer is not.
  const words = place && place.id === undefined ? [place.name, usedBy] : [usedBy || place?.name]
  const line = words.filter(Boolean).join(" · ")
  return (
    <span className="fac-bpc-at" title={line}>
      {place ? <PlaceMark {...place} /> : null}
      <span>{line}</span>
    </span>
  )
}

/** What a built-in is for, in its first sentence; its own page has the rest. */
const inOneSentence = (text: string): string => /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text

/** One factory. One of a person's or a repository's own names where it lies, also to a screen reader. */
export function FactoryCard({
  entry,
  places = [],
  usedBy,
  actions,
  onOpen,
  onNewTask,
  projectId,
}: Start & {
  entry: FactoryDiscoveryEntry
  /** Where it lives; none for a built-in one. */
  places?: readonly FactoryPlace[]
  /** "Default in acme/web"; empty where nothing uses it. */
  usedBy: string
  actions: readonly CardAction[]
  onOpen: () => void
}) {
  const [first] = places
  const own = first !== undefined
  const Icon = own ? (OWN_ICONS[entry.kind] ?? FolderGit2Icon) : blueprintIcon(entry.id)
  const label = own ? `${entry.name} in ${placeNames(places)}` : entry.name
  // The card is one button, so its tooltip names the stages the strip draws.
  const path = entry.stages.map((stage) => stage.displayName).join(" · ")
  const starts = onNewTask !== undefined && entry.valid && !entry.background
  // "New review" already says that it reviews.
  const reviews = entry.kind === "review" && !starts
  const kind = entry.background ? BACKGROUND : reviews ? REVIEW : undefined
  return (
    <article
      className="fac-bpc"
      data-testid={
        own
          ? `own-card-${first.id ?? "computer"}-${entry.id}`
          : `blueprint-card-${blueprintName(entry.id)}`
      }
    >
      <header>
        <span className="fac-bpc-ic" aria-hidden="true">
          <Icon size={16} />
        </span>
        <button
          type="button"
          className="fac-bpc-name"
          aria-label={label}
          title={[own ? label : "", path].filter(Boolean).join("\n")}
          onClick={onOpen}
        >
          <span>{entry.name}</span>
        </button>
        <CardMenu label={label} actions={actions} />
      </header>
      {entry.description ? (
        <p>{own ? entry.description : inOneSentence(entry.description)}</p>
      ) : null}
      <StageStrip stages={entry.stages} />
      <footer>
        <CardPlace usedBy={usedBy} places={places} />
        <StartedBy {...entry} />
        {kind ? (
          <span>
            <kind.Icon size={13} aria-hidden="true" />
            {kind.label}
          </span>
        ) : null}
        {entry.valid ? null : (
          <span className="fac-kind" data-kind="invalid">
            {plural(entry.errorCount, "error")}
          </span>
        )}
        {entry.preview ? <PreviewChip title={entry.preview} /> : null}
        {starts ? (
          <StartButton
            factory={entry}
            label={label}
            {...(projectId ? { projectId } : {})}
            className="quiet fac-bpc-start"
            onNewTask={onNewTask}
          />
        ) : null}
      </footer>
    </article>
  )
}

/** Standard: the default everywhere until a repository chooses another, and the one to start with. */
export function StandardCard({
  usedBy,
  onOpen,
  onRuns,
  onNewTask,
  projectId,
}: Start & {
  /** "Default in 3 repositories"; empty where nothing uses it. */
  usedBy: string
  onOpen: () => void
  onRuns: () => void
}) {
  return (
    <div className="fac-std" data-testid="directory-standard">
      <span className="fac-bpc-ic" aria-hidden="true">
        <PackageIcon size={18} />
      </span>
      <div className="fac-std-main">
        <h2>
          Standard
          <span className="fac-rec">
            <ThumbsUpIcon size={12} aria-hidden="true" />
            Recommended
          </span>
        </h2>
        <p>For every feature and bug. You approve the plan and the finished change.</p>
        <div className="fac-std-steps">
          {FLOW_STEPS.map((step, index) => (
            <Fragment key={step.id}>
              {index > 0 ? <i aria-hidden="true" /> : null}
              <span>
                <StepGlyph step={step.id} className="size-3.5" />
                {step.label}
              </span>
            </Fragment>
          ))}
          {usedBy ? <span className="fac-std-use">{usedBy}</span> : null}
        </div>
      </div>
      <button type="button" className="q-btn sm quiet" onClick={onRuns}>
        <HistoryIcon size={14} aria-hidden="true" />
        Runs
      </button>
      {onNewTask ? (
        <StartButton
          factory={{ id: STANDARD_FACTORY_ID, name: "Standard", kind: "task" }}
          {...(projectId ? { projectId } : {})}
          className="quiet"
          onNewTask={onNewTask}
        />
      ) : null}
      <button type="button" className="q-btn sm" onClick={onOpen}>
        <SlidersHorizontalIcon size={14} aria-hidden="true" />
        Configure
      </button>
    </div>
  )
}
