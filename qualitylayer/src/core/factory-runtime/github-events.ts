// What happened on GitHub that a trigger listens for, read with the person's own `gh`: who did it counts,
// and no model is asked.

import type { Ctx } from "../../ctx.ts"
import type { FactoryAutomationDef } from "../../factory-contracts.ts"
import { ghJson } from "../gh-json.ts"
import { checkOf, type GhCheck } from "../ship/pr-record.ts"
import { clipText } from "../task/items-helpers.ts"
import { filteredBy, type GithubEventName, githubEventOf, loginOf } from "./github-event-names.ts"

type Trigger = FactoryAutomationDef["triggers"][number]

export type GithubEvent = {
  /** The same for the same event, whenever it is read. */
  key: string
  /** GitHub's own time of it; null when it names none. */
  at: number | null
  /** What a task for it is called: numbers only, nothing anyone wrote. */
  title: string
  /** What the agent reads of it, inside the envelope only. */
  facts: Record<string, unknown>
  /** It is about a pull request, which a round may then act on. */
  pull: boolean
}

/** What a look read: `newest` is the time of the latest entry, whoever it is by. */
export type Found = { events: GithubEvent[]; newest: number }

/** One repository to look into: `slug` is its name on GitHub, `cwd` where `gh` runs. */
export type Place = { cwd: string; slug: string; main: string }
type Look = {
  /** What the trigger's filter names. */
  named: readonly string[]
  read: (args: readonly string[]) => Promise<unknown>
  place: Place
  people: readonly string[]
  /** Nothing from before this moment counts. */
  since: number
}

const BODY_MAX = 20_000
const PAGE = 100
/** Label changes looked back over: 1,000. */
const PAGES_MAX = 10

const textOf = (value: unknown): string => (typeof value === "string" ? value : "")
const timeOf = (value: unknown): number => Date.parse(textOf(value)) || 0
const rowsOf = <T>(answer: unknown): T[] => (Array.isArray(answer) ? answer : [])

type Person = { login?: string } | null
const isOneOf = (people: readonly string[], person: Person | undefined): boolean =>
  typeof person?.login === "string" && people.includes(loginOf(person.login))

type IssueEvent = {
  id: number
  event: string
  actor: Person
  created_at: string
  label?: { name?: string }
  issue?: {
    number: number
    title?: string
    body?: string | null
    html_url?: string
    pull_request?: unknown
  }
}

async function issueEvents({ read, place, since }: Look): Promise<IssueEvent[]> {
  const found: IssueEvent[] = []
  for (let page = 1; page <= PAGES_MAX; page++) {
    const path = `repos/${place.slug}/issues/events?per_page=${PAGE}&page=${page}`
    const rows = rowsOf<IssueEvent>(await read(["api", path]))
    found.push(...rows)
    if (rows.length < PAGE || timeOf(rows.at(-1)?.created_at) < since) break
  }
  return found
}

async function labeled(look: Look): Promise<Found> {
  const labels = look.named.map((label) => label.toLowerCase())
  const wanted = (name: string) => labels.length === 0 || labels.includes(name.toLowerCase())
  const { slug } = look.place
  const rows = await issueEvents(look)
  const events = rows.flatMap(({ id, event, actor, created_at, label, issue }) => {
    const name = textOf(label?.name)
    const counts = event === "labeled" && issue !== undefined && !issue.pull_request && wanted(name)
    if (!counts || !isOneOf(look.people, actor)) return []
    return [
      {
        key: `label ${slug} ${id}`,
        at: timeOf(created_at),
        title: `Issue #${Number(issue.number)}`,
        facts: {
          event: "issue.labeled",
          repository: slug,
          number: issue.number,
          label: name,
          labeledBy: actor?.login,
          title: textOf(issue.title),
          body: clipText(textOf(issue.body), BODY_MAX),
          url: textOf(issue.html_url),
        },
        pull: false,
      },
    ]
  })
  return { events, newest: timeOf(rows[0]?.created_at) }
}

type Push = {
  id: number
  actor: Person
  ref: string
  before: string
  after: string
  timestamp: string
  activity_type: string
}
const CHANGES = ["push", "force_push", "pr_merge", "merge_queue_merge"]

async function pushed({ read, place, people, named }: Look): Promise<Found> {
  const { slug, main } = place
  const branches = named.length > 0 ? named : [main]
  const changesOf = async (branch: string) => {
    const ref = encodeURIComponent(`refs/heads/${branch}`)
    const path = `repos/${slug}/activity?ref=${ref}&per_page=${PAGE}`
    const rows = rowsOf<Push>(await read(["api", path]))
    return rows
      .filter((row) => CHANGES.includes(row.activity_type) && isOneOf(people, row.actor))
      .map(
        ({ id, actor, before, after, timestamp, activity_type }): GithubEvent => ({
          key: `push ${slug} ${id}`,
          at: timeOf(timestamp),
          title: `Push ${/^[0-9a-f]{7}/.exec(after)?.[0] ?? id}`,
          facts: {
            event: "push",
            repository: slug,
            branch,
            before,
            after,
            how: activity_type,
            by: actor?.login,
          },
          pull: false,
        }),
      )
  }
  const events = (await Promise.all(branches.map(changesOf))).flat()
  return { events, newest: Math.max(0, ...events.map(({ at }) => at ?? 0)) }
}

type Pull = {
  number: number
  title: string
  url: string
  author: Person
  headRefName: string
  headRefOid: string
  statusCheckRollup: (GhCheck & { completedAt?: string; startedAt?: string })[] | null
}
const PULL_FIELDS = "number,title,url,author,headRefName,headRefOid,statusCheckRollup"
/** `gh pr list` takes one author, and names an app its own way. */
const authorArg = (login: string): string => login.replace(/^(.+)\[bot\]$/, "app/$1")

async function checksFailed({ read, place, people }: Look): Promise<Found> {
  const { slug } = place
  const list = (login: string) =>
    read([
      ...["pr", "list", "--repo", slug, "--state", "open", "--author", authorArg(login)],
      ...["--limit", "200", "--json", PULL_FIELDS],
    ])
  const pulls = (await Promise.all(people.map(list))).flatMap((rows) => rowsOf<Pull>(rows))
  const events = pulls.flatMap((pull) => {
    const failed = (pull.statusCheckRollup ?? []).filter((c) => checkOf(c).result === "failed")
    if (failed.length === 0 || !isOneOf(people, pull.author)) return []
    // A commit status has no end, so it counts from when it was set; without any time it is new.
    const times = failed.map((c) => timeOf(c.completedAt) || timeOf(c.startedAt))
    return [
      {
        key: `checks ${slug} ${pull.number} ${pull.headRefOid}`,
        at: times.includes(0) ? null : Math.max(...times),
        title: `PR #${Number(pull.number)}`,
        facts: {
          event: "pull_request.checks_failed",
          repository: slug,
          number: pull.number,
          title: pull.title,
          url: pull.url,
          branch: pull.headRefName,
          headSha: pull.headRefOid,
          author: pull.author?.login,
          failedChecks: failed.map((c) => checkOf(c).name),
        },
        pull: true,
      },
    ]
  })
  return { events, newest: 0 }
}

const READERS: Record<GithubEventName, (look: Look) => Promise<Found>> = {
  "issue.labeled": labeled,
  push: pushed,
  "pull_request.checks_failed": checksFailed,
}

const MINUTES_KEPT = 10
const logins = new Map<string, { login: string; until: number }>()

/** The account signed in to `gh`; null when it cannot say. `kept`: one it said minutes ago will do. */
export async function signedInLogin(ctx: Ctx, cwd: string, kept = false): Promise<string | null> {
  const known = logins.get(ctx.home)
  if (kept && known && known.until > Date.now()) return known.login
  const user = (await ghJson(ctx, cwd, ["api", "user"], "account").catch((error) => {
    if (kept) return null
    throw error
  })) as Person
  const login = textOf(user?.login) || null
  if (login) logins.set(ctx.home, { login, until: Date.now() + MINUTES_KEPT * 60_000 })
  return login
}

/** The repository's name on GitHub and its main branch; `named` is one the file gives as `owner/name`. */
export async function placeOnGithub(ctx: Ctx, cwd: string, named?: string): Promise<Place> {
  const fields = ["--json", "nameWithOwner,defaultBranchRef,url"]
  const args = ["repo", "view", ...(named ? [named] : []), ...fields]
  const view = (await ghJson(ctx, cwd, args, "repository")) as {
    nameWithOwner?: string
    defaultBranchRef?: { name?: string } | null
    url?: string
  }
  // `gh api` asks github.com, where a repository of the same name is another one.
  if (view.url !== undefined && !view.url.startsWith("https://github.com/"))
    throw Error("Events are read from github.com only, and this repository is elsewhere.")
  const slug = textOf(view.nameWithOwner)
  if (!/^[\w.-]+\/[\w.-]+$/.test(slug)) throw Error("gh could not say which repository this is.")
  return { cwd, slug, main: textOf(view.defaultBranchRef?.name) || "main" }
}

/** Everything the triggers listen for in these places since then, each event once, the oldest first. */
export async function readGithubEvents(
  ctx: Ctx,
  {
    triggers,
    places,
    people,
    since,
  }: {
    triggers: readonly Trigger[]
    places: readonly Place[]
    people: readonly string[]
    since: number
  },
): Promise<Found> {
  const reads = places.flatMap((place) =>
    triggers.flatMap((trigger) => {
      const event = githubEventOf(trigger)
      const named = filteredBy(trigger)
      if (event === null || named === null) return []
      const read = (args: readonly string[]) =>
        ghJson(ctx, place.cwd, args, `events of ${place.slug}`)
      return [READERS[event]({ read, place, named, people: people.map(loginOf), since })]
    }),
  )
  const found = await Promise.all(reads)
  const events = new Map(found.flatMap((each) => each.events).map((event) => [event.key, event]))
  return {
    events: [...events.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)),
    newest: Math.max(0, ...found.map(({ newest }) => newest)),
  }
}
