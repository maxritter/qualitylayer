// The Share card in the demo: a link nobody else can open, kept in this tab.

import { exportName } from "../../core/export/prepare.ts"
import { linkId } from "../../core/share/link.ts"
import type { SharedComment, ShareState } from "../../core/share/types.ts"
import { json } from "./fetch-json.ts"
import { createDemoLinks, refusedShare } from "./share-links.ts"

const DAY = 86_400_000
export const SHARE =
  /^\/api\/(task|project)s\/([^/]+)\/(?:artifacts\/([^/]+)\/share|share\/([a-z0-9-]+))(\/file|\/received)?$/

export const DEMO_SHARED_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Delivery notes on the invoice</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 24px;color:#171717}h1{font-size:28px;line-height:1.2}</style></head><body><h1>Delivery notes on the invoice</h1><p>Each invoice shows the notes the driver left, under the line they belong to.</p><h2>What changes</h2><ul><li>Notes appear on the PDF and in the web view.</li><li>An empty note takes no space.</li></ul></body></html>`

/** What the person wrote on the demo's Plan and is still open. */
const OPEN: SharedComment[] = [
  {
    remark: "Say how long an order may wait.",
    section: "The cases that make it hard",
    quote: "The bank is down for an hour",
  },
  {
    remark: "Can support see these orders in one list?",
    section: "The cases that make it hard",
    quote: "nobody pays again",
  },
  { remark: "Does the key also cover a refund?", section: "How it works" },
]
/** What somebody else wrote on a page they shared: `?sharing-received`. */
const RECEIVED: SharedComment[] = [
  {
    remark: "Can this say how long that takes?",
    quote: "nobody pays again",
  },
  {
    remark: "Ten seconds, or less on a phone?",
    section: "What happens when the bank does not answer",
  },
  { remark: "My notes say the bank sends three.", quote: "The bank reports twice" },
]

/** Written in another window while the card is open: `?sharing-comment`. */
const LATE: SharedComment = {
  remark: "Name the two hours here.",
  section: "The cases that make it hard",
}

type Links = ReturnType<typeof createDemoLinks>
type Shares = {
  links: Links
  received: boolean
  /** The page seems to hold a key: `?sharing-secret`. */
  secret: boolean
  /** The page is read late, or not at all: `?sharing-look=slow` or `failed`. */
  look: string | null
  late: { comes: boolean; told: boolean }
  /** Files that came with a page were renamed: `?sharing-renamed`. */
  renamed: boolean
  /** Files beside the page do not go along: `?sharing-omitted`. */
  omitted: boolean
  made: Map<string, NonNullable<ShareState["link"]>>
}

const kindOf = (key: string): ShareState["kind"] => {
  if (key.endsWith("/share/plan")) return "plan"
  return key.endsWith("/share/verify") ? "verify" : "artifact"
}

function stateOf(
  { links, received, omitted, made, late }: Shares,
  key: string,
  title: string,
): ShareState {
  const written = late.told ? [...OPEN, LATE] : OPEN
  const comments = kindOf(key) === "plan" ? written : []
  const link = made.get(key) ?? null
  const deleting = links.deleting(key)
  return {
    ...{ kind: kindOf(key), key: links.hasKey(), earlier: 0, changed: false, round: 1 },
    link: link !== null && links.has(linkId(link.url)) ? link : null,
    ...(deleting.length > 0 ? { deleting } : {}),
    ...{ comments, commentsMark: String(comments.length) },
    ...{ staleComments: comments.length > 0 ? 1 : 0 },
    contents: {
      ...{ pages: [title], files: 1, variations: 0, notes: 0, comments: comments.length },
      designs: kindOf(key) === "plan" ? ["order-payments.html", "payment-pending.html"] : [],
    },
    ...(omitted ? { omitted: ["AGENTS.md", "notes/CLAUDE.md", "2 files no page is made of"] } : {}),
    ...(received ? { received: { at: Date.now() - DAY, comments: RECEIVED } } : {}),
  }
}

/** With a key it ends when the person said; without one after three days, and somebody can claim it. */
function newLink(shares: Shares, key: string, title: string, asked: Record<string, unknown>): void {
  const { links, made } = shares
  const now = Date.now()
  const { password, days = 7 } = asked
  const own = links.hasKey()
  const day = now - (now % DAY) + DAY / 2
  const ends = own && days === null ? null : day + (own ? Number(days) : 4) * DAY
  const url = `https://quiet-harbour-${(made.size + 10).toString(16)}.shipstatic.com/`
  made.set(key, {
    ...{ url, at: now, ends },
    ...(typeof password === "string" ? { password } : {}),
    ...(own ? { deletable: true as const } : { claim: "https://my.shipstatic.com/claim/demo" }),
  })
  const [scope, id = ""] = key.split("/").slice(2)
  const project = scope === "tasks" ? (id.split("~")[0] ?? id) : id
  links.add({
    ...{ id: linkId(url), url, page: key, title, projectId: project, projectName: project },
    ...{ kind: kindOf(key), round: 1, pages: 1, at: now, ends, deletable: own },
    ...(typeof password === "string"
      ? { locked: true, passwordKnown: true as const }
      : { locked: false }),
  })
}

export function demoSharesFrom(search: string): Shares {
  const asked = new URLSearchParams(search)
  return {
    links: createDemoLinks(search),
    received: asked.has("sharing-received"),
    secret: asked.has("sharing-secret"),
    omitted: asked.has("sharing-omitted"),
    renamed: asked.has("sharing-renamed"),
    look: asked.get("sharing-look"),
    late: { comes: asked.has("sharing-comment"), told: false },
    made: new Map(),
  }
}

export type Asked = { url: URL; method: string; body: () => Promise<Record<string, unknown>> }

const CONFIRM = "demo-key"
/** Nothing leaves with a key in it until the person said so. */
const keyIn = (shares: Shares, { confirm }: Record<string, unknown>): Response | null =>
  !shares.secret || confirm === CONFIRM
    ? null
    : refusedShare("secret", "This page seems to contain a key.", {
        found: [{ what: "a GitHub token", where: "in a comment on “The cases that make it hard”" }],
        confirm: CONFIRM,
      })

/** The first time something leaves, one more comment is there than the card showed. */
function otherComments({ late }: Shares, { comments }: Record<string, unknown>): Response | null {
  if (!late.comes || late.told || comments === false) return null
  late.told = true
  return refusedShare("comments_changed", "Your comments changed.")
}

/** Before any file but the whole HTML page is written. */
export const checkAnswer = async (shares: Shares, { body }: Asked): Promise<Response> =>
  keyIn(shares, await body()) ?? json({ ok: true })

export async function shareAnswer(
  shares: Shares,
  { url, method, body }: Asked,
  match: RegExpExecArray,
) {
  const [, , , file, step = "", part] = match
  const name = decodeURIComponent(file ?? step)
  const title =
    name
      .replace(/\.html$/, "")
      .split("/")
      .at(-1) ?? "Page"
  if (part === "/received")
    return json({
      ok: true,
      received: shares.received ? { at: Date.now() - DAY, comments: RECEIVED } : null,
      ...(shares.renamed
        ? { renamed: ["CLAUDE.md", "sub/AGENTS.md"], unsure: ["GEMINI.md"], beside: "tests" }
        : {}),
      live: stateOf(shares, url.pathname.replace(/\/received$/, ""), title).link,
    })
  const asked = method === "POST" ? await body() : null
  const stopped = asked && (otherComments(shares, asked) ?? keyIn(shares, asked))
  if (stopped) return stopped
  if (part === "/file")
    return json({
      ok: true,
      name: `${exportName(title)}.html`,
      type: "text/html;charset=utf-8",
      base64: btoa(DEMO_SHARED_PAGE),
    })
  if (asked === null && shares.look === "failed")
    return refusedShare("refused", "This page could not be read.")
  if (asked === null && shares.look === "slow") await new Promise((done) => setTimeout(done, 3000))
  if (asked) newLink(shares, url.pathname, title, asked)
  return json({ ok: true, ...stateOf(shares, url.pathname, title) })
}
