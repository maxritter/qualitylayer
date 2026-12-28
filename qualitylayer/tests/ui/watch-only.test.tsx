// A browser paired without the key: decisions stand there as not available, with the reason, and the
// Board says why it is not here.
import { afterAll, afterEach, expect, test } from "bun:test"
import { WATCH_ONLY } from "../../src/core/watch-only.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { ReviewApproval } = await import("../../src/ui/steps/verify/ReviewApproval.tsx")
const { BoardPage } = await import("../../src/ui/board/BoardPage.tsx")
const { WatchOnlyHint, useWatchOnly } = await import("../../src/ui/kit/WatchOnly.tsx")
const realFetch = globalThis.fetch
afterEach(() => {
  rtl.cleanup()
  globalThis.fetch = realFetch
})
afterAll(() => unmountDom(rtl))

const adapter = (canConfigure: boolean) => ({
  ...createDemoRunAdapter(),
  list: async () => [],
  support: () => ({ supported: true, canStart: canConfigure, canConfigure }),
})

function Decision() {
  const watching = useWatchOnly()
  return (
    <WatchOnlyHint on={watching}>
      <button type="button" disabled={watching}>
        Save
      </button>
    </WatchOnlyHint>
  )
}

const review = {
  task: { id: "project~task", title: "Task", gate: null, comments: [] },
  api: {},
  live: { busy: false },
  reload: () => {},
} as unknown as Parameters<typeof ReviewApproval>[0]["surface"]

test("Approve is not available and says why", async () => {
  globalThis.fetch = (async () =>
    Response.json({ ok: true, state: "none" })) as unknown as typeof fetch
  const view = rtl.render(
    <RunProvider adapter={adapter(false)}>
      <ReviewApproval surface={review} />
    </RunProvider>,
  )
  await rtl.waitFor(() =>
    expect(view.getByRole("button", { name: "Approve result" }).hasAttribute("disabled")).toBe(
      true,
    ),
  )
  expect(view.getAllByLabelText(WATCH_ONLY).length).toBeGreaterThan(0)
})

test("a browser the App opened keeps its buttons as they were", async () => {
  const view = rtl.render(
    <RunProvider adapter={adapter(true)}>
      <Decision />
    </RunProvider>,
  )
  await rtl.waitFor(() =>
    expect(view.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false),
  )
  expect(view.queryByLabelText(WATCH_ONLY)).toBeNull()
})

test("the Board says in one sentence why it is not here", async () => {
  globalThis.fetch = (async () =>
    Response.json({ ok: true, boards: [] })) as unknown as typeof fetch
  const view = rtl.render(
    <RunProvider adapter={adapter(false)}>
      <BoardPage projects={[]} go={() => {}} />
    </RunProvider>,
  )
  await view.findByText("This browser may only watch, and the Board opens only in the App.")
  expect(view.queryByRole("button", { name: "New idea" })).toBeNull()
})
