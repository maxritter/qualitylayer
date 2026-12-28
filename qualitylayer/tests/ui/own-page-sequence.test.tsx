// One page through everything that can change it in turn: the person types, the agent revises, Undo, Redo,
// and the first version put back. The viewer's two parts, the page it holds and its change chip, run
// together here as they do in the App.

import { afterAll, afterEach, expect, test } from "bun:test"
import type { ArtifactManager } from "../../src/ui/artifact/ArtifactManage.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { useArtifactEditor } = await import("../../src/ui/artifact/edit/use-artifact-editor.ts")
const { useArtifactChanges } = await import("../../src/ui/artifact/use-artifact-changes.ts")
const { useDrawnPage } = await import("../../src/ui/steps/stop/use-drawn-page.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const [FIRST, MINE, AGENT] = ["<p id='a'>First</p>", "<p id='a'>Mine</p>", "<p id='a'>Agent</p>"]

/** The second page of a folder artifact in its viewer, over a file this test holds. */
function secondPage() {
  const wrote: string[] = []
  const manager = (file: string) =>
    ({
      api: {
        artifactSource: async () => ({ revision: "r" }),
        artifactMutate: async (_where: unknown, _file: string, change: { html: string }) => {
          wrote.push(change.html)
          return { file, revision: "s" }
        },
      },
      where: { scope: "project", id: "p" },
      file,
      readOnly: false,
      onChanged: () => {},
    }) as unknown as ArtifactManager
  const tellRef = { current: null }
  const hook = rtl.renderHook(
    ({ file, html }: { file: string; html: string }) => {
      const at = manager(file)
      const { page } = useArtifactEditor({ manager: at, html, can: true, tellRef })
      const changes = useArtifactChanges({ file, html: page.html, manager: at, isOwn: page.isOwn })
      return { page, changes }
    },
    { initialProps: { file: "docs/artifacts/shop/index.html", html: "<p id='a'>Home</p>" } },
  )
  const page = () => hook.result.current.page
  const chip = () => hook.result.current.changes.chip
  /** The document in the frame: another one with each load. */
  const frame = () => `${page().n}:${page().drawn}`
  const report = () =>
    rtl.act(() =>
      hook.result.current.changes.onSnapshot(
        [{ key: "#a", text: page().html ?? "", x: 0, y: 0, width: 10, height: 10 }],
        frame(),
      ),
    )
  const lands = (html: string, file = "docs/artifacts/shop/two.html") => {
    hook.rerender({ file, html })
    report()
  }
  report()
  lands(FIRST)
  const type = (html: string, redraw: boolean) => rtl.act(() => page().adopt(html, redraw))
  const press = () => rtl.act(async () => hook.result.current.changes.undo())
  return { page, chip, frame, lands, type, press, wrote }
}

test.each([false, true])(
  "an artifact's page follows every version in turn, and Undo never costs what was typed (drawn anew: %s)",
  async (redraw) => {
    const { page, chip, frame, lands, type, press, wrote } = secondPage()
    type(MINE, redraw)
    lands(MINE)
    expect(chip()).toBeNull()
    lands(AGENT)
    expect(chip()).toMatchObject({ before: MINE, after: AGENT, undone: false })

    await press()
    lands(MINE)
    expect(wrote).toEqual([MINE])
    expect(page()).toMatchObject({ html: MINE, drawn: MINE })
    expect(chip()).toMatchObject({ undone: true, busy: false })
    await press()
    lands(AGENT)
    expect(wrote).toEqual([MINE, AGENT])
    expect(chip()).toMatchObject({ undone: false, busy: false })

    lands(FIRST)
    expect(page()).toMatchObject({ html: FIRST, drawn: FIRST })
    type(MINE, redraw)
    lands(MINE)
    const typed = frame()
    lands(FIRST)
    expect(page()).toMatchObject({ html: FIRST, drawn: FIRST })
    expect(frame()).not.toBe(typed)
  },
)

test("a stop's page follows every version in turn", async () => {
  let disk = FIRST
  const host = { load: async () => disk }
  const hook = rtl.renderHook(
    ({ signal }: { signal: string }) =>
      useDrawnPage({
        host,
        file: "page-plan.html",
        signal,
        isReading: () => false,
      }),
    { initialProps: { signal: "0" } },
  )
  const page = () => hook.result.current
  let signal = 0
  const lands = async (html: string) => {
    disk = html
    signal += 1
    await rtl.act(async () => hook.rerender({ signal: String(signal) }))
    rtl.act(() => page().promote(page().next?.n ?? -1))
  }
  await rtl.act(async () => {})
  rtl.act(() => page().adopt(MINE, { redraw: false }))
  for (const html of [MINE, AGENT, MINE, AGENT, FIRST]) {
    await lands(html)
    expect(page()).toMatchObject({ shown: { html }, newer: null })
  }
  rtl.act(() => page().adopt(MINE, { redraw: false }))
  await lands(MINE)
  const typed = page().shown?.n
  await lands(FIRST)
  expect(page().shown?.html).toBe(FIRST)
  expect(page().shown?.n).not.toBe(typed)
})
