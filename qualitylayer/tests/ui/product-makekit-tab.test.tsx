import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { MakekitChange, MakekitComparison } from "../../src/core/product/import-makekit.ts"
import type { ProductDesignClient } from "../../src/ui/api-product.ts"
import { ApiError } from "../../src/ui/http.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ProductMakekitTab } = await import("../../src/ui/product/ProductMakekitTab.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const base = {
  productName: "Payments",
  artifact: "checkout",
  screens: 2,
  flows: 1,
  components: 0,
  stories: 3,
  insights: 4,
  revision: "rev",
}

function comparison(changes: MakekitChange[]): MakekitComparison {
  return { ...base, changes }
}

const changes: MakekitChange[] = [
  { id: "a", title: "Added story", state: "new", after: "new text" },
  { id: "b", title: "Brief", state: "changed", before: "old", after: "next" },
  { id: "c", title: "Research", state: "conflict", before: "local", after: "source" },
  { id: "d", title: "Gone", state: "missing" },
]

function mount(client: Partial<ProductDesignClient>, onApplied = mock(async () => {})) {
  const view = rtl.render(
    <ProductMakekitTab
      client={client as ProductDesignClient}
      project="payments"
      onApplied={onApplied}
    />,
  )
  return { view, onApplied }
}

async function compareFolder(view: ReturnType<typeof rtl.render>) {
  rtl.fireEvent.change(view.getByLabelText("MakeKit folder path"), {
    target: { value: "/MakeKit/Payments" },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Compare" }))
  await view.findByText("Payments")
}

test("a comparison labels each change and applies the selection", async () => {
  const applyMakekit = mock(async () => base)
  const { view, onApplied } = mount({
    compareMakekit: async () => comparison(changes),
    applyMakekit,
  })
  await compareFolder(view)
  expect(view.getByText("3 stories · 2 screens · 4 insights")).toBeTruthy()
  expect(view.getByText("New")).toBeTruthy()
  expect(view.getByText("Updated")).toBeTruthy()
  expect(view.getByText("Keep local edit")).toBeTruthy()
  expect(view.getByText("Missing from MakeKit")).toBeTruthy()
  expect(view.getAllByText("Review changes")).toHaveLength(2)
  rtl.fireEvent.click(view.getByRole("checkbox", { name: /Research/ }))
  expect(view.getByText("Use MakeKit")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Apply 3 changes" }))
  await view.findByText("Applied 3 changes.")
  expect(applyMakekit).toHaveBeenCalledWith("payments", {
    sourceDir: "/MakeKit/Payments",
    revision: "rev",
    select: ["a", "b", "c"],
    useSource: ["c"],
  })
  expect(onApplied).toHaveBeenCalled()
})

test("long comparisons fold and a stale comparison is dropped on conflict", async () => {
  const many = Array.from({ length: 30 }, (_, index) => ({
    id: `s${index}`,
    title: `Story ${index}`,
    state: "new" as const,
  }))
  const { view } = mount({
    compareMakekit: async () => comparison(many),
    applyMakekit: async () => {
      throw new ApiError("Source changed", 409, "conflict")
    },
  })
  await compareFolder(view)
  expect(view.getAllByRole("checkbox")).toHaveLength(24)
  rtl.fireEvent.click(view.getByRole("button", { name: "Show all 30 changes" }))
  expect(view.getAllByRole("checkbox")).toHaveLength(30)
  rtl.fireEvent.click(view.getByRole("button", { name: "Apply 30 changes" }))
  await view.findByText("Source changed")
  expect(view.queryByText("Payments")).toBeNull()
})
