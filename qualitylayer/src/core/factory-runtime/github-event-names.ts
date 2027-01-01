// The events of GitHub that start a factory, and what a trigger on one may filter by.

import type { FactoryAutomationDef } from "../../factory-contracts.ts"

type Trigger = FactoryAutomationDef["triggers"][number]

/** Each event with the one filter it takes; null: none. */
export const GITHUB_EVENTS = {
  "issue.labeled": "labels",
  "pull_request.checks_failed": null,
  push: "branches",
} as const
export type GithubEventName = keyof typeof GITHUB_EVENTS

export const isGithubEvent = (name: unknown): name is GithubEventName =>
  typeof name === "string" && Object.hasOwn(GITHUB_EVENTS, name)

/** The event a trigger listens for; null for a schedule or one that watches pull requests change. */
export const githubEventOf = ({ provider, event }: Trigger): GithubEventName | null =>
  provider === "github" && isGithubEvent(event) ? event : null

/**
 * What its filter names: labels or branches; none names any label, or the main branch. Null for one that
 * cannot be read, which lets nothing through: a saved factory may hold it.
 */
export function filteredBy(trigger: Trigger): string[] | null {
  const event = githubEventOf(trigger)
  const given = Object.entries(trigger.filter ?? {})
  if (event === null || given.length === 0) return []
  const names = given.flatMap(([key, named]) =>
    key === GITHUB_EVENTS[event] && Array.isArray(named) && named.length > 0 ? named : [null],
  )
  return names.every((each) => typeof each === "string") ? names : null
}

/** GitHub reads logins without regard to case, and `gh` names an app `app/x` where the API says `x[bot]`. */
export const loginOf = (login: string): string =>
  login.toLowerCase().replace(/^app\/(.+)$/, "$1[bot]")
