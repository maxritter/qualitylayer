// The actions ⌘K leads with, in the App Model's order: a new task, the open task's file finder,
// Settings › Agents and Usage, the pages the person is not on, what the list shows and the theme.
// While something is typed the built-in blueprints, the other Settings sections and Report join
// them, a destination named exactly what was typed first; a Settings section is also found by what
// it holds ("limits" finds Usage), listed after everything else.

import {
  CalendarClockIcon,
  FactoryIcon,
  FileTextIcon,
  FlagIcon,
  HouseIcon,
  ListFilterIcon,
  type LucideIcon,
  MoonIcon,
  PackageIcon,
  PlusIcon,
  ShapesIcon,
  SunIcon,
} from "lucide-react"
import type { TaskSummary } from "../api.ts"
import { agentInfo, NEED_WORD } from "../model.ts"
import { SECTIONS, type SettingsSection, sectionOf } from "../settings/sections.ts"
import { projectLabel } from "../sidebar/project-model.ts"
import { CHORD, type Chord, chordLabel } from "./command-keys.ts"
import { goTo, type Mode, matches } from "./command-query.ts"
import type { CommandInput, CommandRow } from "./command-types.ts"

/** Actions shown while nothing is typed. */
const ACTIONS_AT_REST = 4
/** The Settings sections the model lists among the first actions. */
const LEADING_SETTINGS = ["agents", "usage"]

type Action = {
  id: string
  icon: LucideIcon
  label: string
  /** Words besides the label that a search for the action answers to. */
  words?: string
  keys?: Chord
  /** The destination's own name, when the label adds a path ("Factories › Standard"). */
  name?: string
  act: CommandRow["act"]
}

/** Factories answers to what it holds. */
const FACTORY_WORDS = "factory standard blueprint blueprints runs automations"

const when = (condition: boolean, action: Action): Action[] => (condition ? [action] : [])

const settingsAction = (section: SettingsSection): Action => ({
  id: `settings:${section.id}`,
  icon: section.icon,
  label: `Settings › ${section.label}`,
  ...(section.id === "usage" ? { keys: CHORD.usage } : {}),
  act: goTo({ view: "settings", tab: section.id }),
})

/** The sections the person is not looking at. */
function otherSections(input: CommandInput): SettingsSection[] {
  const here = input.route.view === "settings" ? sectionOf(input.route.tab).id : null
  return SECTIONS.filter((section) => section.id !== here)
}

/** Clearing the filters the box or the sidebar set is offered only while there is one to clear. */
function clearAction(input: CommandInput): Action[] {
  const { filter, projects, looks } = input
  const project = projects.find((p) => p.id === filter.project)
  const named = [
    filter.need !== "" ? NEED_WORD[filter.need] : "",
    filter.agent !== "" ? agentInfo(filter.agent).name : "",
    filter.project !== "" ? (project ? projectLabel(project, looks) : filter.project) : "",
  ].filter(Boolean)
  return when(named.length > 0, {
    id: "every-task",
    icon: ListFilterIcon,
    label: `Show every task (${named.join(" · ")})`,
    act: { type: "everyTask" },
  })
}

/** The model's actions, in its order. */
function leadingActions(input: CommandInput, task: TaskSummary | undefined): Action[] {
  const { route, looks } = input
  const project = task && projectLabel({ id: task.project, name: task.projectName }, looks)
  const sections = otherSections(input)
  const leading = (id: string) => sections.filter((s) => s.id === id).map(settingsAction)
  return [
    {
      id: "new",
      icon: PlusIcon,
      label: project === undefined ? "New task…" : `New task in ${project}`,
      words: "start create",
      ...(input.desktop ? { keys: CHORD.newTask } : {}),
      act: { type: "newTask", project: task?.project ?? "" },
    },
    ...when(task !== undefined, {
      id: "file",
      icon: FileTextIcon,
      label: "Go to file in this task…",
      keys: CHORD.file,
      act: { type: "findFile" },
    }),
    ...LEADING_SETTINGS.flatMap(leading),
    ...when(route.view !== "home", {
      id: "home",
      icon: HouseIcon,
      label: "Home",
      act: goTo({ view: "home" }),
    }),
    ...when(route.view !== "artifacts", {
      id: "artifacts",
      icon: ShapesIcon,
      label: "Artifacts",
      act: goTo({ view: "artifacts" }),
    }),
    ...when(route.view !== "factories" || route.factoryId !== undefined, {
      id: "factories",
      icon: FactoryIcon,
      label: "Factories",
      words: FACTORY_WORDS,
      act: goTo({ view: "factories" }),
    }),
    ...when(input.filter.need !== "you", {
      id: "needs-you",
      icon: ListFilterIcon,
      label: "Show only what needs you",
      act: { type: "needsYou" },
    }),
    ...clearAction(input),
    {
      id: "theme",
      icon: input.theme === "dark" ? SunIcon : MoonIcon,
      label: input.theme === "dark" ? "Light theme" : "Dark theme",
      act: { type: "theme" },
    },
  ]
}

/** The built-in blueprints, each opening its Studio in Factories. */
const BLUEPRINTS: readonly (readonly [id: string, name: string])[] = [
  ["ql/standard", "Standard"],
  ["ql/hotfix", "Hotfix"],
  ["ql/delivery", "Delivery"],
  ["ql/security-hardening", "Security hardening"],
  ["ql/migration-zero-downtime", "Zero-downtime migration"],
  ["ql/pr-review-triage", "PR review triage"],
  ["ql/ci-flake-healer", "CI flake healer"],
  ["ql/docs-and-release", "Docs and release"],
  ["ql/watcher", "Watcher"],
]

const blueprintActions = (input: CommandInput): Action[] =>
  BLUEPRINTS.filter(([id]) => input.route.view !== "factories" || input.route.factoryId !== id).map(
    ([id, name]) => ({
      id: `factory:${id}`,
      icon: id === "ql/watcher" ? CalendarClockIcon : PackageIcon,
      label: `Factories › ${name}`,
      name,
      words: `${id} blueprint factory built-in`,
      act: goTo({ view: "factories", factoryId: id }),
    }),
  )

/** What only a typed word brings up, after the model's set. */
function typedActions(input: CommandInput): Action[] {
  return [
    ...blueprintActions(input),
    ...otherSections(input)
      .filter((s) => !LEADING_SETTINGS.includes(s.id))
      .map(settingsAction),
    ...when(input.report, {
      id: "report",
      icon: FlagIcon,
      label: "Report a bug or suggest an improvement",
      words: "feedback",
      act: { type: "report" },
    }),
  ]
}

const asRow = (action: Action, input: CommandInput): CommandRow => ({
  id: action.id,
  group: "Actions",
  lead: { kind: "icon", icon: action.icon },
  label: action.label,
  ...(action.keys !== undefined ? { keys: chordLabel(action.keys, input.mac) } : {}),
  act: action.act,
})

export function actionRows(
  input: CommandInput,
  mode: Mode,
  term: string,
  task: TaskSummary | undefined,
): CommandRow[] {
  const leading = leadingActions(input, task)
  if (term === "") {
    const shown = mode === "actions" ? leading : leading.slice(0, ACTIONS_AT_REST)
    return shown.map((action) => asRow(action, input))
  }
  // A destination named exactly what was typed leads; then one whose name holds it; then a word hit.
  const rank = (action: Action): number => {
    const typed = term.toLowerCase()
    const name = (action.name ?? action.label).toLowerCase()
    if (name === typed || action.label.toLowerCase() === typed) return 0
    return matches(action.label, term) ? 1 : 2
  }
  return [...leading, ...typedActions(input)]
    .filter((a) => matches(`${a.label} ${a.words ?? ""}`, term))
    .map((action, at) => ({ action, at, rank: rank(action) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(({ action }) => asRow(action, input))
}

/** The Settings sections a typed word finds by what they hold, not by their name. */
export function settingsHits(input: CommandInput, term: string): CommandRow[] {
  if (term === "") return []
  return otherSections(input)
    .filter((s) => !matches(`Settings › ${s.label}`, term))
    .filter((s) => matches(`${s.words} ${s.rows.join(" ")}`, term))
    .map((s) => ({ ...asRow(settingsAction(s), input), group: "Settings" as const }))
}
