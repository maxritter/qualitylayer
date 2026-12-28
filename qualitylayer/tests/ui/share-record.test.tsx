// A page's record of sharing is read once for all who show it, and once more for all of them after a
// share, a deletion or a new version.

import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { linksChanged, useShareRecord } = await import("../../src/ui/export/share-record.ts")
const { shareApi } = await import("../../src/ui/api-share.ts")
const received = spyOn(shareApi, "received")
const PLACE = { task: "one~shop", step: "plan" }

beforeEach(() => void received.mockReset())
afterEach(() => rtl.cleanup())
afterAll(() => {
  received.mockRestore()
  unmountDom(rtl)
})

function Part({ version }: { version?: string }) {
  const record = useShareRecord(PLACE, version)
  return <p data-testid="part">{record?.beside ?? "unread"}</p>
}
const Both = ({ version }: { version: string }) => (
  <>
    <Part />
    <Part version={version} />
  </>
)
const says = (view: ReturnType<Rtl["render"]>, words: string) =>
  rtl.waitFor(() =>
    expect(view.getAllByTestId("part").map((part) => part.textContent)).toEqual([words, words]),
  )

test("two parts of a page share one read, and are refreshed together", async () => {
  received.mockResolvedValue({ received: null, beside: "first" })
  const view = rtl.render(<Both version="1" />)
  await says(view, "first")
  expect(received).toHaveBeenCalledTimes(1)
  received.mockResolvedValue({ received: null, beside: "shared" })
  rtl.act(() => linksChanged())
  await says(view, "shared")
  expect(received).toHaveBeenCalledTimes(2)
  received.mockResolvedValue({ received: null, beside: "next version" })
  view.rerender(<Both version="2" />)
  await says(view, "next version")
  expect(received).toHaveBeenCalledTimes(3)
  rtl.cleanup()
  // Opened again, it is read again.
  await says(rtl.render(<Both version="2" />), "next version")
  expect(received).toHaveBeenCalledTimes(4)
})
