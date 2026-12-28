import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ArtifactsOverview } from "../../src/core/artifact/format.ts"
import type { Api } from "../../src/ui/api.ts"
import type { ArtifactRouteProps } from "../../src/ui/artifacts/ArtifactRoute.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactRoute } = await import("../../src/ui/artifacts/ArtifactRoute.tsx")
const { useArtifactsOverview } = await import("../../src/ui/artifacts/useArtifacts.ts")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const realFetch = globalThis.fetch
afterEach(() => {
  rtl.cleanup()
  globalThis.fetch = realFetch
})
afterAll(() => unmountDom(rtl))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test("gallery and viewer reads retain their thumbnail mode across same-version navigation", async () => {
  const world = createDemoApi()
  const data = await world.api.artifactsOverview()
  const reads: { thumbnails: boolean; reply: ReturnType<typeof deferred<ArtifactsOverview>> }[] = []
  const api: Api = {
    ...world.api,
    artifactsOverview: (thumbnails = true) => {
      const reply = deferred<ArtifactsOverview>()
      reads.push({ thumbnails, reply })
      return reply.promise
    },
  }
  const hook = rtl.renderHook(({ thumbnails }) => useArtifactsOverview(api, true, 1, thumbnails), {
    initialProps: { thumbnails: true },
  })
  await rtl.waitFor(() => expect(reads.map((row) => row.thumbnails)).toEqual([true]))
  await rtl.act(async () => reads[0]?.reply.resolve(data))
  await rtl.waitFor(() => expect(hook.result.current.verified?.thumbnails).toBe(true))
  hook.rerender({ thumbnails: false })
  await rtl.waitFor(() => expect(reads.map((row) => row.thumbnails)).toEqual([true, false]))
  expect(hook.result.current.verified?.thumbnails).not.toBe(false)
  await rtl.act(async () => reads[1]?.reply.resolve(data))
  await rtl.waitFor(() => expect(hook.result.current.verified?.thumbnails).toBe(false))
  hook.rerender({ thumbnails: true })
  await rtl.waitFor(() => expect(reads.map((row) => row.thumbnails)).toEqual([true, false, true]))
  await rtl.act(async () => reads[2]?.reply.resolve(data))
  await rtl.waitFor(() => expect(hook.result.current.verified?.thumbnails).toBe(true))
})

test("standalone viewer keeps local metadata without mounting retired hosted readers", async () => {
  const world = createDemoApi()
  const overview = await world.api.artifactsOverview()
  const project = overview.projects.find((value) => value.id === "web")
  const entry = project?.lasting.find((value) => value.name === "app-model")
  if (!project || !entry || "broken" in entry) throw new Error("Missing lasting fixture")
  const network = mock(async (url: string) => {
    if (url === "/api/projects/web/board?compact=1") return Response.json({ ok: true, cards: [] })
    throw new Error("Unexpected hosted reader")
  })
  globalThis.fetch = network as unknown as typeof fetch
  const props: ArtifactRouteProps = {
    api: {
      ...world.api,
      artifactPage: async () => "<!doctype html><title>Fixture</title><h1>Fixture</h1>",
    },
    route: { view: "artifact", project: project.id, file: entry.pages[0]?.file ?? "" },
    overview: { data: overview, error: null, loading: false, reload: () => {} },
    projects: [],
    tasks: [],
    looks: { order: [], projects: {} },
    version: 1,
    go: () => {},
    width: 1440,
    compact: false,
    railSize: { width: 320, min: 260, max: 400, setWidth: () => {}, reset: () => {} },
    resizing: false,
    onResizing: () => {},
    fullScreen: false,
    onFullScreen: () => {},
    menu: null,
  }
  const view = rtl.render(<ArtifactRoute {...props} />)
  await rtl.waitFor(() => expect(view.getByTestId("artifact-name").textContent).toBe(entry.title))
  expect(view.queryByRole("button", { name: "Give feedback on a spot" })).toBeNull()
  expect(view.queryByRole("tab", { name: "Feedback" })).toBeNull()
  expect(network.mock.calls.map(([url]) => url)).toEqual([
    // This computer's own record of sharing: the link the page has, and comments that came with it.
    "/api/projects/web/artifacts/.qualitylayer%2Fartifacts%2Fapp-model%2Findex.html/share/received",
    // How many variations the page has, for the switch above it.
    "/api/projects/web/artifacts/.qualitylayer%2Fartifacts%2Fapp-model%2Findex.html/canvas",
    "/api/projects/web/board?compact=1",
  ])
})
