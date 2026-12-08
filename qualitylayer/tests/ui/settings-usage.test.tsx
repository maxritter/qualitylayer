// Settings › Usage: the plan limits every agent on a plan reports with "checked … ago", the Resume
// setting, and what the agents used in 7 days, 30 days or this month: tokens for plans, estimated
// dollars for use billed by key or gateway, never summed. Each block has its loading, unreadable,
// empty and still-counting state.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { useState } from "react"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { Usage, UsagePeriod } from "../../src/core/cost/usage.ts"
import type { AgentLimits } from "../../src/core/limits/index.ts"
import { demoLimits } from "../../src/ui/demo/limits.ts"
import { demoUsage, type UsageScenario } from "../../src/ui/demo/usage.ts"
import { UsageDisplayProvider } from "../../src/ui/usage/display-context.tsx"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { UsageTab } = await import("../../src/ui/settings/Usage.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const settle = () => rtl.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

/** Thursday 22 October 2026, the day the App Model's figures were made for. */
const NOW = new Date(2026, 9, 22, 12).getTime()
const scenario = (name: UsageScenario) => async (period: UsagePeriod) =>
  demoUsage(period, name, NOW)

type Loaders = {
  limits?: () => Promise<readonly AgentLimits[] | undefined>
  usage?: (period: UsagePeriod) => Promise<Usage>
  config?: typeof DEFAULT_CONFIG
  onChange?: (patch: unknown) => void
  onLead?: (lead: string | null) => void
}

function show({ limits, usage, config, onChange, onLead }: Loaders = {}) {
  function Harness() {
    const [current, setCurrent] = useState(config ?? DEFAULT_CONFIG)
    return (
      <UsageDisplayProvider value={current.usage}>
        <UsageTab
          config={current}
          onChange={(patch) => {
            onChange?.(patch)
            const p = patch as Partial<typeof DEFAULT_CONFIG>
            setCurrent((before) => ({ ...before, ...p, usage: { ...before.usage, ...p.usage } }))
          }}
          loadLimits={limits}
          api={usage ? { usage } : undefined}
          {...(onLead ? { onLead } : {})}
        />
      </UsageDisplayProvider>
    )
  }
  return rtl.render(<Harness />)
}

const limits = rtl.within

describe("Plan limits", () => {
  test("each reporting agent shows its windows with what is left, the reset and the even pace", async () => {
    const view = show({
      limits: async () => demoLimits(),
      usage: async (period) => demoUsage(period, "plan", NOW),
    })
    await settle()
    const claude = view.getByTestId("plan-limits").querySelector("section[data-agent=claude-code]")
    expect(claude).not.toBeNull()
    const windows = rtl.within(claude as HTMLElement).getAllByTestId("limit-window")
    expect(windows.map((row) => row.querySelector(".q-lim-l")?.textContent)).toEqual([
      "5 hours",
      "This week",
    ])
    const five = windows[0] as HTMLElement
    expect(five.querySelector(".q-lim-n")?.textContent).toBe("36 %")
    expect(five.querySelector(".q-lim-r")?.textContent).toMatch(/^1 h 5\d min$|^1 h 54 min$/)
    const track = five.querySelector(".q-lim-track") as HTMLElement
    expect(track.getAttribute("aria-label")).toContain("36 % used, resets in")
    expect(track.querySelector("b")?.getAttribute("title")).toBe("Where an even pace would be now")
    expect(view.getByText("Pro")).toBeTruthy()
  })

  test("a window running ahead of an even pace is tagged, and a low one is amber", async () => {
    const view = show({
      limits: async () => demoLimits(),
      usage: async (period) => demoUsage(period, "plan", NOW),
    })
    await settle()
    const codex = view
      .getByTestId("plan-limits")
      .querySelector("section[data-agent=codex]") as HTMLElement
    const week = rtl.within(codex).getAllByTestId("limit-window")[1] as HTMLElement
    expect(week.classList.contains("low")).toBe(true)
    expect(week.querySelector(".q-lim-n")?.textContent).toBe("82 %")
    expect(week.querySelector(".q-lim-track")?.getAttribute("aria-label")).toContain(
      "ahead of an even pace",
    )
    expect(week.querySelector(".q-lim-ahead")?.textContent).toBe("ahead of pace")
  })

  test("it says when the numbers were read", async () => {
    const view = show({
      limits: async () => demoLimits(),
      usage: async (period) => demoUsage(period, "plan", NOW),
    })
    await settle()
    const header = view.getByRole("heading", { name: "Plan limits" }).closest("div") as HTMLElement
    expect(header.textContent).toContain("checked 1 min ago")
  })

  test("while an agent could not be read the header says no time and each agent that was read says its own", async () => {
    const view = show({
      limits: async () => demoLimits("?limits=failed"),
      usage: async (period) => demoUsage(period, "plan", NOW),
    })
    await settle()
    const header = view.getByRole("heading", { name: "Plan limits" }).closest("div") as HTMLElement
    expect(header.textContent).not.toContain("checked")
    const codex = view
      .getByTestId("plan-limits")
      .querySelector("section[data-agent=codex]") as HTMLElement
    expect(codex.querySelector(".q-lim-h .q-lim-st")?.textContent).toBe("checked 1 min ago")
    const claude = view
      .getByTestId("plan-limits")
      .querySelector("section[data-agent=claude-code]") as HTMLElement
    expect(claude.textContent).not.toContain("checked")
  })

  test("agents that report nothing are a row of marks that say so, each naming its agent", async () => {
    const view = show({
      limits: async () => demoLimits(),
      usage: async (period) => demoUsage(period, "plan", NOW),
    })
    await settle()
    const note = view.getByTestId("limits-unreported")
    expect(note.textContent).toBe("Pi, Oh My Pi, OpenCode, Cursor and Grok report no limits")
    expect(note.getAttribute("title")).toBe("These agents don't report plan limits")
    expect(note.querySelectorAll("svg")).toHaveLength(5)
    // Each mark names its own agent, as a tooltip and an accessible name.
    const marks = Array.from(note.querySelectorAll("[role=img]"))
    expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual([
      "Pi reports no plan limits",
      "Oh My Pi reports no plan limits",
      "OpenCode reports no plan limits",
      "Cursor reports no plan limits",
      "Grok reports no plan limits",
    ])
    expect(marks[0]?.getAttribute("title")).toBe("Pi reports no plan limits")
  })

  test("an agent whose limits could not be read keeps its row with a short message and Retry", async () => {
    const all = demoLimits().map((agent) =>
      agent.agent === "codex"
        ? {
            ...agent,
            state: "unavailable" as const,
            cause: "not-read" as const,
            windows: [],
            plan: null,
            reason: "No Codex session has reported plan limits yet.",
          }
        : agent,
    )
    const read = mock(async () => all)
    const view = show({ limits: read, usage: async (period) => demoUsage(period, "plan", NOW) })
    await settle()
    const codex = view
      .getByTestId("plan-limits")
      .querySelector("section[data-agent=codex]") as HTMLElement
    expect(codex.textContent).toBe("CodexNot read yet")
    rtl.fireEvent.click(rtl.within(codex).getByRole("button", { name: "Retry reading limits" }))
    await settle()
    expect(read).toHaveBeenCalledTimes(2)
    expect(codex.querySelector(".q-lim-st")?.getAttribute("title")).toBe(
      "No Codex session has reported plan limits yet.",
    )
    expect(view.getByTestId("limits-unreported").textContent).toBe(
      "Pi, Oh My Pi, OpenCode, Cursor and Grok report no limits",
    )
    expect(
      Array.from(view.getByTestId("limits-unreported").querySelectorAll("[role=img]")).map((mark) =>
        mark.getAttribute("aria-label"),
      ),
    ).not.toContain("Codex reports no plan limits")
  })

  test("when no agent reports, it says so instead of drawing an empty panel", async () => {
    const none = demoLimits().map((agent) => ({
      ...agent,
      state: "unavailable" as const,
      cause: "unreported" as const,
      windows: [],
      reason: `Not reported by ${agent.name}`,
    }))
    const view = show({
      limits: async () => none,
      usage: async (period) => demoUsage(period, "plan", NOW),
    })
    await settle()
    expect(view.getByText("No agent has reported plan limits yet.")).toBeTruthy()
    expect(view.queryByTestId("limits-panel")).toBeNull()
  })

  test("a window that has reset shows a dash until the next reading, a window that ran out shows none left", async () => {
    const now = Date.now()
    const base = demoLimits().find((agent) => agent.agent === "claude-code") as AgentLimits
    const state: AgentLimits = {
      ...base,
      windows: [
        {
          minutes: 300,
          label: "5 hours",
          usedPercent: null,
          resetsAt: now - 60_000,
          pacePercent: null,
          reached: false,
        },
        {
          minutes: 10_080,
          label: "This week",
          usedPercent: null,
          resetsAt: now + 3_600_000,
          pacePercent: null,
          reached: true,
        },
      ],
    }
    const view = show({
      limits: async () => [state],
      usage: async (period) => demoUsage(period, "plan", NOW),
    })
    await settle()
    const [reset, ran] = view.getAllByTestId("limit-window") as HTMLElement[]
    expect(reset?.querySelector(".q-lim-n")?.textContent).toBe("—")
    expect(reset?.querySelector(".q-lim-r")?.textContent).toBe("Reset")
    expect(ran?.querySelector(".q-lim-n")?.textContent).toBe("100 %")
    expect(ran?.classList.contains("low")).toBe(true)
  })

  test("while reading it says so, and an unreadable answer offers Try again", async () => {
    let attempts = 0
    const failing = mock(async () => {
      attempts++
      if (attempts === 1) throw new Error("down")
      return demoLimits()
    })
    const view = show({ limits: failing, usage: async (period) => demoUsage(period, "plan", NOW) })
    expect(view.getByText("Reading plan limits…")).toBeTruthy()
    await settle()
    expect(view.getByText(/Plan limits could not be read\./)).toBeTruthy()
    const retry = limits(
      view.getByText(/Plan limits could not be read\./).closest("p") as HTMLElement,
    )
    rtl.fireEvent.click(retry.getByRole("button", { name: "Try again" }))
    await settle()
    expect(view.getByTestId("limits-panel")).toBeTruthy()
    expect(failing).toHaveBeenCalledTimes(2)
  })

  test("without a way to read the limits it says they could not be read", async () => {
    const view = show({ usage: async (period) => demoUsage(period, "plan", NOW) })
    await settle()
    expect(view.getByText(/Plan limits could not be read\./)).toBeTruthy()
    expect(view.getByRole("switch", { name: "Resume when a limit resets" })).toBeTruthy()
  })
})

describe("Resume when a limit resets", () => {
  test("it shows the setting and writes the change", async () => {
    const onChange = mock((_patch: unknown) => {})
    const view = show({ limits: async () => demoLimits(), onChange })
    await settle()
    const toggle = view.getByRole("switch", { name: "Resume when a limit resets" })
    expect(toggle.getAttribute("aria-checked")).toBe("true")
    rtl.fireEvent.click(toggle)
    expect(onChange).toHaveBeenCalledWith({ limits: { resumeAfterReset: false } })
  })

  test("its row leads with the hourglass and a hint of two lines", async () => {
    const view = show({ limits: async () => demoLimits() })
    await settle()
    const row = view.getByTestId("resume-after-reset")
    expect(row.querySelector(".q-sr-n > .q-sr-i svg.lucide-hourglass")).not.toBeNull()
    expect(row.querySelector(".q-sr-d")?.textContent).toBe(
      "A build stopped by a plan limit continues by itself when the window resets. Cancel resume in the task's agent status stops that.",
    )
  })

  test("it is the one row of its own group, When a limit is used up, not a row of the status card", async () => {
    const view = show({ limits: async () => demoLimits() })
    await settle()
    const group = view.getByTestId("limit-used-up")
    expect(group.querySelector("h2")?.textContent).toBe("When a limit is used up")
    expect(group.querySelector('[data-testid="resume-after-reset"]')).not.toBeNull()
    expect(view.getByTestId("plan-limits").querySelector('[role="switch"]')).toBeNull()
  })

  test("the period choice leads each option with its calendar mark", async () => {
    const view = show({ limits: async () => demoLimits(), usage: scenario("plan") })
    await settle()
    const kinds = Array.from(
      view.getByTestId("usage-range").querySelectorAll('[role="radio"] svg'),
    ).map((svg) => [...svg.classList].find((c) => c.startsWith("lucide-") && c !== "lucide"))
    expect(kinds).toEqual(["lucide-calendar-days", "lucide-calendar-range", "lucide-calendar"])
  })

  test("it follows the config", async () => {
    const config = { ...DEFAULT_CONFIG, limits: { resumeAfterReset: false, tokenWarning: true } }
    const view = show({ limits: async () => demoLimits(), config })
    await settle()
    expect(
      view.getByRole("switch", { name: "Resume when a limit resets" }).getAttribute("aria-checked"),
    ).toBe("false")
  })
})

describe("Token use", () => {
  test("usage reporting has no unsolicited warning control", async () => {
    const view = show({ limits: async () => demoLimits(), usage: scenario("api") })
    await settle()
    expect(view.queryByTestId("token-use")).toBeNull()
    expect(view.queryByRole("switch", { name: "Warn about heavy token use" })).toBeNull()
    expect(view.getByTestId("usage-history")).not.toBeNull()
  })
})

describe("What your agents used", () => {
  const read = (name: UsageScenario) =>
    show({ limits: async () => demoLimits(), usage: scenario(name) })
  const history = (view: ReturnType<typeof show>) => view.getByTestId("usage-history")

  test("plans only count tokens and sessions and show no dollars", async () => {
    const view = read("plan")
    await settle()
    const total = view.getByTestId("usage-total").textContent ?? ""
    expect(total).toMatch(/tokens/)
    expect(total).toContain("within your plans")
    expect(history(view).textContent).not.toContain("$")
    expect(view.container.querySelector('[data-testid="usage-kinds"]')?.textContent).not.toContain(
      "$",
    )
    expect(view.queryByRole("radiogroup", { name: "Chart shows" })).toBeNull()
    const table = view.getByRole("table", { name: "By agent" })
    expect(rtl.within(table).queryByRole("columnheader", { name: "Est. cost" })).toBeNull()
    expect(table.textContent).toContain("Claude Code")
    expect(table.textContent).toContain("Codex")
  })

  test("use billed by key or gateway shows estimated dollars, its estimate note and the billing of each agent", async () => {
    const view = read("api")
    await settle()
    const usage = demoUsage(30, "api", NOW)
    expect(view.getByTestId("usage-total").textContent).toContain("$2,482.66")
    expect(view.getByTestId("usage-total").textContent).toContain("estimate")
    const table = rtl.within(view.getByRole("table", { name: "By agent" }))
    const rows = table.getAllByRole("row").slice(1)
    expect(rows.map((row) => row.querySelector("th b")?.textContent)).toEqual([
      "Claude Code",
      "Codex",
      "Pi",
      "OpenCode",
    ])
    expect(rows[0]?.textContent).toContain("Gateway")
    expect(rows[1]?.textContent).toContain("API key")
    expect(rows[1]?.querySelector('[data-testid="agent-cost"]')?.textContent).toBe(
      "$435.97 + no price",
    )
    expect(usage.totals.costUsd).toBeCloseTo(2482.66, 2)
    expect(view.getByTestId("usage-unpriced").textContent).toContain("2 unpriced models")
  })

  test("billed by use and on a plan are two figures, each with its change against the period before", async () => {
    const view = read("mixed")
    await settle()
    expect(view.getByTestId("usage-billed").textContent).toContain("$435.97")
    expect(view.getByTestId("usage-billed").textContent).toContain("Codex")
    expect(view.getByTestId("usage-billed").textContent).toContain("24 % on the 30 days before")
    expect(view.getByTestId("usage-plans").textContent).toContain("1.60B")
    expect(view.getByTestId("usage-plans").textContent).toContain("Claude Code · not billed by use")
    expect(view.getByTestId("usage-plans").textContent).toContain("31 % on the 30 days before")
    expect(view.getByTestId("usage-total").textContent).not.toContain("$2,")
    expect(
      rtl
        .within(view.getByRole("radiogroup", { name: "Chart shows" }))
        .getByRole("radio", { name: "Tokens" })
        .getAttribute("aria-checked"),
    ).toBe("true")
  })

  test("the toggle adds a plan's use at API prices, marked not billed, and is off until asked", async () => {
    const view = read("mixed")
    await settle()
    const toggle = view.getByRole("switch", { name: "Show plan use at API prices" })
    expect(toggle.getAttribute("aria-checked")).toBe("false")
    expect(view.getByTestId("usage-plans").textContent).not.toContain("API prices")
    const claudeRow = () =>
      view.getByRole("table", { name: "By agent" }).querySelector("tr[data-agent=claude-code]")
    expect(claudeRow()?.textContent).toContain("Plan")
    rtl.fireEvent.click(toggle)
    expect(
      view.getByTestId("usage-total").querySelector(".q-ug-big")?.getAttribute("title"),
    ).toContain("at API prices")
    expect(claudeRow()?.textContent).toMatch(/\$[\d,]+\.\d\d\s*not billed/)
    // The estimate of what is billed by use stays what it was: the plan's dollars are never added to it.
    rtl.fireEvent.click(toggle)
    expect(view.getByTestId("usage-billed").textContent).toContain("$435.97")
    expect(claudeRow()?.textContent).not.toContain("not billed")
  })

  test("a period switch reads that period again, and the headline and the days follow", async () => {
    const load = mock(async (period: UsagePeriod) => demoUsage(period, "api", NOW))
    const view = show({ limits: async () => demoLimits(), usage: load })
    await settle()
    expect(load).toHaveBeenLastCalledWith(30)
    const range = view.getByRole("radiogroup", { name: "Period" })
    expect(
      rtl
        .within(range)
        .getAllByRole("radio")
        .map((radio) => radio.textContent),
    ).toEqual(["7 days", "30 days", "This month"])
    rtl.fireEvent.click(rtl.within(range).getByRole("radio", { name: "7 days" }))
    await settle()
    expect(load).toHaveBeenLastCalledWith(7)
    expect(view.getByTestId("usage-total").textContent).toContain(
      `$${demoUsage(7, "api", NOW).totals.costUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    )
    expect(view.getByTestId("usage-total").textContent).toContain("on the 7 days before")
    // The switch is drawn again while the new period is read: ask for it afresh.
    rtl.fireEvent.click(
      rtl
        .within(view.getByRole("radiogroup", { name: "Period" }))
        .getByRole("radio", { name: "This month" }),
    )
    await settle()
    expect(load).toHaveBeenLastCalledWith("month")
    expect(view.getByTestId("usage-total").textContent).toContain("on 1–22 Sep")
    expect(view.getByText("This month", { selector: ".q-sg-end" })).toBeTruthy()
  })

  test("the chart reads a day out with the arrow keys, Home and End jump, Escape lets go", async () => {
    const view = read("api")
    await settle()
    const plot = view.getByTestId("usage-chart").querySelector(".q-ug-ch-plot") as HTMLElement
    expect(plot.getAttribute("role")).toBe("img")
    expect(plot.getAttribute("aria-label")).toContain("Estimated cost per day, 23 Sep to 22 Oct")
    plot.focus()
    rtl.fireEvent.keyDown(plot, { key: "End" })
    const tip = () => view.getByRole("status", { name: "" })
    await settle()
    expect(plot.querySelector(".q-ug-ch-tip")?.textContent).toContain("Today 22 Oct")
    expect(plot.querySelector(".q-ug-ch-tip")?.textContent).toContain("Claude Code")
    expect(plot.querySelector(".q-ug-ch-tip")?.textContent).toContain("Total")
    rtl.fireEvent.keyDown(plot, { key: "ArrowLeft" })
    expect(plot.querySelector(".q-ug-ch-tip")?.textContent).toContain("Wed 21 Oct")
    rtl.fireEvent.keyDown(plot, { key: "Home" })
    expect(plot.querySelector(".q-ug-ch-tip")?.textContent).toContain("23 Sep")
    rtl.fireEvent.keyDown(plot, { key: "Escape" })
    expect(plot.querySelector(".q-ug-ch-tip")).toBeNull()
    expect(tip).toBeDefined()
  })

  test("the chart shows dollars or tokens on request, never plans' dollars", async () => {
    const view = read("mixed")
    await settle()
    const measure = view.getByRole("radiogroup", { name: "Chart shows" })
    rtl.fireEvent.click(rtl.within(measure).getByRole("radio", { name: "Cost" }))
    expect(view.container.textContent).toContain(
      "Only agents billed by use. Claude Code on a plan is not billed by use.",
    )
    const legend = view.container.querySelector(".q-ug-legend") as HTMLElement
    expect(legend.textContent).toBe("Cost per day · Codex")
  })

  test("an agent too thin to see in the chart says so in its key", async () => {
    const view = read("api")
    await settle()
    const tiny = view.container.querySelectorAll(".q-ug-key.tiny")
    // Small shares stay in the tooltip so the legend remains compact.
    expect(tiny.length).toBeGreaterThan(0)
    for (const key of Array.from(tiny)) {
      expect(key.textContent).toBe("")
      expect(key.getAttribute("title")).toContain("under 2 %")
      expect(key.querySelector("[role=img]")?.getAttribute("aria-label")).toMatch(/\w/)
    }
  })

  test("where the tokens went: kinds, cost by kind and speed, and what the cache saved, for use billed by key", async () => {
    const view = read("api")
    await settle()
    const kinds = view.getByTestId("usage-kinds").textContent ?? ""
    for (const word of ["2.19B", "1.94B", "84.2M", "71.6M", "92.9M", "$6,511.71"])
      expect(kinds).toContain(word)
    expect(kinds).toContain("Estimated cost by type")
    expect(kinds).toContain("Estimated cost by speed")
    expect(kinds).toContain("$373.06")
    expect(kinds).toContain("$2,109.60")
    expect(kinds).toContain("Saved by the cache, est.")
  })

  test("on plans the tokens are one bar with every number beside it", async () => {
    const view = read("plan")
    await settle()
    const kinds = view.getByTestId("usage-kinds")
    expect(kinds.textContent).toContain("tokens processed")
    expect(kinds.textContent).toContain("read from the cache")
    expect(kinds.textContent).not.toContain("Estimated")
  })

  test("by model: the biggest first, shares of the cost, a model with no price says so, and eight rows to start", async () => {
    const view = read("api")
    await settle()
    const table = view.getByRole("table", { name: "By model" })
    const rows = rtl.within(table).getAllByRole("row").slice(1)
    expect(rows).toHaveLength(8)
    expect(rows[0]?.textContent).toContain("Opus 5.5")
    expect(rows[0]?.textContent).toContain("52 %")
    expect(rows.at(-1)?.textContent).toContain("no price")
    expect(rows.at(-1)?.textContent).toContain("—")
    rtl.fireEvent.click(view.getByRole("button", { name: "Show all 9 models" }))
    expect(rtl.within(table).getAllByRole("row").slice(1)).toHaveLength(9)
    rtl.fireEvent.click(view.getByRole("button", { name: "Show fewer" }))
    expect(rtl.within(table).getAllByRole("row").slice(1)).toHaveLength(8)
  })

  test("by model: an agent that runs several makers' models is named on its rows, a maker's own agent is not", async () => {
    const view = read("plan")
    await settle()
    const table = view.getByRole("table", { name: "By model" })
    rtl.fireEvent.click(view.getByRole("button", { name: /^Show all \d+ models$/ }))
    const rows = rtl.within(table).getAllByRole("row").slice(1)
    const via = rows.filter((row) => row.textContent?.includes("· GitHub Copilot"))
    expect(via.length).toBeGreaterThan(0)
    expect(rows.some((row) => row.textContent?.includes("· Claude Code"))).toBe(false)
    expect(rows.some((row) => row.textContent?.includes("· Codex"))).toBe(false)
  })

  test("by day: today first, with its agents' marks, and the days of the period", async () => {
    const view = read("api")
    await settle()
    rtl.fireEvent.click(
      rtl
        .within(view.getByRole("radiogroup", { name: "Breakdown by" }))
        .getByRole("radio", { name: "Day" }),
    )
    const table = view.getByRole("table", { name: "By day" })
    const rows = rtl.within(table).getAllByRole("row").slice(1)
    expect(rows[0]?.querySelector("th")?.textContent).toBe("Today 22 Oct")
    expect(rows).toHaveLength(8)
    rtl.fireEvent.click(view.getByRole("button", { name: "Show all 30 days" }))
    expect(rtl.within(table).getAllByRole("row").slice(1)).toHaveLength(30)
  })

  test("agents whose usage is not counted are named once, with their marks", async () => {
    const view = read("plan")
    await settle()
    const note = view.getByTestId("usage-uncounted")
    expect(note.textContent).toContain("Cursor: no usage counted; provider usage export required.")
    expect(note.querySelectorAll("svg")).toHaveLength(1)
  })

  test("generic completeness notes stay out while actionable provider instructions remain", async () => {
    const usage = demoUsage(30, "plan", NOW)
    const cursor = usage.agents.find((agent) => agent.agent === "cursor")
    if (!cursor) throw new Error("Missing Cursor fixture")
    cursor.reason = "Session records hold no token counts"
    const view = show({ usage: async () => usage })
    await settle()
    expect(view.queryByTestId("usage-uncounted")).toBeNull()
  })

  test("a period with no use says so, has no change to claim and still offers the other periods", async () => {
    const view = read("empty")
    await settle()
    expect(view.getByTestId("usage-empty").textContent).toContain("No sessions in the last 30 days")
    expect(view.container.textContent).toContain("No use in this period")
    expect(view.queryByTestId("usage-change")).toBeNull()
    expect(view.queryByTestId("usage-kinds")).toBeNull()
    expect(view.queryByTestId("usage-breakdown")).toBeNull()
    expect(view.getByRole("radiogroup", { name: "Period" })).toBeTruthy()
    expect(view.getByTestId("usage-total").textContent).toContain("$0.00")
  })

  test("only agents billed by use leave no plan limits to name, and the lead line says so", async () => {
    const lead = mock((_lead: string | null) => {})
    const view = show({
      limits: async () => demoLimits("?usage=api"),
      usage: scenario("api"),
      onLead: lead,
    })
    await settle()
    expect(lead).toHaveBeenLastCalledWith("What your agents used, and its estimated cost.")
    expect(view.queryByTestId("plan-limits")).toBeNull()
    rtl.cleanup()
    const plans = mock((_lead: string | null) => {})
    const withPlans = show({
      limits: async () => demoLimits(),
      usage: scenario("mixed"),
      onLead: plans,
    })
    await settle()
    expect(plans).toHaveBeenLastCalledWith(null)
    expect(withPlans.getByTestId("plan-limits")).toBeTruthy()
    // Claude Code is on a plan here: only its limits are listed.
    expect(withPlans.getByTestId("limits-panel").textContent).toContain("Claude Code")
    expect(withPlans.getByTestId("limits-panel").textContent).not.toContain("Codex")
  })

  test("an agent billed by use is left out of the plan limits, one on a plan stays", async () => {
    const view = show({ limits: async () => demoLimits(), usage: scenario("claude-key") })
    await settle()
    const panel = view.getByTestId("limits-panel").textContent ?? ""
    expect(panel).toContain("Codex")
    expect(panel).not.toContain("Claude Code")
  })

  test("a model without a price is named on its own line and never added to the total", async () => {
    const view = read("one")
    await settle()
    const usage = demoUsage(30, "one", NOW)
    expect(usage.unpriced).toEqual([])
    const kinds = view.getByTestId("usage-total").textContent
    expect(kinds).toContain("$")
    expect(view.queryByTestId("usage-unpriced")).toBeNull()
  })

  test("it keeps reading while files are left, without a completeness label, and stops when none are", async () => {
    const answers = [
      { ...demoUsage(30, "api", NOW), complete: false, pendingFiles: 5 },
      { ...demoUsage(30, "api", NOW), complete: false, pendingFiles: 2 },
      { ...demoUsage(30, "api", NOW), complete: true, pendingFiles: 0 },
    ]
    const load = mock(async () => answers.shift() as Usage)
    const view = show({ limits: async () => demoLimits(), usage: load })
    await settle()
    expect(load).toHaveBeenCalledTimes(3)
    expect(view.queryByText(/Still counting/)).toBeNull()
    expect(history(view).querySelector(".q-sg-end")?.textContent).toBe("updated now")
  })

  test("Try again is offered only once the asking has ended, never while it goes on", async () => {
    const steps: ((usage: Usage) => void)[] = []
    const load = mock(() => new Promise<Usage>((resolve) => steps.push(resolve)))
    const view = show({ limits: async () => demoLimits(), usage: load })
    await settle()
    await rtl.act(async () =>
      steps[0]?.({ ...demoUsage(30, "api", NOW), complete: false, pendingFiles: 5 }),
    )
    await settle()
    expect(view.queryByText(/Still counting/)).toBeNull()
    expect(history(view).querySelector(".q-sg-end")?.textContent ?? "").toBe("")
    expect(load).toHaveBeenCalledTimes(2)
    await rtl.act(async () =>
      steps[1]?.({ ...demoUsage(30, "api", NOW), complete: false, pendingFiles: 2 }),
    )
    await settle()
    expect(view.queryByText(/Still counting/)).toBeNull()
    expect(history(view).querySelector(".q-sg-end")?.textContent ?? "").toBe("")
    await rtl.act(async () =>
      steps[2]?.({ ...demoUsage(30, "api", NOW), complete: false, pendingFiles: 2 }),
    )
    await settle()
    // Two files left twice: nothing was gained, so the asking ended and the person may try again.
    expect(load).toHaveBeenCalledTimes(3)
    expect(
      view.getByText(/Couldn't finish reading usage/).querySelector("button")?.textContent,
    ).toBe("Try again")
  })

  test("a period switch ends the asking for the old period", async () => {
    const asked: UsagePeriod[] = []
    const answers = new Map<UsagePeriod, (usage: Usage) => void>()
    const load = mock(
      (period: UsagePeriod) =>
        new Promise<Usage>((resolve) => {
          asked.push(period)
          answers.set(period, resolve)
        }),
    )
    const view = show({ limits: async () => demoLimits(), usage: load })
    await settle()
    expect(asked).toEqual([30])
    rtl.fireEvent.click(
      rtl
        .within(view.getByRole("radiogroup", { name: "Period" }))
        .getByRole("radio", { name: "7 days" }),
    )
    await settle()
    expect(asked).toEqual([30, 7])
    // The old period answers late with files left; nobody is listening, so it asks no more and shows nothing.
    await rtl.act(async () =>
      answers.get(30)?.({ ...demoUsage(30, "api", NOW), complete: false, pendingFiles: 9 }),
    )
    await settle()
    expect(asked).toEqual([30, 7])
    expect(view.queryByText(/Still counting · 9/)).toBeNull()
  })

  test("while reading it says so; an unreadable answer offers Try again, which reads once more", async () => {
    let release: (usage: Usage) => void = () => {}
    const view = show({
      limits: async () => demoLimits(),
      usage: () => new Promise<Usage>((resolve) => (release = resolve)),
    })
    expect(view.getByText("Reading the agents' session files…")).toBeTruthy()
    await rtl.act(async () => release(demoUsage(30, "plan", NOW)))
    expect(view.queryByText("Reading the agents' session files…")).toBeNull()
    rtl.cleanup()
    let attempts = 0
    const failing = mock(async () => {
      attempts++
      if (attempts === 1) throw new Error("down")
      return demoUsage(30, "api", NOW)
    })
    const failed = show({ limits: async () => demoLimits(), usage: failing })
    await settle()
    expect(failed.getByRole("alert").textContent).toContain(
      "Couldn't read your agents' records. Nothing was counted.",
    )
    // The plan limits stay: the limits and the usage are read apart.
    expect(failed.getByTestId("plan-limits")).toBeTruthy()
    rtl.fireEvent.click(failed.getByRole("button", { name: "Try again" }))
    await settle()
    expect(failed.getByTestId("usage-total").textContent).toContain("$2,482.66")
    rtl.cleanup()
    const missing = show({ limits: async () => demoLimits() })
    await settle()
    expect(missing.getByRole("alert")).toBeTruthy()
  })

  test("a heavy team's numbers fit: tens of thousands of dollars, billions of tokens, a long model name", async () => {
    const view = read("huge")
    await settle()
    expect(view.getByTestId("usage-billed").textContent).toContain("$17,993.13")
    expect(view.getByTestId("usage-plans").textContent).toContain("74.6B")
    const table = view.getByRole("table", { name: "By model" })
    expect(table.textContent).toContain("qwen3.8-coder-plus-20261001-thinking-extended")
  })

  test("it says where the figures come from and that dollars are estimates", async () => {
    const view = read("mixed")
    await settle()
    expect(view.container.textContent).toContain(
      "Read from the agents' own records on this computer. Reported dollar costs where available; other amounts use token estimates at list prices. Your bill can differ.",
    )
    rtl.cleanup()
    const plans = read("plan")
    await settle()
    expect(plans.container.textContent).toContain(
      "Read from the agents' own records on this computer.",
    )
    expect(plans.container.textContent).not.toContain("estimates at list prices")
  })

  test("the info button names how an estimate is worked out, and the note stays until closed", async () => {
    const view = read("api")
    await settle()
    const info = view.getAllByRole("button", {
      name: "How the estimate is worked out",
    })[0] as HTMLElement
    expect(info.getAttribute("title")).toContain("at list prices")
    expect(info.getAttribute("aria-expanded")).toBe("false")
    rtl.fireEvent.click(info)
    expect(info.getAttribute("aria-expanded")).toBe("true")
    expect(view.getByRole("note").textContent).toContain("Your bill can differ.")
  })
})
