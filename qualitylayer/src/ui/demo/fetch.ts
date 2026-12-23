import { demoCanvas } from "./asset-canvas.ts"
import { demoProductLibrary } from "./product-library.ts"
// The few App requests that go to the server directly rather than through the `Api` the demo hands
// in: the review request's (`turn/RequestReviewParts.tsx`) and the machine dialogs' (`machines/machines-api.ts`).
// The demo has no server, so they are answered here, in the page; every other request goes on as it
// would. Nothing leaves the browser.

import type { BoardAction } from "../../core/board/types.ts"
import type { StandardDefaultsTarget } from "../api-factories.ts"
import type { createDemoBoard } from "./board.ts"
import { DEMO_BOARD_PRODUCT_SOURCES } from "./board-product.ts"
import { demoMachineAnswer } from "./fetch-machines.ts"
import { createDemoOutsideApproval } from "./outside-approval.ts"

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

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

type FactoryRequest = {
  url: URL
  method: string
  body: Record<string, unknown>
  param: (name: string) => string
  ref: { projectId: string; checkoutId: string; factoryId: string }
}

/** Standard's defaults for one scope: read, saved or reset. */
async function demoOverlayAnswer({ method, body, param, ref }: FactoryRequest) {
  const { demoStandardDefaultsApi } = await import("./factory-api.ts")
  const scope = param("scope") || (ref.projectId ? "project" : "personal")
  if (scope !== "personal" && scope !== "project")
    return json({ ok: false, error: { message: "Choose personal or project defaults." } }, 400)
  const target: StandardDefaultsTarget =
    scope === "project"
      ? { scope, projectId: ref.projectId, checkoutId: ref.checkoutId }
      : { scope }
  const expected = param("expectedRevision")
  if (method === "GET") return json({ ok: true, ...(await demoStandardDefaultsApi.read(target)) })
  if (method === "PUT") {
    const parameters = (body.parameters ?? {}) as Record<string, string | boolean | number>
    const saved = await demoStandardDefaultsApi.write(target, parameters, expected)
    return json({ ok: true, ...saved, saved: true })
  }
  return method === "DELETE"
    ? json({ ok: true, ...(await demoStandardDefaultsApi.reset(target, expected)), saved: true })
    : null
}

/** The factory listings, one factory and one of its files. */
async function demoFactoryRead({ url, method, param, ref }: FactoryRequest) {
  const { demoFactoryApi } = await import("./factory-api.ts")
  if (method !== "GET") return null
  if (url.pathname === "/api/factories") {
    const scope = url.searchParams.get("scope") ?? (ref.projectId || "all")
    return json({ ok: true, ...(await demoFactoryApi.list(scope, ref.checkoutId || undefined)) })
  }
  if (url.pathname === "/api/factories/get")
    return json({ ok: true, ...(await demoFactoryApi.get(ref)) })
  return url.pathname === "/api/factories/file"
    ? json({ ok: true, ...(await demoFactoryApi.readFile(ref, param("relPath"))) })
    : null
}

/** `/api/factories*`: listings by scope, a factory and its files, and Standard's defaults. */
async function demoFactoryAnswer(
  url: URL,
  method: string,
  body: Record<string, unknown>,
): Promise<Response | null> {
  const param = (name: string) => String(body[name] ?? url.searchParams.get(name) ?? "")
  const ref = {
    projectId: param("projectId"),
    checkoutId: param("checkoutId"),
    factoryId: param("factoryId"),
  }
  const request = { url, method, body, param, ref }
  try {
    return url.pathname === "/api/factories/standard-overlay"
      ? await demoOverlayAnswer(request)
      : await demoFactoryRead(request)
  } catch (reason) {
    const status = (reason as { status?: number }).status ?? 500
    const code = (reason as { code?: string }).code ?? "error"
    const message = reason instanceof Error ? reason.message : String(reason)
    return json({ ok: false, error: { code, message } }, status)
  }
}

/** The demo's answer to a request, or null for one it leaves alone. */
export function demoAnswers(
  search: string,
  board?: ReturnType<typeof createDemoBoard>,
  options: { product?: boolean; base?: string } = {},
) {
  const canvas = demoCanvas()
  const approval = createDemoOutsideApproval()
  const product = options.product ? demoProductLibrary(board) : null
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response | null> => {
    const local = new URL(options.base ?? window.location.href)
    const url = new URL(requestHref(input), local)
    if (url.protocol !== local.protocol || url.origin !== local.origin) return null
    const method = requestMethod(input, init)
    if (
      /\/artifacts\/[^/]+\/(canvas|canvas-picture|selection|product-context|plan-still)$/.test(
        url.pathname,
      )
    ) {
      if (url.pathname.endsWith("/plan-still")) return new Response(null, { status: 404 })
      try {
        return json({ ok: true, ...(await canvas(url, await requestBody(input, init))) })
      } catch (e) {
        return json(
          {
            ok: false,
            error: {
              code: "bad_args",
              message: e instanceof Error ? e.message : "Open a project to use this action.",
            },
          },
          400,
        )
      }
    }
    if (url.pathname === "/api/makekit-availability" && method === "GET")
      return json({ ok: true, installed: options.product === true })
    if (
      product &&
      (url.pathname.startsWith("/api/makekit/") ||
        url.pathname.includes("/product") ||
        url.pathname === "/api/projects/folders/pick")
    ) {
      const response = product(
        url.pathname,
        method,
        typeof init?.body === "string" ? JSON.parse(init.body) : {},
      )
      if (response) return response
    }
    const visibleCards = (value: ReturnType<NonNullable<typeof board>["read"]>) =>
      options.product
        ? value.cards
        : value.cards.map((card) => ({
            ...card,
            context: card.context.filter(
              (item) => item.kind !== "story" && item.kind !== "research",
            ),
          }))
    if (method === "GET" && url.pathname === "/api/boards") {
      // Without a board adapter the Board stays empty and isolated.
      if (!board) return json({ ok: true, boards: [], unavailable: [], agents: [] })
      const boards =
        board.projects?.().map(({ id, name }) => {
          const state = board.read(id)
          return {
            project: id,
            name,
            board: {
              revision: state.revision,
              paused: state.paused,
              activity: state.activity,
              inbox: state.inbox,
              cards: visibleCards(state),
            },
          }
        }) ?? []
      return json({ ok: true, boards, unavailable: [], agents: board.read("pay").agents })
    }
    const machines = demoMachineAnswer(board, method, url.pathname, search)
    if (machines) return machines
    const boardEndpoint = /^\/api\/projects\/([^/]+)\/board$/.exec(url.pathname)
    if (boardEndpoint?.[1]) {
      if (!board) return json({ ok: false, error: { message: "Board is unavailable." } }, 404)
      const project = decodeURIComponent(boardEndpoint[1])
      const response = (value: ReturnType<typeof board.read>) =>
        json({
          ok: true,
          ...value,
          cards: visibleCards(value),
          sources: [
            ...(value.sources ?? []),
            ...(options.product && project === "pay" ? DEMO_BOARD_PRODUCT_SOURCES : []),
          ],
        })
      if (method === "GET") return response(board.read(project))
      if (method !== "POST")
        return json({ ok: false, error: { message: "Unknown Board action." } }, 405)
      try {
        const body =
          typeof init?.body === "string"
            ? JSON.parse(init.body)
            : input instanceof Request
              ? await input.clone().json()
              : null
        if (!body || typeof body.op !== "string") throw new Error("Choose a Board action.")
        return response(board.write(project, body as BoardAction))
      } catch (reason) {
        return json(
          {
            ok: false,
            error: { message: reason instanceof Error ? reason.message : String(reason) },
          },
          400,
        )
      }
    }
    // The Board's card dialog, New task and Standard's defaults reach factories by direct fetch; the
    // demo's own factories answer, as `server/factory-routes.ts` would.
    if (url.pathname === "/api/factories" || url.pathname.startsWith("/api/factories/"))
      return demoFactoryAnswer(url, method, await requestBody(input, init))
    // The example pull request a New review card reads; any other link stays unread, as without gh.
    if (
      url.pathname === "/api/integrations/ticket" &&
      url.searchParams.get("url") === DEMO_PULL_REQUEST.ticket.url
    )
      return json(DEMO_PULL_REQUEST)
    return matchDemoEndpoint(url.pathname, requestMethod(input, init), approval)
  }
}

/**
 * Answer the demo's requests before the network sees them; installed once per window. A later call with
 * a board (the tour, mounted on the demo page) answers the Board's requests from that board instead; the
 * window keeps the switch, since the tour's script may hold its own copy of this module.
 */
export function installDemoFetch(search: string, board?: ReturnType<typeof createDemoBoard>): void {
  const marked = window as {
    __qualitylayerDemoFetch?: true
    __qualitylayerDemoBoard?: (board: ReturnType<typeof createDemoBoard>) => void
  }
  if (marked.__qualitylayerDemoFetch === true) {
    if (board) marked.__qualitylayerDemoBoard?.(board)
    return
  }
  marked.__qualitylayerDemoFetch = true
  let answer = demoAnswers(search, board)
  marked.__qualitylayerDemoBoard = (next) => {
    answer = demoAnswers(search, next)
  }
  const network = window.fetch.bind(window)
  const answered = async (input: RequestInfo | URL, init?: RequestInit) =>
    (await answer(input, init)) ?? network(input, init)
  window.fetch = answered as typeof fetch
}
