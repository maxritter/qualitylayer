import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ProductWorkspaceResponse } from "../../src/ui/api-product.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ProductResearchTab } = await import("../../src/ui/product/ProductResearchTab.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

type Data = Extract<ProductWorkspaceResponse, { initialized: true }>

const data = {
  initialized: true,
  projectId: "stays",
  contextId: "ctx",
  research: [
    {
      id: "ins1",
      kind: "insight",
      title: "Guests want totals",
      description: "People compare total prices.",
      references: ["src1", "ghost"],
      claims: [{ id: "c1", text: "Totals build trust", sources: ["src1"], journey: [] }],
    },
    {
      id: "src1",
      kind: "source",
      title: "Interview notes",
      description: "Interview notes",
      references: ["ins1#c1"],
    },
  ],
  researchLinks: { S1: ["ins1"] },
  prd: {
    stories: [
      { id: "S1", title: "Search listings" },
      { id: "S2", title: "Show total price" },
      { id: "S3", title: "Unrelated" },
    ],
    records: [{ id: "S2", frontMatter: { evidence: ["ins1#c1"] } }],
  },
} as unknown as Data

function mount(record?: string, onLink = mock()) {
  const go = mock()
  const view = rtl.render(
    <ProductResearchTab data={data} record={record} go={go} onLink={onLink} bridge={false} />,
  )
  return { view, go, onLink }
}

test("the research list groups entries by kind and filters by search", () => {
  const { view, go } = mount()
  expect(view.getByText("Insights")).toBeTruthy()
  expect(view.getByText("Sources")).toBeTruthy()
  expect(view.queryByText("Analyses")).toBeNull()
  rtl.fireEvent.click(view.getByText("Guests want totals"))
  expect(go).toHaveBeenLastCalledWith({
    view: "product",
    project: "stays",
    tab: "research",
    record: "ins1",
  })
  rtl.fireEvent.change(view.getByRole("searchbox"), { target: { value: "zzz" } })
  expect(view.getByText("No matching research.")).toBeTruthy()
})

test("a research record shows evidence, claims, linked stories and the story link", () => {
  const { view, go, onLink } = mount("ins1")
  expect(view.getByText("People compare total prices.")).toBeTruthy()
  expect(view.getByText("Interview notes")).toBeTruthy()
  expect(view.getByText("Source unavailable · ghost")).toBeTruthy()
  rtl.fireEvent.click(view.getByText("Totals build trust"))
  expect(go).toHaveBeenLastCalledWith({
    view: "product",
    project: "stays",
    tab: "research",
    record: "ins1#c1",
  })
  expect(view.getAllByRole("button", { name: "Search listings" })).toHaveLength(1)
  expect(view.getAllByRole("button", { name: "Show total price" })).toHaveLength(1)
  expect(view.queryByRole("button", { name: "Unrelated" })).toBeNull()
  rtl.fireEvent.change(view.getByLabelText("Choose a story"), { target: { value: "S1" } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Detach from story" }))
  expect(onLink).toHaveBeenLastCalledWith("ins1", "S1", false)
  rtl.fireEvent.change(view.getByLabelText("Choose a story"), { target: { value: "S3" } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Attach to story" }))
  expect(onLink).toHaveBeenLastCalledWith("ins1", "S3", true)
})

test("a claim shows its own evidence and the stories citing it", () => {
  const { view } = mount("ins1#c1")
  expect(view.getByText("Totals build trust")).toBeTruthy()
  expect(view.getByRole("button", { name: "Interview notes" })).toBeTruthy()
  expect(view.queryByText("Source unavailable · ghost")).toBeNull()
  expect(view.getByRole("button", { name: "Show total price" })).toBeTruthy()
  expect(view.queryByRole("button", { name: "Search listings" })).toBeNull()
})

test("an unknown record or claim is reported unavailable", () => {
  expect(mount("nope").view.getByText("This research record is unavailable. nope")).toBeTruthy()
  rtl.cleanup()
  expect(mount("ins1#zz").view.getByText(/This research record is unavailable/)).toBeTruthy()
})
