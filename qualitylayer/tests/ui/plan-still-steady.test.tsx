// A Plan's preview picture stays on the page while the task's events pass (Max, 23 December 2026: it
// flickered with every event, and the page jumped as the box lost its height).

import { afterAll, afterEach, expect, spyOn, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { planStillUrl, usePlanStill } = await import(
  "../../src/ui/artifact/artifact-preview-still.ts"
)

afterEach(() => {
  rtl.cleanup()
  for (const spy of spies.splice(0)) spy.mockRestore()
})
afterAll(() => unmountDom(rtl))

const spies: { mockRestore: () => void }[] = []
const png = (...bytes: number[]) =>
  new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png" } })

/** The hook over a server whose answers the test sets, and every picture it ever showed. */
function shown(answer: { now: () => Response | Promise<Response> }) {
  let made = 0
  spies.push(
    spyOn(globalThis, "fetch").mockImplementation((async () => answer.now()) as never),
    spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++made}`),
    spyOn(URL, "revokeObjectURL").mockImplementation(() => {}),
  )
  const seen: (string | undefined)[] = []
  const at = (version: number, artifact = "a.html") =>
    planStillUrl("t", `artifacts/${artifact}`, version)
  const view = rtl.renderHook(
    ({ url }: { url: string }) => {
      const picture = usePlanStill(url, true)
      seen.push(picture.still?.url)
      return picture
    },
    { initialProps: { url: at(1) } },
  )
  const settle = () => rtl.act(() => Bun.sleep(5))
  return { view, seen, at, settle }
}

test("the same picture is never taken away or replaced while the task moves on", async () => {
  const answer = { now: () => png(1, 2, 3) }
  const { view, seen, at, settle } = shown(answer)
  await settle()
  expect(view.result.current.still?.url).toBe("blob:1")
  rtl.act(() => view.result.current.still?.ready(800, 600))
  seen.length = 0
  for (const version of [2, 3, 4]) {
    view.rerender({ url: at(version) })
    await settle()
  }
  expect(new Set(seen)).toEqual(new Set(["blob:1"]))
  expect(view.result.current.dimensions).toMatchObject({ width: 800, height: 600 })
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()
})

test("a new picture takes the old one's place at once, and one that is gone makes room for the page", async () => {
  const answer = { now: () => png(1, 2, 3) }
  const { view, seen, at, settle } = shown(answer)
  await settle()
  answer.now = () => png(4, 5, 6)
  seen.length = 0
  view.rerender({ url: at(2) })
  await settle()
  expect(seen).not.toContain(undefined)
  expect(view.result.current.still?.url).toBe("blob:2")
  answer.now = () => new Response(null, { status: 204 })
  view.rerender({ url: at(3) })
  await settle()
  expect(view.result.current).toMatchObject({ available: false, still: undefined })
})

test("another artifact never shows the picture before it", async () => {
  const answer = { now: () => png(1, 2, 3) }
  const { view, at, settle } = shown(answer)
  await settle()
  view.rerender({ url: at(1, "b.html") })
  expect(view.result.current.still).toBeUndefined()
  await settle()
  expect(view.result.current.still?.url).toBe("blob:2")
})

test("an event during a request lets it finish and is followed by one more", async () => {
  const waiting: ((response: Response) => void)[] = []
  const answer = { now: () => new Promise<Response>((resolve) => waiting.push(resolve)) }
  const { view, at, settle } = shown(answer)
  for (const version of [2, 3, 4]) view.rerender({ url: at(version) })
  expect(waiting).toHaveLength(1)
  waiting[0]?.(png(1))
  await settle()
  expect(view.result.current.still?.url).toBe("blob:1")
  expect(waiting).toHaveLength(2)
  waiting[1]?.(png(2))
  await settle()
  expect(view.result.current.still?.url).toBe("blob:2")
  expect(waiting).toHaveLength(2)
})

test("a request without an answer is made once more; then the old picture is not kept as current", async () => {
  let failures = 1
  const fail = () => {
    if (failures-- > 0) throw new TypeError("Failed to fetch")
    return png(2)
  }
  const answer = { now: () => png(1) }
  const { view, seen, at, settle } = shown(answer)
  const shows = (url: string | undefined) =>
    rtl.waitFor(() => expect(view.result.current.still?.url).toBe(url as string), {
      timeout: 5_000,
    })
  await settle()
  seen.length = 0
  answer.now = fail
  view.rerender({ url: at(2) })
  await shows("blob:2")
  expect(seen).not.toContain(undefined)
  failures = Number.POSITIVE_INFINITY
  const asked = (globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length
  view.rerender({ url: at(3) })
  await settle()
  expect(view.result.current.still?.url).toBe("blob:2")
  await shows(undefined)
  expect(view.result.current.available).toBe(false)
  expect(globalThis.fetch).toHaveBeenCalledTimes(asked + 2)
})

test("the product rules under a fixed design stay while they are read again", async () => {
  const { PlanPinnedEvidence } = await import("../../src/ui/artifact/ArtifactPreviewBody.tsx")
  const evidence = [{ ref: "r", title: "Show one next step", text: "First.", role: "principle" }]
  const waiting: (() => void)[] = []
  spies.push(
    spyOn(globalThis, "fetch").mockImplementation(
      (() =>
        new Promise((resolve) =>
          waiting.push(() => resolve(Response.json({ evidence }))),
        )) as never,
    ),
  )
  const at = (version: number) => <PlanPinnedEvidence url={planStillUrl("t", "a.html", version)} />
  const view = rtl.render(at(1))
  await rtl.act(async () => waiting[0]?.())
  const rules = await view.findByRole("region", { name: "Product evidence" })
  view.rerender(at(2))
  expect(waiting).toHaveLength(2)
  expect(view.getByRole("region", { name: "Product evidence" })).toBe(rules)
})
