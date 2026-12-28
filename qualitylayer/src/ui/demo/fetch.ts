// The few App requests that go to the server directly rather than through the `Api` the demo hands
// in: the review request's (`turn/RequestReviewParts.tsx`) and the machine dialogs' (`machines/machines-api.ts`).
// The demo has no server, so they are answered here, in the page; every other request goes on as it
// would. Nothing leaves the browser.

import { demoCanvas } from "./asset-canvas.ts"
import type { createDemoBoard } from "./board.ts"
import { type DemoPages, demoArtifactAnswer } from "./fetch-artifacts.ts"
import { demoBoardAnswer } from "./fetch-board.ts"
import { demoFactoryAnswer } from "./fetch-factories.ts"
import { json } from "./fetch-json.ts"
import { demoMachineAnswer } from "./fetch-machines.ts"
import { REPORT_RUN } from "./identity.ts"
import { createDemoOutsideApproval } from "./outside-approval.ts"
import { demoPageEdit } from "./page-edit.ts"
import { DEMO_PAGES } from "./pages/index.ts"
import { demoProductLibrary } from "./product-library.ts"
import { refusalWords } from "./refusal.ts"
import { createDemoShare } from "./share.ts"

const DEMO_PULL_REQUEST = {
  ok: true,
  ticket: {
    kind: "github-pr",
    url: "https://github.com/acme/platform/pull/431",
    label: "Pull request #431",
    title: "Usage export as CSV",
    bug: false,
    comments: 3,
    attachments: 0,
  },
}

const requestHref = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url

const requestMethod = (input: RequestInfo | URL, init?: RequestInit): string =>
  (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()

function matchDemoEndpoint(
  pathname: string,
  method: string,
  approval: ReturnType<typeof createDemoOutsideApproval>,
): Response | null {
  const outside = /^\/api\/tasks\/([^/]+)\/outside-approval$/.exec(pathname)
  if (outside !== null) {
    const task = decodeURIComponent(outside[1] as string)
    return json({ ok: true, ...(method === "GET" ? approval.read(task) : approval.send(task)) })
  }
  const simple: Record<string, unknown> = {
    "/api/machines/hosts": { ok: true, hosts: [] },
    ...(method === "GET" ? { "/api/machines/pairings": { ok: true, pairings: [] } } : {}),
    // Without a board adapter the Board pairs no machines; with one, `demoAnswers` names Studio Mac.
    ...(method === "GET" ? { "/api/machines": { ok: true, machines: [] } } : {}),
    ...(method === "GET" ? { "/api/schedules": { ok: true, schedules: [] } } : {}),
  }
  if (Object.hasOwn(simple, pathname)) return json(simple[pathname])
  if (/^\/api\/machines\/[^/]+\/sessions$/.test(pathname)) return json({ ok: true, running: 1 })
  return pathname.startsWith("/api/schedules") ? json({ ok: true, cancelled: true }) : null
}

async function requestBody(input: RequestInfo | URL, init?: RequestInit) {
  try {
    if (typeof init?.body === "string") return JSON.parse(init.body) as Record<string, unknown>
    if (input instanceof Request && input.method !== "GET") return await input.clone().json()
  } catch {}
  return {}
}

type DemoBoard = ReturnType<typeof createDemoBoard>

const CANVAS = /\/artifacts\/[^/]+\/(canvas|canvas-picture|selection|product-context|plan-still)$/

/** Edit on a page: one text at a time, kept in this tab. */
async function editAnswer(
  pages: DemoPages | undefined,
  url: URL,
  body: () => Promise<Record<string, unknown>>,
): Promise<Response | null> {
  if (pages === undefined) return null
  try {
    const done = await demoPageEdit(url.pathname, body, pages)
    return done === null ? null : json({ ok: true, ...done })
  } catch (reason) {
    return json({ ok: false, error: { code: "bad_args", message: refusalWords(reason) } }, 400)
  }
}

/** An artifact's canvas, its selection and its pictures; a Plan's kept still is not in the demo. */
async function canvasAnswer(
  canvas: ReturnType<typeof demoCanvas>,
  url: URL,
  body: () => Promise<Record<string, unknown>>,
): Promise<Response | null> {
  if (!CANVAS.test(url.pathname)) return null
  if (url.pathname.endsWith("/plan-still")) return new Response(null, { status: 404 })
  try {
    return json({ ok: true, ...(await canvas(url, await body())) })
  } catch (reason) {
    return json({ ok: false, error: { code: "bad_args", message: refusalWords(reason) } }, 400)
  }
}

async function reportAnswer({ pathname, searchParams }: URL): Promise<Response | null> {
  if (pathname !== "/api/factories/runs/report") return null
  return searchParams.get("runId") === REPORT_RUN
    ? json({ ok: true, html: await DEMO_PAGES["pull-requests/report"]() })
    : json({ ok: false, error: { message: "This run left no page." } }, 404)
}

const PRODUCT = /^\/api\/makekit\/|\/product|^\/api\/projects\/folders\/pick$/

/** What the demo reads for the App without a page, a board or a factory of its own behind it. */
async function readAnswer(url: URL, pages: DemoPages | undefined, product: boolean) {
  const artifacts = await demoArtifactAnswer(pages, url.pathname)
  if (artifacts) return json({ ok: true, ...artifacts })
  if (url.pathname === "/api/makekit-availability") return json({ ok: true, installed: product })
  // The example pull request a New review card reads; any other link stays unread, as without gh.
  if (
    url.pathname === "/api/integrations/ticket" &&
    url.searchParams.get("url") === DEMO_PULL_REQUEST.ticket.url
  )
    return json(DEMO_PULL_REQUEST)
  return reportAnswer(url)
}

/** The demo's answer to a request, or null for one it leaves alone. */
export function demoAnswers(
  search: string,
  board?: DemoBoard,
  options: { product?: boolean; base?: string; pages?: DemoPages } = {},
) {
  const canvas = demoCanvas(options.pages?.artifactPage)
  const approval = createDemoOutsideApproval()
  const share = createDemoShare(search)
  const product = options.product ? demoProductLibrary(board) : null
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response | null> => {
    const local = new URL(options.base ?? window.location.href)
    const url = new URL(requestHref(input), local)
    if (url.protocol !== local.protocol || url.origin !== local.origin) return null
    const method = requestMethod(input, init)
    const body = () => requestBody(input, init)
    return (
      (await canvasAnswer(canvas, url, body)) ??
      (await share({ url, method, body }, options.pages)) ??
      (await editAnswer(options.pages, url, body)) ??
      (method === "GET" ? await readAnswer(url, options.pages, options.product === true) : null) ??
      (product && PRODUCT.test(url.pathname)
        ? product(url.pathname, method, await body())
        : null) ??
      demoMachineAnswer(board, method, url.pathname, search) ??
      (await demoBoardAnswer(board, options.product === true, {
        pathname: url.pathname,
        method,
        body,
      })) ??
      // The Board's card dialog, New task and Standard's defaults reach factories by direct fetch; the
      // demo's own factories answer, as `server/factory-routes.ts` would.
      (/^\/api\/factories(\/|$)/.test(url.pathname)
        ? await demoFactoryAnswer(url, method, await body())
        : null) ??
      matchDemoEndpoint(url.pathname, method, approval)
    )
  }
}

/**
 * Answer the demo's requests before the network sees them; installed once per window. A later call with
 * a board (the tour, mounted on the demo page) answers the Board's requests from that board instead; the
 * window keeps the switch, since the tour's script may hold its own copy of this module.
 */
export function installDemoFetch(
  search: string,
  board?: ReturnType<typeof createDemoBoard>,
  pages?: DemoPages,
): void {
  const marked = window as {
    __qualitylayerDemoFetch?: true
    __qualitylayerDemoBoard?: (board: ReturnType<typeof createDemoBoard>) => void
  }
  if (marked.__qualitylayerDemoFetch === true) {
    if (board) marked.__qualitylayerDemoBoard?.(board)
    return
  }
  marked.__qualitylayerDemoFetch = true
  let answer = demoAnswers(search, board, { pages })
  marked.__qualitylayerDemoBoard = (next) => {
    answer = demoAnswers(search, next, { pages })
  }
  const network = window.fetch.bind(window)
  const answered = async (input: RequestInfo | URL, init?: RequestInit) =>
    (await answer(input, init)) ?? network(input, init)
  window.fetch = answered as typeof fetch
}
