// What starts a factory by itself: a schedule or an event that nothing here hears is refused, with the
// word that would work.
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { CRON_SHORT, nextOccurrence, parseCron } from "../../factory-runtime/cron.ts"
import {
  GITHUB_EVENTS,
  type GithubEventName,
  isGithubEvent,
} from "../../factory-runtime/github-event-names.ts"
import { extensionOf, type Fields, listOf, textOf } from "../document-values.ts"
import { nearest } from "../near-name.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import { addDiag } from "./diagnostics.ts"
import type { LoadedFactoryTree } from "./tree.ts"

/** Known to nothing here. A factory saved with one still runs what does work. */
export const TRIGGER_CODE = "ql.trigger"

/** A change on a pull request, which its schedule or every look compares with the last. */
const WATCHES = "pull_request"
const EVENTS: Readonly<Record<string, readonly string[]>> = {
  github: [...Object.keys(GITHUB_EVENTS), WATCHES],
  bitbucket: [WATCHES],
  forge: [WATCHES],
}

const meant = (word: string, from: readonly string[]): string =>
  `Did you mean "${nearest(word, from)}"?`

function cronProblem(schedule: Fields): string | null {
  const cron = textOf(schedule.cron) ?? textOf(schedule.cronUtc)
  if (cron === undefined) return 'a schedule needs its time, such as cron: "0 15 * * 5"'
  const written = cron.trim().toLowerCase()
  if (written.startsWith("@every"))
    return `"${cron}" is not read here. Write the minutes instead, such as cron: "*/10 * * * *".`
  if (written.startsWith("@") && !parseCron(written))
    return `"${cron}" is no schedule. ${meant(written, Object.keys(CRON_SHORT))}`
  if (!parseCron(written))
    return `"${cron}" is no schedule: write minute, hour, day, month and weekday as numbers, such as "0 15 * * 5".`
  return nextOccurrence(written, "UTC", Date.now()) === null ? `"${cron}" never comes.` : null
}

function filterProblem(event: GithubEventName, filter: unknown): string | null {
  const key = GITHUB_EVENTS[event]
  if (key && filter !== undefined && !isRecord(filter))
    return `filter says what it names, such as filter: { ${key}: [${EXAMPLE[key]}] }.`
  const given = Object.keys(recordOrEmpty(filter))
  const other = given.find((each) => each !== key)
  if (other !== undefined)
    return key
      ? `${event} has no filter "${other}". Did you mean "${key}"?`
      : `${event} takes no filter.`
  if (key === null || given.length === 0) return null
  const named = listOf(recordOrEmpty(filter)[key])
  const isList = named.length > 0 && named.every((each) => typeof each === "string" && each !== "")
  if (!isList) return `filter.${key} is a list of names, such as ${key}: [${EXAMPLE[key]}].`
  const pattern =
    key === "branches" ? named.find((each) => /[*?[\]]/.test(String(each))) : undefined
  return pattern === undefined ? null : `"${pattern}" is no branch: name each branch in full.`
}
const EXAMPLE = { labels: "ready", branches: "main" } as const

function eventProblem(trigger: Fields): string | null {
  const provider = String(trigger.provider)
  const event = textOf(trigger.event) ?? ""
  const known = Object.hasOwn(EVENTS, provider) ? EVENTS[provider] : undefined
  if (!known)
    return `nothing here hears ${provider}. Write provider: github for an event, or provider: schedule.`
  if (!known.includes(event))
    return `${provider} has no event "${event}" here. ${meant(event, known)}`
  if (trigger.schedule !== undefined)
    return `${event} takes no schedule. Write the schedule as a trigger of its own, with provider: schedule.`
  if (isGithubEvent(event)) return filterProblem(event, trigger.filter)
  return trigger.filter === undefined ? null : `${event} takes no filter here.`
}

function triggerProblem(trigger: Fields): string | null {
  const { provider, event, schedule, filter } = trigger
  if (provider === undefined)
    return "a trigger names where it comes from: write provider: schedule with event: cron_fired, or provider: github."
  if (provider !== "schedule") return eventProblem(trigger)
  if (event === undefined) return "a schedule needs its event: write event: cron_fired."
  if (event !== "cron_fired")
    return `a schedule has no event "${event}". Did you mean "cron_fired"?`
  return filter === undefined ? cronProblem(recordOrEmpty(schedule)) : "a schedule takes no filter."
}

/** One of a company that manages its accounts ends in `_company`. */
const LOGIN = /^[a-z\d](?:[a-z\d_-]*[a-z\d])?(?:\[bot\])?$/i

/** Who may start it is never read more loosely than it is written. */
function peopleProblem(from: unknown): string | null {
  if (from === undefined) return null
  const names = listOf(from)
  if (names.length === 0)
    return "from names nobody: list GitHub logins, or leave it out for the person signed in to gh."
  const wrong = names.find((name) => typeof name !== "string" || !LOGIN.test(name))
  if (wrong === undefined) return null
  const plain = String(wrong).replace(/^@/, "")
  return `"${wrong}" is no GitHub login.${LOGIN.test(plain) ? ` Did you mean "${plain}"?` : ""}`
}

/** Said in place of the schema's own word on that trigger: a pattern leads nobody to the right one. */
function report(out: FactoryDiagnostic[], where: string, at: number, message: string): void {
  const [said, ...others] = out.filter(
    (each) =>
      each.code.startsWith("ofs.schema") &&
      each.file.startsWith(where) &&
      /^\/triggers\/(\d+)/.exec(each.message)?.[1] === String(at),
  )
  for (const other of others) out.splice(out.indexOf(other), 1)
  if (said) {
    said.message = message
    delete said.hint
  } else addDiag(out, TRIGGER_CODE, `${where}#/triggers/${at}`, message)
}

export function checkTriggers(model: LoadedFactoryTree, out: FactoryDiagnostic[]): void {
  for (const [name, { frontmatter }] of Object.entries(model.automations)) {
    const where = `automations/${name}/automation.md`
    listOf(frontmatter?.triggers).forEach((trigger, at) => {
      const problem = isRecord(trigger) ? triggerProblem(trigger) : null
      if (problem) report(out, where, at, problem)
    })
    const people = peopleProblem(extensionOf(frontmatter ?? {}).from)
    if (people) addDiag(out, "ql.trigger-from", where, people)
  }
}
