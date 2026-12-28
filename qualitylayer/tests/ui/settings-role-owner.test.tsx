// Settings › Models: which agent takes each factory role, and the one move that gives it to another.
// The Factories page sends a role whose agent is missing here.
import { afterAll, afterEach, expect, test } from "bun:test"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { refuseSettingsPatch } from "../../src/core/config.ts"
import { settleConfig } from "../../src/core/config-settle.ts"
import { type Config, DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { FactorySpec, FactoryTeammateReadiness } from "../../src/factory-contracts.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl = await mountDom()
const { ModelsTab } = await import("../../src/ui/settings/Models.tsx")
const { FactoryReadinessBar } = await import("../../src/ui/factory/FactoryReadinessBar.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

function page(config: Config, available: NativeAgent[], agent: NativeAgent) {
  const saved: unknown[] = []
  const view = rtl.render(
    <ModelsTab
      config={config}
      available={available}
      initialAgent={agent}
      permitted
      onChange={(patch) => {
        saved.push(patch)
        return null
      }}
    />,
  )
  const owner = (role: string) =>
    rtl.within(view.getByTestId(`model-role-ql-${role}`)).getByTestId("role-owner")
  return { view, saved, owner }
}

test("with only Codex installed every role names Codex and offers nothing", () => {
  const { view, owner } = page(DEFAULT_CONFIG, ["codex"], "codex")
  for (const role of ["planner", "builder", "reviewer", "fast"])
    expect(owner(role).textContent).toBe("Runs on Codex")
  expect(view.queryByRole("button", { name: /for this role/ })).toBeNull()
})

test("the action gives one role to the agent the page is about, as its own setting", async () => {
  const { saved, owner } = page(DEFAULT_CONFIG, ["claude-code", "codex"], "codex")
  expect(owner("reviewer").textContent).toContain("Runs on Claude Code")
  rtl.fireEvent.click(
    rtl.within(owner("reviewer")).getByRole("button", { name: "Use Codex for this role" }),
  )
  await rtl.waitFor(() => expect(saved).toHaveLength(1))
  expect(saved[0]).toEqual({ factoryRoles: { "ql/reviewer": { agent: "codex" } } })
  expect(refuseSettingsPatch(saved[0])).toBeNull()
})

test("a chosen agent that is missing stays named, with the switch beside it", () => {
  const config: Config = {
    ...DEFAULT_CONFIG,
    factoryRoles: { "ql/builder": { agent: "claude-code" } },
  }
  const { owner } = page(config, ["codex"], "codex")
  expect(owner("builder").textContent).toBe(
    "Runs on Claude Code · not installed or turned offUse Codex for this role",
  )
  expect(owner("planner").textContent).toBe("Runs on Codex")
})

test("an agent that is not on this computer is never offered", () => {
  const { view } = page(DEFAULT_CONFIG, ["codex"], "grok")
  expect(view.queryByRole("button", { name: /for this role/ })).toBeNull()
})

test("a role an agent was chosen for follows the model the page edits", () => {
  const config = structuredClone(DEFAULT_CONFIG)
  config.factoryRoles = { "ql/fast": { agent: "codex" } }
  config.implement.defaults.codex.builder = "gpt-6.1-sol"
  const { view } = page(config, ["codex"], "codex")
  const fast = view.getByRole("combobox", { name: "ql/fast model in Codex" })
  expect(fast.textContent).toContain("GPT-6.1 Sol")
})

test("another model for Reviewer keeps the effort chosen on the Factories page", async () => {
  const config = structuredClone(DEFAULT_CONFIG)
  config.factoryRoles = { "ql/reviewer": { agent: "claude-code", effort: "low" } }
  const { view, saved } = page(config, ["claude-code", "codex"], "claude-code")
  rtl.fireEvent.click(view.getByRole("combobox", { name: "ql/reviewer model in Claude Code" }))
  chooseOption(rtl, await view.findByRole("option", { name: /^Sonnet/ }))
  await rtl.waitFor(() => expect(saved).toHaveLength(1))
  expect(saved[0]).toMatchObject({ models: { "claude-code": { judge: expect.any(String) } } })
  const after = settleConfig(config, saved[0])
  expect(after.factoryRoles?.["ql/reviewer"]).toEqual({ agent: "claude-code", effort: "low" })
})

test("a factory whose role waits for a missing agent leads to the switch in Settings › Models", () => {
  const readiness = {
    validDefinition: true,
    readyOnThisMachine: false,
    unconsentedItems: [],
    requiredTools: [],
    unsupportedCapabilities: [],
    gitVisibility: { overall: "committed", files: [], runtimeFilesStillIgnored: true },
    bindings: [
      {
        workerId: "lead",
        status: "missing-cli",
        resolvedAgent: null,
        remediation: {
          label: "Choose another agent",
          action: "map-role",
          targetAgent: "claude-code",
          targetRole: "ql/builder",
          switchTo: "codex",
        },
      },
    ],
  } as unknown as FactoryTeammateReadiness
  const spec = { builtIn: true, diagnostics: [] } as unknown as FactorySpec
  const view = rtl.render(<FactoryReadinessBar spec={spec} readiness={readiness} />)
  expect(view.getByRole("status").textContent).toContain(
    "Claude Code is not installed or turned off",
  )
  const move = view.getByRole("link", { name: "Switch to Codex in Settings › Models" })
  expect(move.getAttribute("href")).toContain("settings/models")
  expect(move.getAttribute("href")).toContain("codex")
})
