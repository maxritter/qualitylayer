import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Evidence } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { present } from "../helpers/present"

const rtl = await mountDom()
const { useEvidenceSources } = await import("../../src/ui/steps/evidence-pictures.ts")
type Load = (name: string) => Promise<Evidence>
const image = (base64: string): Evidence => ({
  name: "screen.png",
  kind: "image",
  type: "image/png",
  base64,
})
const src = (value: string) => `data:image/png;base64,${value}`
const show = (files: string[], load: Load | undefined) =>
  rtl.renderHook((props) => useEvidenceSources(props.files, props.load), {
    initialProps: { files, load },
  })
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("a new task or version with the same filename hides the previous image until its own read finishes", async () => {
  const previous = mock(async () => image("previous"))
  const next = Promise.withResolvers<Evidence>()
  const current = mock(() => next.promise)
  const view = show(["evidence/screen.png"], previous)
  await rtl.waitFor(() =>
    expect(view.result.current.get("evidence/screen.png")).toBe(src("previous")),
  )
  view.rerender({ files: ["evidence/screen.png"], load: current })
  expect(view.result.current.size).toBe(0)
  await rtl.act(async () => next.resolve(image("current")))
  expect(view.result.current.get("evidence/screen.png")).toBe(src("current"))
  expect(current).toHaveBeenCalledWith("screen.png")
})

test("old in-flight workers cannot load later files or publish into a new task", async () => {
  const pending = Array.from({ length: 3 }, () => Promise.withResolvers<Evidence>())
  let index = 0
  const old = mock(() => present(pending[index++], "pending[index++]").promise)
  const files = ["a.png", "b.png", "c.png", "d.png", "e.png"]
  const view = show(files, old)
  expect(old).toHaveBeenCalledTimes(3)
  const current = mock(async (name: string) => image(name))
  view.rerender({ files, load: current })
  await rtl.waitFor(() => expect(view.result.current.size).toBe(5))
  await rtl.act(async () => {
    for (const promise of pending) promise.resolve(image("wrong-task"))
  })
  expect(old).toHaveBeenCalledTimes(3)
  expect(current).toHaveBeenCalledTimes(5)
  for (const file of files) expect(view.result.current.get(file)).toBe(src(file))
})

test("the same files load once, while removing files or a loader clears their sources", async () => {
  const load = mock(async () => image("kept"))
  const view = show(["screen.png", "screen.png"], load)
  await rtl.waitFor(() => expect(view.result.current.size).toBe(1))
  view.rerender({ files: ["screen.png", "screen.png"], load })
  expect(load).toHaveBeenCalledTimes(1)
  view.rerender({ files: [], load })
  expect(view.result.current.size).toBe(0)
  view.rerender({ files: ["screen.png"], load: undefined })
  expect(view.result.current.size).toBe(0)
})
