// Every schedule and event of an automation in words, each with its next time and who may start it: what
// the App's tab, the command line and the consent say.

import type {
  FactoryAutomationDef,
  FactoryDiscoveryEntry,
  FactorySpec,
  LocalAutomationRuntimeState,
  TriggerRow,
} from "../../factory-contracts.ts"
import { nextOccurrence } from "./cron.ts"
import { filteredBy, githubEventOf } from "./github-event-names.ts"
import { scheduleWords } from "./schedule-words.ts"

type Trigger = FactoryAutomationDef["triggers"][number]

const or = new Intl.ListFormat("en-GB", { type: "disjunction" })

const named = (names: readonly string[]): string => or.format(names.map((name) => `“${name}”`))

/** What has to happen. */
function eventWords(trigger: Trigger): string {
  const filter = filteredBy(trigger)
  if (filter === null) return "Nothing: its filter cannot be read"
  switch (githubEventOf(trigger)) {
    case "issue.labeled":
      return `An issue gets ${filter.length > 0 ? `the label ${named(filter)}` : "a label"}`
    case "pull_request.checks_failed":
      return "The checks of a pull request fail"
    case "push":
      return filter.length > 0
        ? `The branch ${or.format(filter)} changes`
        : "The main branch changes"
    default:
      return "A pull request changes"
  }
}

/** The same in the few words of a card or a list. */
function shortEventWords(trigger: Trigger): string {
  const names = or.format(filteredBy(trigger) ?? [])
  switch (githubEventOf(trigger)) {
    case "issue.labeled":
      return names ? `Issue labelled ${names}` : "Issue labelled"
    case "pull_request.checks_failed":
      return "Pull request checks fail"
    case "push":
      return `Push to ${names || "the main branch"}`
    default:
      return "Pull request changes"
  }
}

/** What starts a factory, as its card and `factory list` say it; `startedBy` is absent where somebody does. */
export function startOf({
  automations,
  background,
}: Pick<FactorySpec, "automations" | "background">): Pick<
  FactoryDiscoveryEntry,
  "triggerSummary" | "startedBy"
> {
  const starts = Object.values(automations)
    .flatMap(({ triggers }) => triggers)
    .filter((trigger) => trigger.schedule !== undefined || isWatcher(trigger))
  const [first] = starts
  if (first === undefined) return { triggerSummary: background ? "By your agent" : "By hand" }
  const startedBy = starts.every(({ schedule }) => schedule) ? "schedule" : "event"
  if (starts.length > 1) return { triggerSummary: `${starts.length} triggers`, startedBy }
  const { schedule } = first
  return {
    triggerSummary: schedule ? scheduleWords(schedule.cron) : shortEventWords(first),
    startedBy,
  }
}

/** The signed-in account: null once `gh` could not say; undefined while nobody asked. */
export type Login = string | null | undefined

function peopleWords(from: readonly string[] | undefined, login: Login): string {
  if (from) return or.format(from)
  if (login) return `you, signed in to gh as ${login}`
  return login === null ? "you, once gh is signed in" : "you, as signed in to gh"
}

/** Whose act it is differs: who set the label, whose pull request it is, who pushed or merged. */
function whoWords(trigger: Trigger, people: string): string | undefined {
  switch (githubEventOf(trigger)) {
    case "issue.labeled":
      return `Only when the label is set by ${people}`
    case "pull_request.checks_failed":
      return `Only on pull requests opened by ${people}`
    case "push":
      return `Only when pushed or merged by ${people}`
    default:
      return undefined
  }
}

export type RowsInput = { timezone: string; now: number; enabled: boolean; login?: Login }

const isWatcher = (trigger: Trigger): boolean => trigger.provider !== "schedule"

export const triggerRows = (
  { triggers, from }: FactoryAutomationDef,
  { timezone, now, enabled, login }: RowsInput,
): TriggerRow[] =>
  triggers.flatMap((trigger): TriggerRow[] => {
    const cron = trigger.schedule?.cron
    if (cron !== undefined)
      return [
        {
          words: scheduleWords(cron, timezone),
          written: cron,
          nextRunAt: enabled ? nextOccurrence(cron, timezone, now) : null,
        },
      ]
    if (!isWatcher(trigger)) return []
    const who = whoWords(trigger, peopleWords(from, login))
    const written = `${trigger.provider} ${trigger.event}`
    return [{ words: eventWords(trigger), written, nextRunAt: null, ...(who ? { who } : {}) }]
  })

/** Why its schedule starts nothing for now, though its time may come. */
export function waitWords({
  waitsFor,
}: Pick<LocalAutomationRuntimeState, "waitsFor">): string | null {
  if (!waitsFor) return null
  const { task, pullRequest, due } = waitsFor
  const what =
    pullRequest === null ? `its last task, ${task},` : `its last pull request, #${pullRequest},`
  return due
    ? `It was due and starts once ${what} is closed`
    : `Its schedule waits while ${what} is open`
}
