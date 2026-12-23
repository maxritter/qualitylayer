// Settings on a computer with one agent: Models opens on it, and Usage says nothing about limits of
// agents that are not there.

import { afterAll, afterEach, expect, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { AgentLimits } from "../../src/core/limits/index.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ModelsTab } = await import("../../src/ui/settings/Models.tsx")
const { UsageTab } = await import("../../src/ui/settings/Usage.tsx")
const { stripCells } = await import("../../src/ui/sidebar/limits-face.ts")
const { SECTIONS } = await import("../../src/ui/settings/sections.ts")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const chosen = (view: ReturnType<typeof rtl.render>) =>
  view.getByTestId("models-agent").querySelector('[aria-checked="true"]')?.textContent

test("Models opens on the first installed agent, and a pick or a link wins", () => {
  const page = (props: object) => (
    <ModelsTab config={DEFAULT_CONFIG} permitted onChange={() => {}} {...props} />
  )
  const view = rtl.render(page({}))
  view.rerender(page({ available: ["codex"] }))
  expect(chosen(view)).toBe("Codex")
  rtl.fireEvent.click(view.getByRole("radio", { name: "Pi" }))
  expect(chosen(view)).toBe("Pi")
  view.rerender(page({ available: ["codex"], initialAgent: "grok" }))
  expect(chosen(view)).toBe("Grok")
})

const without = (agent: string, name: string, cause: AgentLimits["cause"]): AgentLimits =>
  ({
    agent,
    name,
    state: "unavailable",
    cause,
    source: null,
    at: null,
    plan: null,
    windows: [],
    reason: "",
  }) as never

test("Usage leaves out the limits of an agent that is not installed", async () => {
  const limits = [
    without("claude-code", "Claude Code", "failed"),
    without("codex", "Codex", "failed"),
    without("copilot", "Copilot", "not-read"),
  ]
  const view = rtl.render(
    <UsageTab
      config={DEFAULT_CONFIG}
      onChange={() => {}}
      installed={["codex"]}
      loadLimits={async () => limits}
    />,
  )
  await rtl.waitFor(() => expect(view.getAllByTestId("agent-limits")).toHaveLength(1))
  expect(view.getByTestId("agent-limits").textContent).toBe("CodexCouldn't read limits")
})

test("the sidebar's usage strip has no cell for an agent that is not installed", () => {
  expect(stripCells([without("claude-code", "Claude Code", "not-installed")], 0)).toEqual([])
})

test("the Models and Usage pages name no internal file and no runner fee", () => {
  const view = rtl.render(<ModelsTab config={DEFAULT_CONFIG} permitted onChange={() => {}} />)
  expect(view.container.textContent).not.toContain("override.yaml")
  expect(SECTIONS.find((section) => section.id === "usage")?.lead).not.toContain("runner")
})
