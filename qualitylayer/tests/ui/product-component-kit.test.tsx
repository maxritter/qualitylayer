import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { DesignModel, DesignOp } from "../../src/core/design/schema.ts"
import type { DesignInspectResponse, ProductDesignClient } from "../../src/ui/api-product.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ProductComponentKit } = await import("../../src/ui/product/ProductComponentKit.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const model: DesignModel = {
  components: {
    badge: {
      id: "badge",
      name: "Badge",
      shadcn: "Badge",
      props: {
        tone: { type: "enum", default: "calm", values: ["calm", "loud"] },
        on: { type: "boolean", default: false },
        count: { type: "number", default: 1 },
        label: { type: "string", default: "New" },
        items: { type: "array", default: ["a"] },
      },
      variants: ["default", "outline"],
      states: ["default", "hover"],
    },
  },
  screens: {
    frame: {
      id: "frame",
      name: "Frame",
      master: true,
      root: { id: "frame-root", kind: "stack", children: [{ id: "b1", componentId: "badge" }] },
    },
    home: {
      id: "home",
      name: "Home",
      masterId: "frame",
      root: { id: "home-root", kind: "stack", children: [{ id: "b2", componentId: "badge" }] },
    },
  },
  flows: {},
  tokens: { radius: 6 },
  fixtures: {},
} as DesignModel

const target: DesignInspectResponse = {
  dir: "/designs/kit",
  revision: "r1",
  model: {
    ...model,
    components: {},
    screens: { home: { id: "home", name: "Home", root: { id: "home-root", kind: "stack" } } },
  },
}

function mount(overrides: Partial<ProductDesignClient> = {}) {
  const applied: { ops: readonly DesignOp[]; revision?: string }[] = []
  const client = {
    getDesign: async () => target,
    listDesigns: async () => [{ name: "kit", title: "Kit design" }],
    applyDesignOps: async (
      _project: string,
      _name: string,
      ops: readonly DesignOp[],
      rev?: string,
    ) => {
      applied.push({ ops, revision: rev })
      return { ...target, revision: `r${applied.length + 1}` }
    },
    ...overrides,
  } as unknown as ProductDesignClient
  const onOpen = mock()
  const view = rtl.render(
    <ProductComponentKit
      model={model}
      project="payments"
      artifact="source"
      client={client}
      onOpen={onOpen}
      onLibrary={() => {}}
    />,
  )
  return { view, applied, onOpen }
}

test("the kit shows options, property controls and where a component is used", async () => {
  const { view, onOpen } = mount()
  expect(view.getByText("Variant")).toBeTruthy()
  expect(view.getByText("State")).toBeTruthy()
  expect((view.getByLabelText("tone") as HTMLSelectElement).value).toBe("calm")
  expect((view.getByLabelText("on") as HTMLInputElement).type).toBe("checkbox")
  expect((view.getByLabelText("count") as HTMLInputElement).type).toBe("number")
  expect((view.getByLabelText("label") as HTMLInputElement).type).toBe("text")
  expect(view.getByText('["a"]')).toBeTruthy()
  expect(view.queryByText("Reset overrides")).toBeNull()
  rtl.fireEvent.change(view.getByLabelText("tone"), { target: { value: "loud" } })
  expect((view.getByLabelText("tone") as HTMLSelectElement).value).toBe("loud")
  rtl.fireEvent.click(view.getByText("Reset overrides"))
  expect((view.getByLabelText("tone") as HTMLSelectElement).value).toBe("calm")
  expect(view.getByText("In master")).toBeTruthy()
  rtl.fireEvent.click(view.getByText("In master").closest("button") as HTMLElement)
  expect(onOpen).toHaveBeenCalledWith("home", undefined, ["frame-root", "b1"])
})

test("adding a draft instance saves it and undo restores the screen", async () => {
  const { view, applied } = mount()
  rtl.fireEvent.click(view.getByText("Choose destination design"))
  const destination = await view.findByText("Kit design")
  rtl.fireEvent.change(destination.closest("select") as HTMLSelectElement, {
    target: { value: "kit" },
  })
  const screen = await view.findByLabelText("Screen")
  rtl.fireEvent.change(screen, { target: { value: "home" } })
  rtl.fireEvent.click(view.getByText("Add draft instance"))
  await view.findByText("Discard draft")
  rtl.fireEvent.click(view.getByText("Save instance"))
  await view.findByText("Saved component instance.")
  expect(applied[0]?.revision).toBe("r1")
  expect(applied[0]?.ops.map((op) => op.op)).toEqual(["addComponent", "updateScreen"])
  rtl.fireEvent.click(view.getByText("Undo"))
  await view.findByText("Undid component change.")
  expect(applied[1]?.ops.map((op) => op.op)).toEqual(["updateScreen", "deleteComponent"])
  expect(applied[1]?.revision).toBe("r2")
})
