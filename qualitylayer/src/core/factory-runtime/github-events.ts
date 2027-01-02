// What happened on GitHub that a trigger listens for, read with the person's own `gh`: who did it counts,
// and no model is asked.

import type { Ctx } from "../../ctx.ts"
import type { FactoryAutomationDef } from "../../factory-contracts.ts"
import { type GhPage, ghJson, ghPage } from "../gh-json.ts"
import { checkOf, type GhCheck } from "../ship/pr-record.ts"
import { clipText } from "../task/items-helpers.ts"
import { filteredBy, type GithubEventName, githubEventOf, loginOf } from "./github-event-names.ts"

type Trigger = FactoryAutomationDef["triggers"][number]

export type GithubEvent = {
  /** The list it stands in: labels, pushes to one branch or failed checks, each of one repository. */
  source: string
  /** What it is there: the event's number, or the pull request's. */
  name: string
  /** When it happened by GitHub's clock; for a failed check the commit, since a pull request has one at a time. */
  mark: number | string
  /** The same for the same event, whenever it is read. */
  key: string
  /** GitHub's time of it, for the order. */
  at: number
  /** What a task for it is called: numbers only, nothing anyone wrote. */
  title: string
  /** What the agent reads of it, inside the envelope only. */
  facts: Record<string, unknown>
  /** It is about a pull request, which a round may then act on. */
  pull: boolean
  /** The issue or pull request it is about; empty for a push, which is about its branch. */
  about: string
  /** Whether it still holds: the issue is open and has the label from this event. */
  holds: boolean
}

/** What a look read of one source: `newest` is the time of its latest entry, whoever it is by. */
export type Found = { source: string; events: GithubEvent[]; newest: number }

/** GitHub lists some events late: two looks at one source overlap by that much. */
export const OVERLAP_MS = 10 * 60_000

/** One repository to look into: `slug` is its name on GitHub, `cwd` where `gh` runs. */
export type Place = { cwd: string; slug: string; main: string }
type Look = {
  /** What the trigger's filter names. */
  named: readonly string[]
  read: (args: readonly string[]) => Promise<unknown>
  page: (path: string) => Promise<GhPage>
  place: Place
  people: readonly string[]
  /** The newest entry an earlier look read there; undefined for the first look. */
  newestOf: (source: string) => number | undefined
}

const BODY_MAX = 20_000
const PAGE = 100
/** Run now looks back over 1,000 changes of a list; a look reads all since the last one, so none is lost. */
const PAGES_MAX = 10

const textOf = (value: unknown): string => (typeof value === "string" ? value : "")
const timeOf = (value: unknown): number => Math.max(0, Date.parse(textOf(value)) || 0)
const latestOf = (times: readonly number[]): number => Math.max(0, ...times)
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
    state?: string
    labels?: { name?: string }[]
  }
}

/** A list, the newest first, back to where the last look at it ended; the first one reads the newest alone. */
async function rowsBack<T>(
  { page, newestOf }: Look,
  source: string,
  path: string,
  at: (row: T | undefined) => number,
): Promise<T[]> {
  const found: T[] = []
  const pagesMax = newestOf(source) === 0 ? PAGES_MAX : Number.POSITIVE_INFINITY
  let next: string | undefined = path
  for (let pages = 0; next !== undefined && pages < pagesMax; pages++) {
    const answer: GhPage = await page(next)
    found.push(...rowsOf<T>(answer.rows))
    const since = (newestOf(source) ?? at(found[0])) - OVERLAP_MS
    next = at(found.at(-1)) < since ? undefined : answer.next
  }
  return found
}

/** The events that set a label last: who set it before someone took it off no longer counts. */
function settingLast(rows: readonly IssueEvent[]): Set<number> {
  const last = new Map<string, number>()
  for (const { id, event, label, issue } of rows.toReversed())
    if (event === "labeled") last.set(`${issue?.number} ${label?.name}`, id)
  return new Set(last.values())
}

async function labeled(look: Look): Promise<Found[]> {
  const labels = look.named.map((label) => label.toLowerCase())
  const wanted = (name: string) => labels.length === 0 || labels.includes(name.toLowerCase())
  const { slug } = look.place
  const source = `label ${slug}`
  const path = `repos/${slug}/issues/events?per_page=${PAGE}`
  const rows = await rowsBack<IssueEvent>(look, source, path, (row) => timeOf(row?.created_at))
  const last = settingLast(rows)
  const events = rows.flatMap(({ id, event, actor, created_at, label, issue }) => {
    const name = textOf(label?.name)
    const counts = event === "labeled" && issue !== undefined && !issue.pull_request && wanted(name)
    if (!counts || !isOneOf(look.people, actor)) return []
    const at = timeOf(created_at)
    return [
      {
        ...{ source, name: String(id), mark: at, key: `${source} ${id}`, at },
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
        about: String(issue.number),
        holds:
          last.has(id) &&
          issue.state === "open" &&
          (issue.labels ?? []).some((each) => each.name === name),
      },
    ]
  })
  return [{ source, events, newest: latestOf(rows.map((row) => timeOf(row.created_at))) }]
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

function pushed(look: Look): Promise<Found[]> {
  const { place, people, named } = look
  const { slug, main } = place
  const branches = named.length > 0 ? named : [main]
  const changesOf = async (branch: string): Promise<Found> => {
    const source = `push ${slug} ${branch}`
    const ref = encodeURIComponent(`refs/heads/${branch}`)
    const path = `repos/${slug}/activity?ref=${ref}&per_page=${PAGE}`
    const rows = await rowsBack<Push>(look, source, path, (row) => timeOf(row?.timestamp))
    const events = rows
      .filter((row) => CHANGES.includes(row.activity_type) && isOneOf(people, row.actor))
      .map(({ id, actor, before, after, timestamp, activity_type }): GithubEvent => {
        const at = timeOf(timestamp)
        return {
          ...{ source, name: String(id), mark: at, key: `${source} ${id}`, at },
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
          about: "",
          holds: true,
        }
      })
    return { source, events, newest: latestOf(rows.map((row) => timeOf(row.timestamp))) }
  }
  return Promise.all(branches.map(changesOf))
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

async function checksFailed({ read, place, people }: Look): Promise<Found[]> {
  const { slug } = place
  const source = `checks ${slug}`
  const list = (login: string) =>
    read([
      ...["pr", "list", "--repo", slug, "--state", "open", "--author", authorArg(login)],
      ...["--limit", "200", "--json", PULL_FIELDS],
    ])
  const pulls = (await Promise.all(people.map(list))).flatMap((rows) => rowsOf<Pull>(rows))
  const events = pulls.flatMap((pull) => {
    const failed = (pull.statusCheckRollup ?? []).filter((c) => checkOf(c).result === "failed")
    if (failed.length === 0 || !isOneOf(people, pull.author)) return []
    const [name, mark] = [String(pull.number), pull.headRefOid]
    return [
      {
        ...{ source, name, mark, key: `${source} ${name} ${mark}` },
        // A commit status has no end, so the time it was set stands for it.
        at: latestOf(failed.map((c) => timeOf(c.completedAt) || timeOf(c.startedAt))),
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
        about: name,
        holds: true,
      },
    ]
  })
  return [{ source, events, newest: 0 }]
}

const READERS: Record<GithubEventName, (look: Look) => Promise<Found[]>> = {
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

/** What a report on a labelled issue needs and cannot look up itself: its comments and the other issues by title. */
export async function aroundIssues(ctx: Ctx, cwd: string, events: readonly GithubEvent[]) {
  const labelled = events.filter(({ facts }) => facts.event === "issue.labeled")
  if (labelled.length === 0) return {}
  const read = async (slug: string, args: string[]) =>
    ghJson(ctx, cwd, [...args, "--repo", slug], `issues of ${slug}`).catch(() => undefined)
  const slugs = new Set(labelled.map(({ facts }) => textOf(facts.repository)))
  const fields = ["--json", "number,title,state,url"]
  return {
    comments: await Promise.all(
      labelled.map(({ facts: { repository, number } }) =>
        read(textOf(repository), ["issue", "view", String(number), "--json", "number,comments"]),
      ),
    ),
    otherIssues: await Promise.all(
      [...slugs].map((slug) =>
        read(slug, ["issue", "list", "--state", "all", "--limit", "200", ...fields]),
      ),
    ),
  }
}

/** What the triggers listen for in these places, each source once and each event once in it. */
export async function readGithubEvents(
  ctx: Ctx,
  {
    triggers,
    places,
    ...look
  }: Pick<Look, "newestOf" | "people"> & {
    triggers: readonly Trigger[]
    places: readonly Place[]
  },
): Promise<Found[]> {
  const people = look.people.map(loginOf)
  const reads = places.flatMap((place) =>
    triggers.flatMap((trigger) => {
      const event = githubEventOf(trigger)
      const named = filteredBy(trigger)
      if (event === null || named === null) return []
      const what = `events of ${place.slug}`
      const read = (args: readonly string[]) => ghJson(ctx, place.cwd, args, what)
      const page = (path: string) => ghPage(ctx, place.cwd, path, what)
      return [READERS[event]({ ...look, people, read, page, place, named })]
    }),
  )
  const sources = new Map<string, Found>()
  for (const { source, events, newest } of (await Promise.all(reads)).flat()) {
    const before = sources.get(source)
    const each = new Map([...(before?.events ?? []), ...events].map((event) => [event.key, event]))
    sources.set(source, {
      source,
      events: [...each.values()],
      newest: latestOf([before?.newest ?? 0, newest]),
    })
  }
  return [...sources.values()]
}
