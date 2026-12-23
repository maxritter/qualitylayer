import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import type { BoardAction, BoardCard } from "../../src/core/board/types.ts"
import type { Route } from "../../src/ui/hooks-route.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { BoardLinks } = await import("../../src/ui/board/BoardLinks.tsx")
const { ProductBoardActions } = await import("../../src/ui/board/bridge.tsx")

const card = (id: string, rest: Partial<BoardCard> = {}): BoardCard => ({
  id,
  title: `Idea ${id}`,
  state: "idea",
  priority: "normal",
  agent: "codex",
  context: [],
  updated: 1,
  ...rest,
})
const original = globalThis.fetch
let cards: BoardCard[]
let sent: BoardAction[]

beforeEach(() => {
  cards = [card("B-1"), card("B-2", { state: "shipped" })]
  sent = []
  globalThis.fetch = mock(async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      const action = JSON.parse(String(init.body)) as BoardAction
      sent.push(action)
      const context = action.context ?? []
      cards =
        action.op === "link"
          ? cards.map((item) => (item.id === action.id ? { ...item, context } : item))
          : [...cards, card("B-3", { context, task: action.ref })]
    }
    const board = { ok: true, revision: 4, agents: ["codex"], inbox: [], activity: [], cards }
    return new Response(JSON.stringify(board))
  }) as unknown as typeof fetch
})
afterEach(() => {
  rtl.cleanup()
  globalThis.fetch = original
})
afterAll(() => unmountDom(rtl))

test("an artifact goes to an open idea, and a shipped one is not offered", async () => {
  const go = mock<(route: Route) => void>()
  const view = rtl.render(
    <BoardLinks project="pay" title="Receipt" go={go} target={{ file: "a.html", section: "x" }} />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Linked ideas" }))
  rtl.fireEvent.click(await view.findByRole("button", { name: "Add to idea" }))
  expect(view.queryByText("B-2 · Idea B-2")).toBeNull()
  rtl.fireEvent.click(view.getByText("B-1 · Idea B-1"))
  await rtl.waitFor(() =>
    expect(go).toHaveBeenCalledWith({ view: "board", project: "pay", card: "B-1" }),
  )
  const context = [{ kind: "artifact", text: "Receipt", ref: "a.html", section: "x" }]
  expect(sent).toEqual([expect.objectContaining({ op: "link", id: "B-1", context, revision: 4 })])
})

test("a task no card has yet links itself and opens its card", async () => {
  const go = mock<(route: Route) => void>()
  const view = rtl.render(
    <BoardLinks project="pay" title="Task" go={go} target={{ task: "pay~t" }} />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Linked ideas" }))
  rtl.fireEvent.click(await view.findByRole("button", { name: "Link task" }))
  await rtl.waitFor(() =>
    expect(go).toHaveBeenCalledWith({ view: "board", project: "pay", card: "B-3" }),
  )
  expect(sent).toEqual([expect.objectContaining({ op: "link-task", ref: "pay~t", revision: 4 })])
})

test("an insight goes to the chosen idea or a new one", async () => {
  const go = mock<(route: Route) => void>()
  const view = rtl.render(
    <ProductBoardActions
      project="pay"
      go={go}
      evidence={{ ref: "product:research:r1", text: "People wait" }}
    />,
  )
  const select = view.getByLabelText("Link insight to idea")
  await view.findByText("B-1 · Idea B-1")
  rtl.fireEvent.change(select, { target: { value: "B-1" } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Link to idea" }))
  await rtl.waitFor(() =>
    expect(go).toHaveBeenCalledWith({ view: "board", project: "pay", card: "B-1" }),
  )
  const context = [{ kind: "research", ref: "product:research:r1", text: "People wait" }]
  expect(sent).toEqual([expect.objectContaining({ op: "link", id: "B-1", context })])
  expect(await view.findByRole("button", { name: "Open card B-1" })).toBeDefined()
})
