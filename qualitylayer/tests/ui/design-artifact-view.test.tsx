import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { coreCatalogMap } from "../../src/core/design/catalog.ts"
import type { DesignModel } from "../../src/core/design/schema.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const toasts: string[] = []
const { toast } = await import("sonner")
toast.success = ((words: string) => {
  toasts.push(words)
  return words
}) as typeof toast.success
const { DesignArtifactView } = await import("../../src/ui/design/DesignArtifactView.tsx")
const { LastingArtifactView } = await import("../../src/ui/artifacts/LastingArtifactView.tsx")
const { designArtifactMark } = await import("../../src/ui/artifacts/artifact-context.ts")
const { serializeContextualRequest } = await import(
  "../../src/ui/agent-window/conversation/context-draft.ts"
)
type DesignPlaces = import("../../src/ui/design/use-design-selection.ts").DesignPlaces
type ContextualRequest =
  import("../../src/ui/agent-window/conversation/context-draft.ts").ContextualRequest

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

function sampleModel(): DesignModel {
  return {
    tokens: { radius: 8, spacing: 4 },
    fixtures: {},
    components: {
      ...coreCatalogMap(),
      cmp_custom_map: {
        id: "cmp_custom_map",
        name: "Availability map",
        shadcn: "custom",
        props: {},
        drawing: {
          svg: `<svg viewBox="0 0 120 40"><rect x="2" y="2" width="116" height="36" fill="none" stroke="currentColor"/><text x="12" y="24" font-size="12" fill="currentColor">May 2026</text></svg>`,
        },
      },
    },
    screens: {
      scr_master: {
        id: "scr_master",
        name: "Stays frame",
        master: true,
        root: {
          id: "m_root",
          kind: "stack",
          children: [
            { id: "m_head", componentId: "cmp_text", props: { text: "Stays", size: "lg" } },
            { id: "m_area", componentId: "cmp_area", props: { name: "content" } },
          ],
        },
      },
      scr_results: {
        id: "scr_results",
        name: "1.1 Search results",
        masterId: "scr_master",
        root: {
          id: "r_root",
          kind: "stack",
          children: [
            {
              id: "r_card",
              componentId: "cmp_card",
              props: { title: "Lisbon · Alfama loft", description: "€620 total" },
              goesTo: { screenId: "scr_detail" },
            },
            { id: "r_map", componentId: "cmp_custom_map", props: {} },
          ],
        },
      },
      scr_detail: {
        id: "scr_detail",
        name: "1.2 Listing detail",
        masterId: "scr_master",
        root: {
          id: "d_root",
          kind: "stack",
          children: [
            {
              id: "d_sheet",
              componentId: "cmp_sheet",
              props: { title: "Price breakdown", dim: false },
              slots: {
                content: [
                  {
                    id: "d_slot_btn",
                    componentId: "cmp_button",
                    props: { label: "Show 86 stays", variant: "default" },
                    goesTo: { screenId: "scr_results" },
                  },
                ],
              },
            },
          ],
        },
        variants: [
          {
            id: "var_dim",
            name: "Breakdown sheet",
            root: {
              id: "d_root_v",
              kind: "stack",
              children: [
                {
                  id: "d_sheet_v",
                  componentId: "cmp_sheet",
                  props: { title: "Price breakdown", dim: true },
                },
              ],
            },
          },
        ],
      },
    },
    flows: {
      flw_search: {
        id: "flw_search",
        name: "Search for a stay",
        type: "master",
        status: "confirmed",
        steps: [
          { id: "stp_1", screenId: "scr_results" },
          { id: "stp_2", screenId: "scr_detail" },
        ],
      },
    },
  }
}

describe("DesignArtifactView", () => {
  test("returning from a missing flow to the artifact opens the first screen", () => {
    const props = {
      projectId: "stays",
      artifactName: "stays-app",
      title: "Stays",
      initialModel: sampleModel(),
    }
    const view = rtl.render(<DesignArtifactView {...props} section="flow:missing" />)
    expect(view.getByText("This flow is unavailable.")).toBeTruthy()
    view.rerender(<DesignArtifactView {...props} />)
    expect(view.queryByText("This flow is unavailable.")).toBeNull()
    expect(view.getByTestId("design-screen-canvas").getAttribute("data-screen-id")).toBe(
      "scr_results",
    )
    view.unmount()
  })

  test("a changed design is read again on the same screen, and the screens follow its flow", async () => {
    const model = sampleModel()
    const renamed = structuredClone(model)
    const detail = renamed.screens.scr_detail
    if (!detail) throw new Error("sample screen")
    detail.name = "1.2 Detail, revised"
    let served = model
    const client = { getDesign: mock(async () => ({ model: served, revision: "r" })) }
    const props = {
      projectId: "stays",
      artifactName: "stays-app",
      title: "Stays",
      client: client as never,
    }
    const view = rtl.render(<DesignArtifactView {...props} revision="1" />)
    rtl.fireEvent.click(await view.findByRole("button", { name: "1.2 Listing detail" }))
    served = renamed
    view.rerender(<DesignArtifactView {...props} revision="2" />)
    await view.findByRole("button", { name: "1.2 Detail, revised" })
    expect(view.getByTestId("design-screen-canvas").getAttribute("data-screen-id")).toBe(
      "scr_detail",
    )
    expect(client.getDesign).toHaveBeenCalledTimes(2)
  })

  test("Send fix to agent reports only what reached the agent panel", async () => {
    let staged = false
    const view = rtl.render(
      <DesignArtifactView
        projectId="stays"
        artifactName="stays-app"
        title="Stays"
        initialModel={sampleModel()}
        onAskAgent={async () => staged}
      />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: /^Checks/ }))
    const send = () => rtl.fireEvent.click(view.getAllByText("Send fix to agent")[0] as HTMLElement)
    send()
    await new Promise((done) => setTimeout(done, 10))
    expect(toasts).toEqual([])
    staged = true
    send()
    await rtl.waitFor(() => expect(toasts).toEqual(["Ready in the agent panel"]))
  })

  test("offers no detail level, switches tabs, plays hotspots, inspects components, and dispatches rule fixes", () => {
    const onAskAgent = mock((_prompt: string) => undefined)
    const view = rtl.render(
      <DesignArtifactView
        projectId="stays"
        artifactName="stays-app"
        title="Stays"
        initialModel={sampleModel()}
        onAskAgent={onAskAgent}
      />,
    )

    expect(view.getByText("May 2026")).toBeTruthy()
    expect(view.queryByRole("group", { name: "Detail" })).toBeNull()

    // Clicking a node with goesTo while Play hotspots is OFF annotates instead of navigating
    rtl.fireEvent.click(view.getByText("Lisbon · Alfama loft"))
    expect(view.getByTestId("design-screen-canvas").getAttribute("data-screen-id")).toBe(
      "scr_results",
    )
    expect(onAskAgent).toHaveBeenCalledTimes(1)

    // Activate Play hotspots and navigate to Listing detail via node.goesTo
    rtl.fireEvent.click(view.getByTestId("design-play-toggle"))
    rtl.fireEvent.click(view.getByText("Lisbon · Alfama loft"))
    expect(view.getByTestId("design-screen-canvas").getAttribute("data-screen-id")).toBe(
      "scr_detail",
    )
    // Sheet renders node.slots.content children
    expect(view.getByText("Show 86 stays")).toBeTruthy()

    // Switch to Breakdown sheet variant (dim=true) on the States strip
    const variants = view.getByRole("tablist", { name: "Variants of 1.2 Listing detail" })
    rtl.fireEvent.click(rtl.within(variants).getByRole("tab", { name: "Breakdown sheet" }))
    expect(view.getByText("Dim overlay on")).toBeTruthy()
    expect(
      rtl
        .within(variants)
        .getByRole("tab", { name: "Breakdown sheet" })
        .getAttribute("aria-selected"),
    ).toBe("true")
    // + asks the agent for another state; nothing is edited here
    rtl.fireEvent.click(view.getByRole("button", { name: "Add a state" }))
    expect(onAskAgent.mock.calls.at(-1)?.[0]).toBe(
      "Add a state to stays-app / 1.2 Listing detail: ",
    )

    // The Flow tab draws the storyboard and opens a screen on click
    rtl.fireEvent.click(view.getByText("Flow"))
    expect(view.getByTestId("design-flow-graph")).toBeTruthy()
    rtl.fireEvent.click(view.getByTestId("flow-node-scr_results"))
    expect(view.getByTestId("design-screen-canvas").getAttribute("data-screen-id")).toBe(
      "scr_results",
    )

    // Components tab renders inspector
    rtl.fireEvent.click(view.getByRole("button", { name: /^Components/ }))
    expect(view.getByTestId("design-component-inspector")).toBeTruthy()

    // Checks tab shows Rule 2 finding and sends fix prompt to agent
    rtl.fireEvent.click(view.getByRole("button", { name: /^Checks/ }))
    expect(view.getByTestId("design-checks-panel")).toBeTruthy()
    const fixButtons = view.getAllByText("Send fix to agent")
    expect(fixButtons.length).toBeGreaterThan(0)
    rtl.fireEvent.click(fixButtons[0] as HTMLElement)
    expect(onAskAgent).toHaveBeenCalled()
    expect(onAskAgent.mock.calls.some((call) => String(call[0]).includes("Rule 2"))).toBe(true)
  })

  test("a click chooses a part with its path, Shift adds one, the path widens, + asks for a state", async () => {
    const model = sampleModel()
    // A MakeKit screen that is a state of another shows on that screen's strip, not in the picker.
    model.screens.scr_results_empty = {
      id: "scr_results_empty",
      name: "1.1 Search results – Empty",
      masterId: "scr_master",
      variantOf: "scr_results",
      root: {
        id: "e_root",
        kind: "stack",
        children: [{ id: "e_text", componentId: "cmp_text", props: { text: "No stays" } }],
      },
    } as DesignModel["screens"][string]
    const seen: (DesignPlaces | null)[] = []
    const view = rtl.render(
      <DesignArtifactView
        projectId="stays"
        artifactName="stays-app"
        title="Stays"
        initialModel={model}
        onPlaces={(places) => seen.push(places)}
      />,
    )
    expect(view.queryByRole("button", { name: "1.1 Search results – Empty" })).toBeNull()
    const strip = view.getByRole("tablist", { name: "Variants of 1.1 Search results" })
    expect(
      rtl
        .within(strip)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Default", "Empty"])

    rtl.fireEvent.click(view.getByText("Lisbon · Alfama loft"))
    const one = seen.at(-1)
    expect(one?.section).toBe("screen:scr_results")
    expect(one?.places.map((p) => p.path)).toEqual([
      ["1.1 Search results", "Stack", "Card · Lisbon · Alfama loft"],
    ])
    expect(one?.places[0]?.nodeId).toBe("r_card")
    const card = view.getByText("Lisbon · Alfama loft").closest("[data-node-id]")
    expect(card?.getAttribute("data-ql-picked")).toBe("")

    // Shift-click adds a numbered place; the master frame's own part leads with its name.
    rtl.fireEvent.click(view.getByText("Stays", { selector: ".ql-pc-text" }), { shiftKey: true })
    const two = seen.at(-1)
    expect(two?.places.map((p) => p.nodeId)).toEqual(["r_card", "m_head"])
    expect(two?.places[1]?.path).toEqual(["Stays frame", "Stack", "Text · Stays"])
    expect(card?.getAttribute("data-ql-picked")).toBe("1")

    // The path widens the place to the stack around it; × lets one go; clear lets all go.
    rtl.act(() => two?.widen?.(1))
    expect(seen.at(-1)?.places.map((p) => p.nodeId)).toEqual(["r_card", "m_root"])
    rtl.act(() => seen.at(-1)?.remove?.(0))
    expect(seen.at(-1)?.places.map((p) => p.nodeId)).toEqual(["m_root"])
    rtl.act(() => seen.at(-1)?.clear())
    expect(seen.at(-1)).toBeNull()
    expect(view.container.querySelector("[data-ql-picked]")).toBeNull()

    // The imported state shows in place; + opens the field ready to ask for another state.
    rtl.fireEvent.click(rtl.within(strip).getByRole("tab", { name: "Empty" }))
    expect(view.getByTestId("design-screen-canvas").getAttribute("data-screen-id")).toBe(
      "scr_results_empty",
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Add a state" }))
    const state = seen.at(-1)
    expect(state?.prefill).toBe("Add a state: ")
    expect(state?.section).toBe("screen:scr_results_empty")
    expect(state?.places[0]?.path.at(-1)).toBe("States · Default, Empty")
    // Another state closes that field too, though no part was chosen.
    rtl.fireEvent.click(rtl.within(strip).getByRole("tab", { name: "Default" }))
    expect(seen.at(-1)).toBeNull()
    rtl.fireEvent.click(rtl.within(strip).getByRole("tab", { name: "Empty" }))

    // With Play hotspots on, a click belongs to the prototype.
    const before = seen.length
    rtl.fireEvent.click(view.getByTestId("design-play-toggle"))
    rtl.fireEvent.click(view.getByText("No stays"))
    expect(seen.slice(before).filter(Boolean)).toEqual([])
    view.unmount()
  })

  test("the screen draws an HTML page's marks: hover tag, corner brackets, numbered pins", () => {
    const seen: (DesignPlaces | null)[] = []
    const view = rtl.render(
      <DesignArtifactView
        projectId="stays"
        artifactName="stays-app"
        title="Stays"
        initialModel={sampleModel()}
        onPlaces={(places) => seen.push(places)}
      />,
    )
    const card = view.getByText("Lisbon · Alfama loft")
    const marks = () => view.queryByTestId("design-marks")
    expect(marks()).toBeNull()

    // The part under the pointer gets a tag with its name and size.
    rtl.fireEvent.pointerOver(card)
    expect(marks()?.querySelector(".ql-des-hover-tag")?.textContent).toBe(
      "Card · Lisbon · Alfama loft · 0×0",
    )

    // A chosen part trades the tag for corner brackets; a second place numbers both.
    rtl.fireEvent.click(card)
    expect(marks()?.querySelector(".ql-des-hover-tag")).toBeNull()
    const chosen = () => view.queryAllByTestId("design-mark-chosen")
    expect(chosen()).toHaveLength(1)
    expect(chosen()[0]?.querySelectorAll(".ql-des-tick")).toHaveLength(4)
    expect(chosen()[0]?.querySelector(".ql-des-num")).toBeNull()
    rtl.fireEvent.click(view.getByText("Stays", { selector: ".ql-pc-text" }), { shiftKey: true })
    expect(chosen().map((mark) => mark.querySelector(".ql-des-num")?.textContent)).toEqual([
      "1",
      "2",
    ])

    // Sent: each place keeps a numbered pin after the field closes; a failed send leaves none.
    const pins = () => view.queryAllByTestId("design-mark-pin").map((pin) => pin.textContent)
    rtl.act(() => seen.at(-1)?.sending?.())
    rtl.act(() => seen.at(-1)?.settled?.("failed"))
    expect(pins()).toEqual([])
    rtl.act(() => seen.at(-1)?.sending?.())
    rtl.act(() => seen.at(-1)?.settled?.("sent"))
    rtl.act(() => seen.at(-1)?.clear())
    expect(chosen()).toHaveLength(0)
    expect(pins()).toEqual(["1", "2"])

    // The agent's revision lands: the pins show a check.
    view.rerender(
      <DesignArtifactView
        projectId="stays"
        artifactName="stays-app"
        title="Stays"
        initialModel={sampleModel()}
        onPlaces={(places) => seen.push(places)}
      />,
    )
    expect(pins()).toEqual(["✓", "✓"])

    // Another screen: its marks go.
    rtl.fireEvent.click(view.getByRole("button", { name: "1.2 Listing detail" }))
    expect(marks()).toBeNull()
    view.unmount()
  })

  test("its bar is every artifact's: back, zoom, Comment, Share and the panel, each named", () => {
    const onBack = mock(() => {})
    const view = rtl.render(
      <DesignArtifactView
        projectId="stays"
        artifactName="stays-app"
        title="Stays"
        initialModel={sampleModel()}
        back={{ label: "Product", onClick: onBack }}
        onPlaces={() => {}}
        exportFile={async () => ({ name: "stays.html", type: "text/html", base64: "" })}
        panel={{ open: true, onToggle: () => {}, agent: null, name: "", state: "nobody" }}
      />,
    )
    const bar = rtl.within(view.getByRole("toolbar", { name: "Artifact" }))
    rtl.fireEvent.click(bar.getByRole("button", { name: "Back to Product" }))
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(bar.getByRole("button", { name: "Share" })).toBeTruthy()
    expect(bar.getByRole("button", { name: "Hide the agent and files" })).toBeTruthy()
    expect(bar.getByRole("heading", { level: 1 }).textContent).toBe("Stays")
    // Fitted, a screen fills the room at its own size; one click shows another step, one leads back.
    const zoom = bar.getByTestId("artifact-zoom")
    rtl.fireEvent.click(bar.getByRole("button", { name: "Zoom in" }))
    expect(zoom.textContent).toBe("125%")
    rtl.fireEvent.click(zoom)
    expect(zoom.textContent).toBe("Fit")
    // Pointing and Play are one choice: the screen's clicks go to one of them.
    const feedback = () => bar.getByRole("button", { name: "Comment" }).getAttribute("aria-pressed")
    expect(feedback()).toBe("true")
    rtl.fireEvent.click(view.getByRole("button", { name: "Play hotspots" }))
    expect(feedback()).toBe("false")
    rtl.fireEvent.click(bar.getByRole("button", { name: "Comment" }))
    expect(feedback()).toBe("true")
    expect(view.getByTestId("design-play-toggle").getAttribute("aria-pressed")).toBe("false")
    view.unmount()
  })

  test("the keyboard reaches each part: Tab stops on it, Enter chooses, Shift+Space adds", () => {
    const seen: (DesignPlaces | null)[] = []
    const view = rtl.render(
      <DesignArtifactView
        projectId="stays"
        artifactName="stays-app"
        title="Stays"
        initialModel={sampleModel()}
        onPlaces={(places) => seen.push(places)}
      />,
    )
    // A card is a real button (Enter clicks it); the stack around it and the heading are not.
    const card = view.getByText("Lisbon · Alfama loft").closest<HTMLElement>("[data-node-id]")
    const stack = card?.parentElement?.closest<HTMLElement>("[data-node-id]")
    const head = view
      .getByText("Stays", { selector: ".ql-pc-text" })
      .closest<HTMLElement>("[data-node-id]")
    if (!card || !stack || !head) throw new Error("parts not drawn")
    expect(card.tagName).toBe("BUTTON")
    expect(card.hasAttribute("tabindex")).toBe(false)
    expect(stack.tabIndex).toBe(0)
    stack.focus()
    rtl.fireEvent.keyDown(stack, { key: "Enter" })
    const stackId = stack.dataset.nodeId ?? ""
    expect(seen.at(-1)?.places.map((p) => p.nodeId)).toEqual([stackId])
    rtl.fireEvent.keyDown(head, { key: " ", shiftKey: true })
    expect(seen.at(-1)?.places.map((p) => p.nodeId)).toEqual([stackId, "m_head"])
    // Other keys stay the page's own.
    const count = seen.length
    rtl.fireEvent.keyDown(stack, { key: "a" })
    expect(seen.length).toBe(count)
    // Play hotspots take the screen back: its parts leave the Tab order.
    rtl.fireEvent.click(view.getByTestId("design-play-toggle"))
    expect(stack.hasAttribute("tabindex")).toBe(false)
    view.unmount()
  })

  test("the agent gets the screen's address and each chosen part's path and id", async () => {
    const target = {
      kind: "artifact" as const,
      endpointScope: "http://127.0.0.1:4100",
      project: "stays",
      scope: "project" as const,
      id: "stays",
      file: ".qualitylayer/artifacts/stays-app/design.json",
    }
    const box = { x: 4, y: 8, width: 120, height: 32 }
    const mark = designArtifactMark({
      api: { artifactContext: async () => ({ revision: "rev9" }) },
      target,
      title: "Stays Design",
      file: target.file,
      selection: {
        id: "design-1",
        section: "screen:scr_detail:var_dim",
        places: [
          {
            nodeId: "d_sheet_v",
            name: "Sheet · Price breakdown",
            path: ["1.2 Listing detail · Breakdown sheet", "Stack", "Sheet · Price breakdown"],
            quote: "Price breakdown",
            box,
            rect: box,
          },
        ],
        clear: () => {},
      },
    })
    expect(mark?.path?.at(-1)).toBe("Sheet · Price breakdown")
    const text = serializeContextualRequest(await (mark?.context() as Promise<ContextualRequest>))
    expect(text).toContain('Section: "screen:scr_detail:var_dim"')
    expect(text).toContain('Place: "Stays Design › Sheet · Price breakdown"')
    expect(text).toContain(
      '1. "1.2 Listing detail · Breakdown sheet › Stack › Sheet · Price breakdown" at 4, 8, 120 × 32 "d_sheet_v": "Price breakdown"',
    )
    expect(text).toContain('Revision: "rev9"')
  })

  test("LastingArtifactView skips artifactPage fetch for kind=design and exposes sidebar toggle", async () => {
    const artifactPage = mock(async () => "<html></html>")
    const api = {
      artifactPage,
      lastingArtifact: async () => ({
        project: { id: "stays", name: "Stays" },
        artifact: {
          name: "stays-app",
          kind: "design" as const,
          title: "Stays Design",
          purpose: "Prototype",
          entry: "design.json",
          pages: [{ page: "design.json", file: ".qualitylayer/artifacts/stays-app/design.json" }],
          updated: 1,
          revision: "rev1",
          thumb: null,
          alsoIn: [],
          changing: [],
        },
      }),
      lastingHistory: async () => ({ entries: [] }),
      artifactContext: mock(async () => ({ revision: "rev1" })),
    }
    const view = rtl.render(
      <LastingArtifactView
        api={api as never}
        route={{
          view: "artifact",
          project: "stays",
          file: ".qualitylayer/artifacts/stays-app/design.json",
        }}
        name="stays-app"
        page="design.json"
        overview={
          {
            data: {
              projects: [
                {
                  id: "stays",
                  name: "Stays",
                  lasting: [
                    {
                      name: "stays-app",
                      kind: "design",
                      title: "Stays Design",
                      purpose: "Prototype",
                      entry: "design.json",
                      pages: [
                        {
                          page: "design.json",
                          file: ".qualitylayer/artifacts/stays-app/design.json",
                        },
                      ],
                      updated: 1,
                      revision: "rev1",
                      thumb: null,
                      alsoIn: [],
                      changing: [],
                    },
                  ],
                  personal: [],
                  tasks: [],
                },
              ],
            },
            loading: false,
            error: null,
            reload: () => {},
          } as never
        }
        projects={[{ id: "stays", name: "Stays", paths: ["/tmp/stays"], lastSeen: 1 }]}
        tasks={[]}
        looks={{ projects: {} } as never}
        version={1}
        go={() => {}}
        width={1280}
        compact={false}
        railSize={{ width: 360, min: 280, max: 600, setWidth: () => {}, reset: () => {} }}
        resizing={false}
        onResizing={() => {}}
        fullScreen={false}
        onFullScreen={() => {}}
        menu={null}
      />,
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(artifactPage).not.toHaveBeenCalled()
    expect(view.getByTestId("artifact-side")).toBeTruthy()
  })
})
