// Reading a ticket a task starts from, on the person's own machine: GitHub through their `gh`,
// GitLab through their `glab`. QualityLayer never signs in to another system itself (Max, 11 Nov), so
// a Jira or Confluence link is not read here: the task keeps the link and the agent reads it with its
// own tools. The ticket's text is untrusted data: it is quoted into a file of the task
// (ticket-file.ts), never run, and its images and attachments stay links (nothing is downloaded).

import { tmpdir } from "node:os"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { type Missing, refused } from "../next/refusal.ts"
import { run } from "../ship/pull-request-run.ts"
import { KIND_LABEL, type LinkKind, parseTicketLink, shortRef, type TicketLink } from "./links.ts"

export type Ticket = {
  kind: LinkKind
  url: string
  /** `GitHub issue #241`. */
  label: string
  title: string
  body: string
  comments: { author: string; body: string }[]
  attachments: { name: string; url: string }[]
  labels: string[]
  /** The ticket says it is a bug (a `bug` label). */
  bug: boolean
  /** Not read here (Jira, Confluence): the agent reads the link with its own tools. */
  linkOnly?: true
}

/** What QualityLayer read, as the App's preview and the CLI's reply show it. */
export type TicketPreview = Pick<
  Ticket,
  "kind" | "url" | "label" | "title" | "bug" | "linkOnly"
> & {
  comments: number
  attachments: number
  /** The site, for a link that is not read here. */
  host?: string
}

export const previewOf = (ticket: Ticket): TicketPreview => ({
  kind: ticket.kind,
  url: ticket.url,
  label: ticket.label,
  title: ticket.title,
  bug: ticket.bug,
  comments: ticket.comments.length,
  attachments: ticket.attachments.length,
  ...(ticket.linkOnly ? { linkOnly: true as const, host: new URL(ticket.url).host } : {}),
})

const NOT_A_TICKET =
  "QualityLayer starts tasks from GitHub issues and pull requests, GitLab issues and merge requests, Jira issues and Confluence pages, from an https link."

/** Read the ticket a link names. Every refusal names the move that settles it. */
export async function readTicket(ctx: Ctx, text: string): Promise<Result<Ticket>> {
  const link = parseTicketLink(text)
  if (link === null)
    return refused(`${NOT_A_TICKET} This link is not one of them.`, [
      {
        what: "a ticket link",
        move: 'paste the issue, pull request, Jira or Confluence link, or start from your own words: qualitylayer task start "<request>"',
      },
    ])
  if (link.kind === "github-issue" || link.kind === "github-pr") return readGitHub(ctx, link)
  if (link.kind === "gitlab-issue" || link.kind === "gitlab-mr") return readGitLab(ctx, link)
  // Jira and Confluence: the link only; the agent reads it with its own tools.
  const label = `${KIND_LABEL[link.kind]} ${link.ref}`
  return ok({
    kind: link.kind,
    url: link.url,
    label,
    title: label,
    body: "",
    comments: [],
    attachments: [],
    labels: [],
    bug: false,
    linkOnly: true,
  })
}

// ---------------------------------------------------------------- GitHub and GitLab, by their CLIs

/** A stage waits for its ticket this long at most, then goes on with the copy it has. */
const READ_MS = 10_000

type Cli = { program: "gh" | "glab"; install: string; login: string }
const GH: Cli = {
  program: "gh",
  install: "install GitHub's gh (https://cli.github.com)",
  login: "gh auth login",
}
const GLAB: Cli = {
  program: "glab",
  install: "install GitLab's glab (https://gitlab.com/gitlab-org/cli)",
  login: "glab auth login",
}

const SIGNED_OUT =
  /auth login|not logged in|no token|bad credentials|401 unauthorized|HTTP 401|authentication (failed|required)/i

/** What a signed-out gh or glab means for the person, in place of its own help; null for any other failure. */
export function signedOutWords(program: "gh" | "glab", said: string, what: string): string | null {
  if (!SIGNED_OUT.test(said)) return null
  const name = program === "gh" ? "GitHub" : "GitLab"
  return `${name} CLI is not signed in. Run ${program} auth login to read the ${what}.`
}

const ownWords = (link: TicketLink): Missing => ({
  what: "the request in your own words",
  move: `qualitylayer task start "<request>" --from ${link.url}: the task keeps the link and your words`,
})

async function cliJson(
  ctx: Ctx,
  cli: Cli,
  link: TicketLink,
  args: string[],
): Promise<Result<Record<string, unknown>>> {
  // Reading by URL needs no checkout; the temporary folder keeps the CLI out of any repository's config.
  const done = await run(ctx, tmpdir(), [cli.program, ...args], READ_MS).catch(
    (cause: unknown) => ({
      code: -1,
      stdout: "",
      stderr: cause instanceof Error ? cause.message : String(cause),
    }),
  )
  if (done === null)
    return refused(
      `${cli.program} is not installed, so the ${KIND_LABEL[link.kind]} cannot be read.`,
      [{ what: cli.program, move: `${cli.install}, then ${cli.login}` }, ownWords(link)],
    )
  if (done.code !== 0) {
    const said = done.stderr.trim().split("\n").slice(0, 3).join(" ").slice(0, 300)
    const signedOut = signedOutWords(
      cli.program,
      said,
      KIND_LABEL[link.kind].replace(/^Git(Hub|Lab) /, ""),
    )
    const raw = `${cli.program} could not read ${link.url}${said ? `: ${said}` : ""}`
    return refused(signedOut ?? raw, [
      signedOut
        ? { what: `a ${cli.program} login for ${link.host}`, move: cli.login }
        : { what: "access to the ticket", move: `check the link opens for you, and ${cli.login}` },
      ownWords(link),
    ])
  }
  try {
    const parsed = JSON.parse(done.stdout) as unknown
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed))
      return ok(parsed as Record<string, unknown>)
  } catch {
    /* answered below */
  }
  return refused(`${cli.program} answered something other than the ticket for ${link.url}.`, [
    { what: `a current ${cli.program}`, move: `update ${cli.program}` },
    ownWords(link),
  ])
}

const str = (value: unknown): string => (typeof value === "string" ? value : "")
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined

async function readGitHub(ctx: Ctx, link: TicketLink): Promise<Result<Ticket>> {
  const read = await cliJson(ctx, GH, link, [
    link.kind === "github-pr" ? "pr" : "issue",
    "view",
    link.url,
    "--json",
    "number,title,body,url,labels,comments",
  ])
  if (!read.ok) return read
  const data = read.data
  const labels = list(data.labels)
    .map((label) => str(field(label, "name")))
    .filter(Boolean)
  // GitHub answers an issue number that is a pull request (and the other way round) with its own link.
  const said = parseTicketLink(str(data.url))
  const named = said?.repo === link.repo && said?.ref === link.ref ? said : link
  return ok({
    kind: named.kind,
    url: named.url,
    label: `${KIND_LABEL[named.kind]} ${shortRef(named)}`,
    title: str(data.title).trim() || `${KIND_LABEL[named.kind]} ${shortRef(named)}`,
    body: str(data.body),
    comments: list(data.comments).map((comment) => ({
      author: str(field(field(comment, "author"), "login")) || "someone",
      body: str(field(comment, "body")),
    })),
    attachments: [],
    labels,
    bug: labels.some((label) => /^(bug|type: ?bug|kind\/bug)$/i.test(label)),
  })
}

/**
 * The comments of `glab … view --comments`: `Notes`, or `Discussions` where a newer one answers. Not the
 * notes only the project's members may read (`confidential` before GitLab 15.5): the ticket's file is no
 * place for them.
 */
const gitLabComments = (data: Record<string, unknown>): Ticket["comments"] =>
  [
    ...list(data.Notes),
    ...list(data.Discussions).flatMap((discussion) => list(field(discussion, "notes"))),
  ]
    .filter(
      (note) => !["system", "internal", "confidential"].some((is) => field(note, is) === true),
    )
    .map((note) => ({
      author: str(field(field(note, "author"), "username")) || "someone",
      body: str(field(note, "body")),
    }))

async function readGitLab(ctx: Ctx, link: TicketLink): Promise<Result<Ticket>> {
  const read = await cliJson(ctx, GLAB, link, [
    link.kind === "gitlab-mr" ? "mr" : "issue",
    "view",
    link.url,
    "--comments",
    "--per-page",
    "100",
    "--output",
    "json",
  ])
  if (!read.ok) return read
  const data = read.data
  const labels = list(data.labels).map(str).filter(Boolean)
  return ok({
    kind: link.kind,
    url: str(data.web_url) || link.url,
    label: `${KIND_LABEL[link.kind]} ${shortRef(link)}`,
    title: str(data.title).trim() || `${KIND_LABEL[link.kind]} ${shortRef(link)}`,
    body: str(data.description),
    comments: gitLabComments(data),
    attachments: [],
    labels,
    bug: labels.some((label) => /^(bug|type::bug|kind::bug)$/i.test(label)),
  })
}
