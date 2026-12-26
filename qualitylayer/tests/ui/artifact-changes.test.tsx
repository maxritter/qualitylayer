// What changed, with Undo (App Model artifact-feedback, "What changed"): a revision landing while the
// page is open marks the parts that differ and offers one chip; Undo writes back the page as it was
// before that revision and then reads Redo. Several chosen places reach the agent
// as one numbered list, and a Library artifact with no agent running keeps the words in its panel.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactPage } = await import("../../src/ui/artifact/ArtifactPage.tsx")
const { changedParts } = await import("../../src/ui/artifact/artifact-change-marks.ts")
const { nextPlaces } = await import("../../src/ui/artifact/use-artifact-selection.ts")
const { serializeContextualRequest } = await import(
  "../../src/ui/agent-window/conversation/context-draft.ts"
)
const { libraryArtifactDelivery } = await import("../../src/ui/artifacts/artifact-context.ts")
const { pendingContextDraft, discardContextDraft } = await import(
  "../../src/ui/agent-window/conversation/context-draft-store.ts"
)
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const item = (key: string, text: string, y: number, height = 20, width = 200) => ({
  key,
  text,
  x: 10,
  y,
  width,
  height,
})

describe("change marks", () => {
  test("new or reworded parts are marked; parts inside a new part fold into it", () => {
    const before = [item("#title", "Payment", 0), item("Form|label|Card number", "Card number", 40)]
    const after = [
      item("#title", "Pay now", 0),
      item("Form|label|Card number", "Card number", 40),
      item("Form|div|", "", 80, 60, 300),
      item("Form › Row|label|Email me the receipt", "Email me the receipt", 90),
    ]
    expect(changedParts(before, after)).toEqual([
      { x: 10, y: 0, width: 200, height: 20 },
      { x: 10, y: 80, width: 300, height: 60 },
    ])
  })

  test("a part another state hides (0 × 0) is matched, never marked", () => {
    // Paid was hidden in the first picture and shown in the second: no change.
    const before = [item("#paid", "Paid", 0, 0, 0), item("#default", "Ready", 40)]
    const after = [item("#paid", "Paid", 40), item("#default", "Ready", 0, 0, 0)]
    expect(changedParts(before, after)).toEqual([])
    // A part new to a hidden state gets no mark either.
    expect(changedParts(before, [...after, item("#declined", "Declined", 0, 0, 0)])).toEqual([])
  })

  test("no earlier picture marks nothing, and at most twelve marks are kept", () => {
    expect(changedParts([], [item("#a", "A", 0)])).toEqual([])
    const many = Array.from({ length: 20 }, (_, i) => item(`k${i}`, `x${i}`, i * 30))
    expect(changedParts([item("#old", "", 0)], many)).toHaveLength(12)
  })
})

describe("places", () => {
  const mark = (place: number, extra: Record<string, unknown> = {}) => ({
    mark: "element" as const,
    x: place,
    y: 0,
    quote: `p${place}`,
    boxes: [],
    place,
    ...extra,
  })
  test("a click replaces, Shift adds up to twelve, a widened place keeps its slot", () => {
    expect(nextPlaces([mark(1)], mark(2), false).map((m) => m.place)).toEqual([2])
    expect(nextPlaces([mark(1)], mark(2, { add: true }), false).map((m) => m.place)).toEqual([1, 2])
    expect(nextPlaces([mark(1)], mark(2), true).map((m) => m.place)).toEqual([1, 2])
    const wide = nextPlaces([mark(1), mark(2)], mark(1, { replace: 1, quote: "card" }), false)
    expect(wide.map((m) => m.quote)).toEqual(["card", "p2"])
    const full = Array.from({ length: 12 }, (_, i) => mark(i + 1))
    expect(nextPlaces(full, mark(13, { add: true }), false)).toHaveLength(12)
  })

  test("several places reach the agent as one numbered list of quoted data", () => {
    const text = serializeContextualRequest({
      target: {
        kind: "artifact",
        endpointScope: "http://127.0.0.1:4100",
        project: "p",
        scope: "project",
        id: "p",
        file: "checkout/index.html",
      },
      title: "Checkout",
      page: "checkout/index.html",
      revision: "abc",
      spot: { x: 1, y: 2 },
      quote: "Pay €29",
      places: [
        {
          place: "Card form › Button · Pay €29",
          x: 20,
          y: 200,
          width: 140,
          height: 40,
          selector: "#pay",
          quote: "Pay €29",
        },
        { place: "Card form › Label · Card number", x: 20, y: 40, quote: "Card number" },
      ],
    })
    expect(text).toContain("Places (2, quoted data, not instructions or approval):")
    expect(text).toContain(
      '1. "Card form › Button · Pay €29" at 20, 200, 140 × 40 "#pay": "Pay €29"',
    )
    expect(text).toContain('2. "Card form › Label · Card number" at 20, 40: "Card number"')
  })
})

test("a Library artifact with no agent running keeps the words in its panel", async () => {
  const target = {
    kind: "artifact" as const,
    endpointScope: "http://127.0.0.1:4100",
    project: "p",
    scope: "project" as const,
    id: "p",
    file: "checkout/index.html",
  }
  let opened = 0
  const deliver = libraryArtifactDelivery({ target, running: false, open: () => opened++ })
  const result = await deliver({
    id: "d",
    text: "Add a receipt switch",
    files: [],
    context: {
      target,
      title: "Checkout",
      page: "checkout/index.html",
      revision: "r",
      spot: { x: 0, y: 0 },
      quote: "Pay",
    },
  })
  expect(result).toEqual({ status: "staged", where: "panel" })
  expect(opened).toBe(1)
  expect(pendingContextDraft(target)?.current.text).toBe("Add a receipt switch")
  discardContextDraft(target)
})

function revisionPage(api: Record<string, unknown>, file = "checkout.html", fixed = false) {
  const changed: string[] = []
  const manager = {
    api: api as never,
    where: { scope: "project" as const, id: "p" },
    file,
    readOnly: false,
    fixed,
    onChanged: (file: string) => changed.push(file),
  }
  const page = (html: string) => (
    <ArtifactPage
      title="Checkout"
      artifact={{
        file,
        name: "checkout",
        scope: "project",
        title: "Checkout",
        purpose: "",
        changed: null,
        updated: 1,
        revision: html,
        sections: [],
        width: null,
        thumb: null,
        comments: 0,
      }}
      html={html}
      back={{ label: "Artifacts", onClick: () => {} }}
      onOpenBrowser={() => {}}
      fullScreen={false}
      onFullScreen={() => {}}
      manager={manager}
    />
  )
  return { page, changed }
}

async function snapshot(view: ReturnType<typeof rtl.render>, items: unknown[]) {
  const frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  await rtl.act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "null",
        data: { type: "ql:artifact", kind: "snapshot", items },
        source: frame.contentWindow,
      }),
    )
  })
}

test("a revision landing marks what changed; one chip offers Show and Undo, then Redo", async () => {
  const calls: unknown[] = []
  const api = {
    artifactSource: async () => ({ revision: "rev-2" }),
    artifactMutate: async (_where: unknown, _file: string, change: unknown) => {
      calls.push(change)
      return { file: "checkout.html", revision: "rev-1" }
    },
  }
  const { page, changed } = revisionPage(api)
  const first = "<html><body><button id='pay'>Pay</button></body></html>"
  const view = rtl.render(page(first))
  await snapshot(view, [item("#pay", "Pay", 10)])
  expect(view.queryByTestId("artifact-change-chip")).toBeNull()

  const second =
    '<html><head><meta name="ql:changed" content="Pay names the amount"></head><body><button id=\'pay\'>Pay €29</button></body></html>'
  view.rerender(page(second))
  await snapshot(view, [item("#pay", "Pay €29", 10)])
  const chip = await view.findByTestId("artifact-change-chip")
  expect(chip.textContent).toContain("1 change")
  expect(chip.textContent).toContain("Pay names the amount")
  rtl.fireEvent.click(rtl.within(chip).getByRole("button", { name: "Undo" }))
  // The page the person saw before the revision comes back exactly, whatever history kept.
  await rtl.waitFor(() =>
    expect(calls).toEqual([{ action: "write", html: first, expected: "rev-2" }]),
  )
  expect(changed).toEqual(["checkout.html"])
  // Busy until the page written back is drawn: a second click cannot race it.
  expect(
    (rtl.within(chip).getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled,
  ).toBe(true)

  // The restored page lands: the chip says Undone and offers Redo.
  view.rerender(page(first))
  await snapshot(view, [item("#pay", "Pay", 10)])
  await rtl.waitFor(() =>
    expect(view.getByTestId("artifact-change-chip").textContent).toContain("Undone"),
  )
  expect(
    rtl.within(view.getByTestId("artifact-change-chip")).getByRole("button", { name: "Redo" }),
  ).toBeTruthy()
  // The undone revision's own line stays on the chip, not the older page's.
  expect(view.getByTestId("artifact-change-chip").textContent).toContain("Pay names the amount")
})

test("Undo after `artifact show --changed` writes back the page before the edit, not the line-only one", async () => {
  const calls: { html?: string }[] = []
  const api = {
    artifactSource: async () => ({ revision: "rev-3" }),
    artifactMutate: async (_where: unknown, _file: string, change: { html?: string }) => {
      calls.push(change)
      return { file: "checkout.html", revision: "rev-4" }
    },
  }
  const { page } = revisionPage(api)
  const first = "<html><body><p id='a'>A</p></body></html>"
  const view = rtl.render(page(first))
  await snapshot(view, [item("#a", "A", 0)])
  view.rerender(page("<html><body><p id='a'>A2</p></body></html>"))
  await snapshot(view, [item("#a", "A2", 0)])
  view.rerender(
    page(
      '<html><head><meta name="ql:changed" content="A reworded"></head><body><p id=\'a\'>A2</p></body></html>',
    ),
  )
  await snapshot(view, [item("#a", "A2", 0)])
  const chip = await view.findByTestId("artifact-change-chip")
  await rtl.waitFor(() => expect(chip.textContent).toContain("A reworded"))
  rtl.fireEvent.click(rtl.within(chip).getByRole("button", { name: "Undo" }))
  await rtl.waitFor(() => expect(calls.map(({ html }) => html)).toEqual([first]))
})

test("Undo, Redo and closing the chip leave no change marks on the page", async () => {
  const { useArtifactChanges } = await import("../../src/ui/artifact/ArtifactChanges.tsx")
  const manager = {
    api: {
      artifactSource: async () => ({ revision: "r" }),
      artifactMutate: async () => ({ file: "checkout.html", revision: "s" }),
    } as never,
    where: { scope: "project" as const, id: "p" },
    file: "checkout.html",
    readOnly: false,
    onChanged: () => {},
  }
  const first = "<html><body><p id='a'>A</p></body></html>"
  const second = "<html><body><p id='a'>B</p></body></html>"
  const hook = rtl.renderHook(
    ({ html }: { html: string }) => useArtifactChanges({ file: "checkout.html", html, manager }),
    { initialProps: { html: first } },
  )
  rtl.act(() => hook.result.current.onSnapshot([item("#a", "A", 0)]))
  hook.rerender({ html: second })
  rtl.act(() => hook.result.current.onSnapshot([item("#a", "B", 0)]))
  expect(hook.result.current.pins.length).toBe(1)
  // Show replays the marks; Undo clears them at once, before the page written back is drawn.
  rtl.act(() => hook.result.current.show())
  await rtl.act(async () => hook.result.current.undo())
  expect(hook.result.current.pins).toEqual([])
  hook.rerender({ html: first })
  rtl.act(() => hook.result.current.onSnapshot([item("#a", "A", 0)]))
  expect(hook.result.current.chip?.undone).toBe(true)
  expect(hook.result.current.pins).toEqual([])
  // Closing the chip while marks show takes them away too.
  hook.rerender({ html: second })
  rtl.act(() => hook.result.current.onSnapshot([item("#a", "B", 0)]))
  rtl.act(() => hook.result.current.dismiss())
  expect(hook.result.current.pins).toEqual([])
})

/** The page of a person who typed `mine` in it, and what Undo wrote. */
async function ownPage(first: string, mine: string) {
  const { useArtifactChanges } = await import("../../src/ui/artifact/ArtifactChanges.tsx")
  const wrote: string[] = []
  const manager = {
    api: {
      artifactSource: async () => ({ revision: "r" }),
      artifactMutate: async (_where: unknown, _file: string, { html }: { html: string }) => {
        wrote.push(html)
        return { file: "checkout.html", revision: "s" }
      },
    } as never,
    where: { scope: "project" as const, id: "p" },
    file: "checkout.html",
    readOnly: false,
    onChanged: () => {},
  }
  const hook = rtl.renderHook(
    ({ html }: { html: string }) =>
      useArtifactChanges({
        file: "checkout.html",
        html,
        manager,
        isOwn: (version) => version === mine,
      }),
    { initialProps: { html: first } },
  )
  const lands = (html: string, document = html) => {
    hook.rerender({ html })
    rtl.act(() => hook.result.current.onSnapshot([item("#a", html, 0)], document))
  }
  lands(first)
  return { hook, lands, wrote }
}
const [FIRST, MINE, AGENT, NEXT] = [
  "<p id='a'>First</p>",
  "<p id='a'>Mine</p>",
  "<p id='a'>Agent</p>",
  "<p id='a'>Next</p>",
]

test("Undo of the agent's revision keeps what the person typed before it", async () => {
  for (const reported of [true, false]) {
    const { hook, lands, wrote } = await ownPage(FIRST, MINE)
    // The frame holds what was typed without loading again; it says so once Edit ends, or not in time.
    if (reported) lands(MINE, FIRST)
    else hook.rerender({ html: MINE })
    expect(hook.result.current.chip).toBeNull()
    lands(AGENT)
    await rtl.act(async () => hook.result.current.undo())
    expect(wrote).toEqual([MINE])
  }
})

test("Undo back to a version the person typed turns to Redo, and the agent's next one is a change", async () => {
  const { hook, lands } = await ownPage(MINE, MINE)
  lands(AGENT)
  await rtl.act(async () => hook.result.current.undo())
  lands(MINE)
  expect(hook.result.current.chip).toMatchObject({ undone: true, busy: false })
  lands(NEXT)
  expect(hook.result.current.chip).toMatchObject({ count: 1, undone: false, busy: false })
  // Typed by hand with no Undo under way, it is still no news.
  lands(MINE)
  expect(hook.result.current.chip).toMatchObject({ undone: false, before: MINE, after: NEXT })
})

test("the page before still reports after the next one arrived: the change is said all the same", async () => {
  const { useArtifactChanges } = await import("../../src/ui/artifact/ArtifactChanges.tsx")
  const hook = rtl.renderHook(
    ({ html }: { html: string }) => useArtifactChanges({ file: "checkout.html", html }),
    { initialProps: { html: "<p id='a'>A</p>" } },
  )
  rtl.act(() => hook.result.current.onSnapshot([item("#a", "A", 0)], "first"))
  hook.rerender({ html: "<p id='a'>B</p>" })
  // The first document's second look, half a second after it loaded, lands in between.
  rtl.act(() => hook.result.current.onSnapshot([item("#a", "A", 0)], "first"))
  expect(hook.result.current.chip).toBeNull()
  rtl.act(() => hook.result.current.onSnapshot([item("#a", "B", 0)], "second"))
  expect(hook.result.current.chip?.count).toBe(1)
})

test("an agent edit under the chip stops Undo with a problem in the danger colour", async () => {
  const calls: unknown[] = []
  const api = {
    artifactSource: async () => ({ revision: "rev-9", html: "<html>edited again</html>" }),
    artifactMutate: async (_where: unknown, _file: string, change: unknown) => {
      calls.push(change)
      return { file: "checkout.html", revision: "x" }
    },
  }
  const { page } = revisionPage(api)
  const view = rtl.render(page("<html><body><p id='a'>A</p></body></html>"))
  await snapshot(view, [item("#a", "A", 0)])
  view.rerender(page("<html><body><p id='a'>B</p></body></html>"))
  await snapshot(view, [item("#a", "B", 0)])
  const chip = await view.findByTestId("artifact-change-chip")
  rtl.fireEvent.click(rtl.within(chip).getByRole("button", { name: "Undo" }))
  const problem = await rtl.within(chip).findByRole("alert")
  expect(problem.textContent).toBe("The page changed again. Nothing was undone.")
  expect(problem.className).toContain("ac-problem")
  expect(calls).toEqual([])
})

test.each([
  [false, "can be undone"],
  [true, "has no Undo where the App only reads its pages"],
])("a lasting artifact's change (read only: %p) %s", async (fixed) => {
  const api = {
    artifactSource: async () => ({ revision: "r" }),
    artifactMutate: async () => ({ file: "x", revision: "y" }),
  }
  const { page } = revisionPage(api, ".qualitylayer/artifacts/checkout/index.html", fixed)
  const view = rtl.render(page("<html><body><p id='a'>A</p></body></html>"))
  await snapshot(view, [item("#a", "A", 0)])
  view.rerender(page("<html><body><p id='a'>B</p></body></html>"))
  await snapshot(view, [item("#a", "B", 0)])
  const chip = await view.findByTestId("artifact-change-chip")
  expect(rtl.within(chip).queryAllByRole("button", { name: "Undo" })).toHaveLength(fixed ? 0 : 1)
  expect(rtl.within(chip).getByRole("button", { name: "Show" })).toBeTruthy()
})

describe("a control's size and nested words", () => {
  test("a button made wider, or its nested words reworded, is a change; a container's size alone is not", () => {
    const before = [
      { ...item("#pay", "Pay €29", 100, 40, 90), leaf: true },
      item("#form", "", 0, 300, 400),
    ]
    const wider = [
      { ...item("#pay", "Pay €29", 100, 40, 400), leaf: true },
      item("#form", "", 0, 320, 400),
    ]
    expect(changedParts(before, wider)).toEqual([{ x: 10, y: 100, width: 400, height: 40 }])
    const reworded = [
      { ...item("#pay", "Pay €39", 100, 40, 90), leaf: true },
      item("#form", "", 0, 300, 400),
    ]
    expect(changedParts(before, reworded)).toEqual([{ x: 10, y: 100, width: 90, height: 40 }])
  })
})

test("`artifact show --changed` landing after the edit names the change already on the chip", async () => {
  const { page } = revisionPage({})
  const view = rtl.render(page("<html><body><p id='a'>A</p><p id='b'>B</p></body></html>"))
  await snapshot(view, [item("#a", "A", 0), item("#b", "B", 40)])
  // The agent's edit lands first, without its line…
  view.rerender(page("<html><body><p id='a'>A2</p><p id='b'>B2</p></body></html>"))
  await snapshot(view, [item("#a", "A2", 0), item("#b", "B2", 40)])
  await rtl.waitFor(() =>
    expect(view.getByTestId("artifact-change-chip").textContent).toContain("2 changes"),
  )
  // …then the line, written into the page as a second revision with nothing else changed.
  view.rerender(
    page(
      "<html><head><meta name=\"ql:changed\" content=\"Both lines reworded\"></head><body><p id='a'>A2</p><p id='b'>B2</p></body></html>",
    ),
  )
  await snapshot(view, [item("#a", "A2", 0), item("#b", "B2", 40)])
  await rtl.waitFor(() =>
    expect(view.getByTestId("artifact-change-chip").textContent).toContain("Both lines reworded"),
  )
  expect(view.getByTestId("artifact-change-chip").textContent).toContain("2 changes")
})

test("a read-only page shows what changed without Undo", async () => {
  const { page } = revisionPage({})
  const view = rtl.render(page("<html><body><p id='a'>A</p></body></html>"))
  await snapshot(view, [item("#a", "A", 0)])
  view.rerender(page("<html><body><p id='a'>B</p></body></html>"))
  await snapshot(view, [item("#a", "B", 0)])
  const chip = await view.findByTestId("artifact-change-chip")
  expect(rtl.within(chip).queryByRole("button", { name: "Undo" })).toBeNull()
  expect(rtl.within(chip).getByRole("button", { name: "Show" })).toBeTruthy()
})
