// Share and Open shared in the demo: a link nobody else can open, kept in this tab, and two pages
// to open that somebody else might have sent. Nothing leaves the browser.

import { exportName } from "../../core/export/prepare.ts"
import type { SharePreview, ShareReason, ShareState } from "../../core/share/types.ts"
import type { DemoPages } from "./fetch-artifacts.ts"
import { json } from "./fetch-json.ts"
import { DEMO_TASK_ID } from "./identity.ts"

const DAY = 86_400_000
const SHARE =
  /^\/api\/(task|project)s\/([^/]+)\/(?:artifacts\/([^/]+)\/share|share\/([a-z0-9-]+))(\/file)?$/
const LINK = /^https:\/\/[a-z0-9-]+\.shipstatic\.com(?:[/?#]\S*)?$/i
/** A link with this word in it asks for the password below, so the demo can show both. */
const LOCKED = "locked"
export const DEMO_SHARE_PASSWORD = "harbour-moon"

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Delivery notes on the invoice</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 24px;color:#171717}h1{font-size:28px;line-height:1.2}</style></head><body><h1>Delivery notes on the invoice</h1><p>Each invoice shows the notes the driver left, under the line they belong to.</p><h2>What changes</h2><ul><li>Notes appear on the PDF and in the web view.</li><li>An empty note takes no space.</li></ul></body></html>`

const refused = (reason: ShareReason, message: string) =>
  json({ ok: false, error: { code: "share_refused", reason, message } }, 422)

const shares = new Map<string, NonNullable<ShareState["link"]>>()

const kindOf = (key: string): ShareState["kind"] => {
  if (key.endsWith("/share/plan")) return "plan"
  return key.endsWith("/share/verify") ? "verify" : "artifact"
}

const stateOf = (key: string, title: string): ShareState => ({
  kind: kindOf(key),
  link: shares.get(key) ?? null,
  changed: false,
  round: 1,
  contents: { pages: [title], files: 1, designs: [], variations: 0, notes: 0, comments: 0 },
})

function newLink(key: string, password: unknown): void {
  const now = Date.now()
  shares.set(key, {
    url: `https://quiet-harbour-${(shares.size + 10).toString(16)}.shipstatic.com/`,
    at: now,
    ends: now - (now % DAY) + 4.5 * DAY,
    ...(typeof password === "string" ? { password } : {}),
    claim: "https://my.shipstatic.com/claim/demo",
  })
}

type Asked = { url: URL; method: string; body: () => Promise<Record<string, unknown>> }

async function shareAnswer({ url, method, body }: Asked, match: RegExpExecArray) {
  const [, , , file, step = "", asFile] = match
  const name = decodeURIComponent(file ?? step)
  const title =
    name
      .replace(/\.html$/, "")
      .split("/")
      .at(-1) ?? "Page"
  if (asFile)
    return json({
      ok: true,
      name: `${exportName(title)}.html`,
      type: "text/html;charset=utf-8",
      base64: btoa(PAGE),
    })
  if (method === "POST") newLink(url.pathname, (await body()).password)
  return json({ ok: true, ...stateOf(url.pathname, title) })
}

const preview = (plan: boolean, bytes: number): SharePreview => ({
  ticket: plan ? "demo-plan" : "demo-page",
  kind: plan ? "plan" : "artifact",
  title: "Delivery notes on the invoice",
  purpose: plan ? "" : "The driver's notes under the line they belong to",
  round: plan ? 2 : 1,
  sharedAt: Date.now() - DAY,
  bytes,
  contents: {
    ...{ pages: ["Delivery notes on the invoice"], files: 1 },
    ...{ designs: plan ? ["invoice.html"] : [], variations: plan ? 0 : 2, notes: 0, comments: 1 },
  },
  omitted: [],
  comments: [{ remark: "Should the note show on the reminder too?", section: "What changes" }],
  ways: plan ? ["plan", "page"] : ["page"],
  known: [],
})

async function lookedAt({ body }: Asked): Promise<Response> {
  const { link, password } = await body()
  // A file has no link: the demo shows the page of an artifact for any.
  if (typeof link !== "string") return json({ ok: true, ...preview(false, 48_000) })
  if (!LINK.test(link.trim()))
    return refused(
      "not_a_link",
      "This is not a ShipStatic link. Save the page and choose the file instead.",
    )
  if (!link.includes(LOCKED)) return json({ ok: true, ...preview(true, 61_000) })
  if (!password) return refused("password", "This page asks for a password.")
  return password === DEMO_SHARE_PASSWORD
    ? json({ ok: true, ...preview(true, 61_000) })
    : refused("wrong_password", "That is not the password.")
}

/** Opening goes to what the demo has: its own task for a plan, a project's first artifact for a page. */
async function opened({ body }: Asked, pages: DemoPages | undefined): Promise<Response> {
  const asked = await body()
  if (asked.as === "plan")
    return json({
      ...{ ok: true, kind: "task", project: DEMO_TASK_ID.split("~")[0], task: DEMO_TASK_ID },
      ...{ title: "Delivery notes on the invoice", replaced: false },
    })
  const projects = (await pages?.artifactsOverview())?.projects ?? []
  const project = projects.find(({ id }) => id === asked.project) ?? projects[0]
  const artifact = project?.personal[0]
  if (!project || !artifact) return refused("refused", "Open a project to use this action.")
  const { name, file, title } = artifact
  return json({
    ...{ ok: true, kind: "artifact", project: project.id, name, file, title, replaced: false },
  })
}

/** The answer to a request of Share or Open shared; null for any other. */
export async function demoShareAnswer(
  request: Asked,
  pages: DemoPages | undefined,
): Promise<Response | null> {
  const { pathname } = request.url
  const share = SHARE.exec(pathname)
  if (share) return shareAnswer(request, share)
  if (pathname === "/api/shared/preview") return lookedAt(request)
  if (pathname === "/api/shared/page" || pathname === "/api/shared/file")
    return json({ ok: true, html: PAGE })
  return pathname === "/api/shared/open" ? opened(request, pages) : null
}
