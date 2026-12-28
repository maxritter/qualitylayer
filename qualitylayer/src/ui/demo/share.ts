// Share and Open shared in the demo: a link nobody else can open, kept in this tab, and two pages
// to open that somebody else might have sent. Nothing leaves the browser.

import type { KnownShare, ShareReason } from "../../core/share/types.ts"
import type { DemoPages } from "./fetch-artifacts.ts"
import { json } from "./fetch-json.ts"
import { DEMO_TASK_ID } from "./identity.ts"
import { type Asked, checkAnswer, demoSharesFrom, SHARE, shareAnswer } from "./share-card.ts"
import { refusedShare as refused } from "./share-links.ts"
import { demoDesign, demoShared, demoSharedPage } from "./shared-pages.ts"

const LINK = /^https:\/\/[a-z0-9-]+\.shipstatic\.com(?:[/?#]\S*)?$/i
/** A link with one of these words in it: it asks for the password below, it is over, or it holds the next version. */
const LOCKED = "locked"
const ENDED = "ended"
const AGAIN = "again"
export const DEMO_LINK_OPENS_WITH = "harbour-moon"

/** The first artifact of the first project that has one. */
async function firstArtifact(pages: DemoPages | undefined, asked?: unknown) {
  const projects = (await pages?.artifactsOverview())?.projects ?? []
  const some = projects.filter(({ personal }) => personal.length > 0)
  const project = some.find(({ id }) => id === asked) ?? some[0]
  const artifact = project?.personal[0]
  return project && artifact ? { project, artifact } : null
}

/** The next version of a page the demo has: it can take that one's place or stand beside it. */
async function nextVersion(pages: DemoPages | undefined): Promise<Response> {
  const here = await firstArtifact(pages)
  const known: KnownShare[] =
    here === null
      ? []
      : [
          {
            ...{ kind: "artifact", project: here.project.id, projectName: here.project.id },
            ...{ title: here.artifact.title, file: here.artifact.file, round: 1 },
            ...{ relation: "newer", changedHere: false, earlier: "history" },
          },
        ]
  const title = here?.artifact.title ?? "Delivery notes on the invoice"
  return json({ ok: true, ...demoDesign("again", { title, round: 2, known }) })
}

function linkRefusal(link: string, password: unknown): [ShareReason, string] | null {
  if (!LINK.test(link.trim()))
    return [
      "not_a_link",
      "This is not a ShipStatic link. Save the page and choose the file instead.",
    ]
  if (link.includes(ENDED)) return ["ended", "This link has ended. Ask for a new one."]
  if (!link.includes(LOCKED) || password === DEMO_LINK_OPENS_WITH) return null
  return password
    ? ["wrong_password", "That is not the password."]
    : ["password", "This page asks for a password."]
}

async function lookedAt({ body }: Asked, pages: DemoPages | undefined): Promise<Response> {
  const { link, password } = await body()
  // A file has no link: the demo shows a design for any.
  if (typeof link !== "string") return json({ ok: true, ...demoDesign("file") })
  const refusal = linkRefusal(link, password)
  if (refusal !== null) return refused(...refusal)
  return link.includes(AGAIN) ? nextVersion(pages) : json({ ok: true, ...demoShared(link) })
}

/** Opening goes to what the demo has: its own task for a plan, a project's first artifact for a page. */
async function opened({ body }: Asked, pages: DemoPages | undefined): Promise<Response> {
  const asked = await body()
  if (asked.as === "plan")
    return json({
      ...{ ok: true, kind: "task", project: DEMO_TASK_ID.split("~")[0], task: DEMO_TASK_ID },
      ...{ title: "Delivery notes on the invoice", replaced: asked.over !== undefined },
    })
  const first = await firstArtifact(pages, asked.project)
  if (first === null) return refused("refused", "Open a project to use this action.")
  const { name, file, title } = first.artifact
  return json({
    ...{ ok: true, kind: "artifact", project: first.project.id, name, file, title },
    replaced: asked.over !== undefined,
  })
}

/** Answers the requests of Share, Settings › Sharing and Open shared; null for any other. */
export function createDemoShare(search: string) {
  const shares = demoSharesFrom(search)
  return async (request: Asked, pages: DemoPages | undefined): Promise<Response | null> => {
    const { pathname } = request.url
    const share = SHARE.exec(pathname)
    if (share) return shareAnswer(shares, request, share)
    if (pathname === "/api/export/check") return checkAnswer(shares, request)
    if (pathname.startsWith("/api/share/"))
      return shares.links.answer(request.url, request.method, request.body)
    if (pathname === "/api/shared/preview") return lookedAt(request, pages)
    if (pathname === "/api/shared/page" || pathname === "/api/shared/file")
      return json({ ok: true, html: demoSharedPage(request.url.searchParams.get("ticket")) })
    return pathname === "/api/shared/open" ? opened(request, pages) : null
  }
}
