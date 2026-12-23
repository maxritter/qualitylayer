import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { BoardState } from "../../src/core/board/types.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { troubleControls } = await import("../../src/ui/board/BoardViews.tsx")
const { CardDialog } = await import("../../src/ui/board/CardDialog.tsx")
const { AgentRequest } = await import("../../src/ui/board/ask.tsx")
const { startTiming } = await import("../../src/ui/board/presentation.ts")

const original = globalThis.fetch
afterEach(() => {
  rtl.cleanup()
  globalThis.fetch = original
})
afterAll(() => unmountDom(rtl))

const board = (rest: Partial<BoardState>): BoardState => ({
  revision: 1,
  paused: false,
  cards: [],
  inbox: [],
  activity: [],
  ...rest,
})
const queued = {
  id: "B-1",
  title: "Dunning emails",
  priority: "normal" as const,
  agent: "claude-code",
  context: [],
  state: "scheduled" as const,
  updated: 1,
}
const signedOut = board({ agents: ["codex"], agentGaps: { codex: "signed-out" } })

test.each([
  [board({ agents: [] }), "No agent is installed", "Set up an agent"],
  [signedOut, "Codex is not signed in", "Sign in to Codex"],
  [
    board({ agents: ["codex"], agentGaps: { "claude-code": "not-installed" }, cards: [queued] }),
    "Claude Code not installed",
    "Set up Claude Code",
  ],
  [
    board({ agents: ["codex"], agentGaps: { "claude-code": "turned-off" }, cards: [queued] }),
    "Claude Code turned off",
    "Set up Claude Code",
  ],
])("the Board says what its agent lacks and opens Setup: %#", (state, text, action) => {
  const go = mock()
  const input = { machines: [], busy: false, refresh: mock(), go }
  const trouble = troubleControls([{ board: state }], input)
  const view = rtl.render(
    <>
      {trouble?.status}
      {trouble?.action}
    </>,
  )
  expect(view.getByRole("status").textContent).toBe(text)
  rtl.fireEvent.click(view.getByRole("button", { name: action }))
  expect(go).toHaveBeenCalledWith({ view: "setup" })
})

test("a Board whose agents can run, or are not read yet, says nothing", () => {
  const input = { machines: [], busy: false, refresh: mock(), go: mock() }
  expect(troubleControls([{ board: board({ agents: ["codex"] }) }], input)).toBeUndefined()
  expect(troubleControls([{ board: board({ cards: [queued] }) }], input)).toBeUndefined()
  const lacking = board({ agents: ["codex"], agentGaps: { "claude-code": "not-installed" } })
  expect(startTiming(lacking, "claude-code")).toStartWith("Claude Code is not installed.")
  expect(startTiming(signedOut, "codex")).toBe("")
})

test("a card whose agent is not signed in offers the sign-in in place of planning", () => {
  const go = mock()
  const card = { ...queued, state: "idea" as const, agent: "codex" }
  const view = rtl.render(
    <CardDialog
      card={card}
      board={{ ...signedOut, cards: [card] }}
      project="pay"
      reports={[]}
      go={go}
      close={mock()}
      mutate={mock(async () => true)}
      busy={false}
      error=""
    />,
  )
  expect(view.queryByRole("button", { name: "Start planning" })).toBeNull()
  expect(view.getByText("Codex is not signed in, so it cannot plan yet.")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Sign in to Codex" }))
  expect(go).toHaveBeenCalledWith({ view: "setup" })
})

test("Ask agent names the signed-out agent and leads to Setup", async () => {
  globalThis.fetch = mock(
    async () => new Response(JSON.stringify({ ok: true, ...signedOut })),
  ) as unknown as typeof fetch
  const view = rtl.render(<AgentRequest project="pay" scope="Board" close={mock()} />)
  const link = await view.findByRole("link", { name: "Sign in to Codex" })
  expect(link.getAttribute("href")).toBe("#/setup")
  expect(view.getByRole("status").textContent).toBe("Codex is not signed in. Sign in to Codex")
})
