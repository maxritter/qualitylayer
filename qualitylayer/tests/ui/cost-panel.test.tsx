// The Cost panel (Cost and Share 1a): the total, a bar by step, per step time, tokens and cost, each
// step's agents named after their work and model, the project checks at $0, and one "Worth a look"
// line only when something dominates a step.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import type { TaskCost } from "../../src/core/cost/labels.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { CostTable, costHeadline, STEP_COLOUR, tokenWords } = await import(
  "../../src/ui/CostPanel.tsx"
)

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("mixed costs keep only known dollars in the headline and total cost cell", () => {
  const data = cost({
    total: {
      ms: 0,
      ...line(260_000_000, 4),
      unpriced: [{ model: "gpt-6.1-sol", tokens: 260_000_000 }],
    },
  })
  const view = rtl.render(<CostTable cost={data} />)
  expect(view.getByTestId("cost-headline").textContent).toContain("$4.00")
  expect(view.getByTestId("cost-headline").textContent).not.toMatch(/tokens|\+/)
  const cells = view.getByTestId("cost-total").querySelectorAll("td")
  expect(cells[2]?.textContent).toBe("260M")
  expect(cells[3]?.textContent).toBe("$4.00")
  expect(view.getByTestId("cost-panel").textContent).not.toContain("tokens not priced")
})

test("cost summaries show only known dollars or a dash", () => {
  const priced = cost()
  expect(costHeadline(priced)).toBe(`$${(priced.total.usd ?? 0).toFixed(2)}`)
  const mixed = cost({
    total: { ms: 0, ...line(260_000_000, 4), unpriced: [{ model: "x", tokens: 260_000_000 }] },
  })
  expect(costHeadline(mixed)).toBe("$4.00")
  const none = cost({
    steps: [],
    total: { ms: 0, ...line(4_200_000, 0), unpriced: [{ model: "x", tokens: 4_200_000 }] },
  })
  expect(costHeadline(none)).toBe("—")
  // A Codex run whose own session was not read: the review's $0.04 is known, the rest is not.
  const codex = cost({
    steps: [{ step: "plan", ms: MIN, session: null, ...line(57_451, 0.0357) }],
    helpers: [],
    checks: null,
    total: { ms: MIN, ...line(57_451, null) },
    missing: 1,
  })
  expect(costHeadline(codex)).toBe("$0.04")
  const view = rtl.render(<CostTable cost={codex} />)
  expect(view.getByTestId("cost-headline").textContent).toContain("$0.04")
  expect(view.getByTestId("cost-headline").textContent).not.toContain("not priced")
  expect(view.getByTestId("cost-total").lastElementChild?.textContent).toBe("$0.04")
})

test("usage with no verified price never looks free in the headline", () => {
  const data = cost({
    total: {
      ms: 0,
      ...line(4_200_000, 0),
      unpriced: [{ model: "unverified-model", tokens: 4_200_000 }],
    },
  })
  const view = rtl.render(<CostTable cost={data} />)
  expect(view.getByTestId("cost-headline").querySelector("b")?.textContent).toBe("—")
  expect(view.getByTestId("cost-headline").textContent).not.toContain("$0.00")
  expect(view.getByTestId("cost-headline").textContent).not.toContain("4.2M")
  expect(view.getByTestId("cost-total").lastElementChild?.textContent).toBe("—")
})

test("an unread session plus empty steps cannot manufacture a zero-dollar estimate", () => {
  const data = cost({
    steps: [{ step: "plan", ms: 0, session: null, ...line(0, 0) }],
    helpers: [],
    checks: null,
    missing: 1,
    total: { ms: 0, ...line(0, null) },
  })
  const view = rtl.render(<CostTable cost={data} />)
  expect(view.getByTestId("cost-headline").querySelector("b")?.textContent).toBe("—")
  expect(view.getByTestId("cost-total").lastElementChild?.textContent).toBe("—")
})

test("known zero prices stay zero while unpriced rows use a dash and keep tokens", () => {
  const unknown = { ...line(2_000_000, 0), unpriced: [{ model: "unpriced", tokens: 2_000_000 }] }
  const data = cost({
    steps: [
      {
        step: "plan",
        ms: MIN,
        session: { model: "free", modelLabel: "Free", ...line(1_000_000, 0) },
        ...line(1_000_000, 0),
      },
      {
        step: "implement",
        ms: MIN,
        session: { model: "unpriced", modelLabel: "Unpriced", ...unknown },
        ...unknown,
      },
    ],
    helpers: [],
    checks: null,
    total: { ms: 2 * MIN, ...line(3_000_000, 0), unpriced: unknown.unpriced },
  })
  const original = JSON.stringify(data)
  const view = rtl.render(<CostTable cost={data} />)
  expect(view.getByTestId("cost-headline").querySelector("b")?.textContent).toBe("$0.00")
  expect(view.getByTestId("cost-total").lastElementChild?.textContent).toBe("$0.00")
  rtl.fireEvent.click(stepRow(view, "Plan"))
  rtl.fireEvent.click(stepRow(view, "Implement"))
  const zero = view.getByTestId("cost-rows-plan").querySelectorAll("td")
  expect(zero[2]?.textContent).toBe("1M")
  expect(zero[3]?.textContent).toBe("$0.00")
  const unpriced = view.getByTestId("cost-rows-implement").querySelectorAll("td")
  expect(unpriced[2]?.textContent).toBe("2M")
  expect(unpriced[3]?.textContent).toBe("—")
  expect(JSON.stringify(data)).toBe(original)
})

const MIN = 60_000
const line = (all: number, usd: number | null) => ({
  tokens: { input: all, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
  all,
  usd,
})
const helper = (
  id: string,
  label: string,
  model: string,
  modelLabel: string,
  step: "implement" | "verify",
  all: number,
  usd: number,
  ms: number,
) => ({
  id,
  kind: "own-helper" as const,
  label,
  model,
  modelLabel,
  step,
  ms,
  calls: 40,
  ...line(all, usd),
})

const cost = (extra: Partial<TaskCost> = {}): TaskCost => ({
  steps: [
    { step: "plan", ms: 62 * MIN, session: null, ...line(37_000_000, 14.22) },
    { step: "implement", ms: 44 * MIN, session: null, ...line(60_000_000, 18.22) },
    {
      step: "verify",
      ms: 40 * MIN,
      session: { model: "claude-opus-5-5", modelLabel: "Opus 5.5", ...line(11_000_000, 4.14) },
      ...line(39_000_000, 14.81),
    },
  ],
  helpers: [
    helper(
      "q-polish-a",
      "Polish",
      "claude-sonnet-5-5",
      "Sonnet 5.5",
      "verify",
      9_000_000,
      2.75,
      13 * MIN,
    ),
    helper(
      "j1-s1-a",
      "Checking · part 1 of 3",
      "claude-opus-5-5",
      "Opus 5.5",
      "verify",
      8_000_000,
      3.19,
      9 * MIN,
    ),
    helper(
      "j1-s2-a",
      "Checking · part 2 of 3",
      "claude-opus-5-5",
      "Opus 5.5",
      "verify",
      5_000_000,
      2.13,
      5 * MIN,
    ),
    helper(
      "s1-a",
      "Slice 1 · Fewer settings",
      "claude-sonnet-5-5",
      "Sonnet 5.5",
      "implement",
      24_000_000,
      6.3,
      20 * MIN,
    ),
    helper(
      "s2-a",
      "Slice 2 · Select all fills a group",
      "claude-sonnet-5-5",
      "Sonnet 5.5",
      "implement",
      20_000_000,
      5.9,
      14 * MIN,
    ),
  ],
  checks: { step: "verify", runs: 4, ms: 12 * MIN },
  total: { ms: 146 * MIN, ...line(136_000_000, 47.25) },
  note: "estimated, list price",
  missing: 0,
  ...extra,
})

const stepRow = (view: ReturnType<typeof rtl.render>, name: string) =>
  view.getByRole("button", { name: new RegExp(`^${name}`) })

describe("the Cost panel", () => {
  test("steps wear one neutral ramp, and only the step running now is blue", () => {
    const view = rtl.render(<CostTable cost={cost()} live="implement" />)
    const colours = [...view.getByTestId("cost-bar").children].map(
      (el) => el.getAttribute("style") ?? "",
    )
    expect(colours).toHaveLength(3)
    expect(colours.filter((c) => c.includes("--ql-accent"))).toHaveLength(1)
    for (const c of colours) expect(c).not.toMatch(/amber|check|accent-line/)
    // The ramp itself: three distinct tints of the text colour, none of the App's meaning colours.
    expect(new Set(Object.values(STEP_COLOUR)).size).toBe(3)
    for (const c of Object.values(STEP_COLOUR)) expect(c).toContain("--ql-text")
    view.unmount()
    const still = rtl.render(<CostTable cost={cost()} />)
    expect(
      [...still.getByTestId("cost-bar").children].every(
        (el) => !(el.getAttribute("style") ?? "").includes("--ql-accent"),
      ),
    ).toBe(true)
  })

  test("the total with its time, a bar by step and a row per step with time, tokens and cost", () => {
    const view = rtl.render(<CostTable cost={cost()} />)
    const panel = view.getByTestId("cost-panel")
    expect(view.getByTestId("cost-headline").textContent).toContain("$47.25")
    expect(view.getByTestId("cost-headline").textContent).toContain("2 h 26 min")
    // The estimate is said once, behind the info mark; the footnote and the Home link are gone.
    expect(view.getByTestId("cost-headline").textContent).not.toContain("list price")
    expect(view.getByRole("button", { name: /Estimated at list price/ })).toBeTruthy()
    expect(panel.textContent).not.toContain("Estimate covers known list prices")
    expect(view.getByRole("link", { name: "Usage history" }).getAttribute("href")).toBe(
      "#/settings/usage",
    )
    expect(panel.textContent).not.toContain("on Home")
    expect(view.getByTestId("cost-bar").children).toHaveLength(3)
    const steps = view.getByTestId("cost-steps").textContent ?? ""
    for (const name of ["Plan", "Implement", "Verify"]) expect(steps).toContain(name)
    expect(steps).toContain("1 h 2 min")
    expect(steps).toContain("37M")
    expect(steps).toContain("$14.22")
    expect(view.getByTestId("cost-total").textContent).toContain("$47.25")
    expect(view.queryByRole("button", { name: /nothing is sent anywhere/i })).toBeNull()
  })

  test("all steps start collapsed and an opened step lists its agents and project checks", () => {
    const view = rtl.render(<CostTable cost={cost()} />)
    for (const name of ["Implement", "Verify"])
      expect(stepRow(view, name).getAttribute("aria-expanded")).toBe("false")
    expect(view.queryByTestId("cost-rows-verify")).toBeNull()
    rtl.fireEvent.click(stepRow(view, "Verify"))
    const opened = view.getByTestId("cost-rows-verify")
    expect(opened.textContent).toContain("Your session · Opus 5.5")
    expect(opened.textContent).toContain("Polish · Sonnet 5.5")
    expect(opened.textContent).toContain("Checking · part 1 of 3 · Opus 5.5")
    expect(opened.textContent).toContain("Checking · part 2 of 3 · Opus 5.5")
    const checks = view.getByTestId("cost-checks")
    expect(checks.textContent).toContain("Project checks · 4 full runs")
    expect(checks.textContent).toContain("12 min")
    expect(checks.textContent).toContain("$0")
    expect(view.queryByTestId("cost-rows-implement")).toBeNull()
  })

  test("another step opens on a click and lists every agent it ran, each named by its work", () => {
    const view = rtl.render(<CostTable cost={cost()} />)
    rtl.fireEvent.click(stepRow(view, "Implement"))
    const rows = view.getByTestId("cost-rows-implement")
    expect(rows.textContent).toContain("Slice 1 · Fewer settings · Sonnet 5.5")
    expect(rows.textContent).toContain("Slice 2 · Select all fills a group · Sonnet 5.5")
    expect(rows.textContent).not.toMatch(/slice build/i)
    expect(stepRow(view, "Implement").getAttribute("aria-expanded")).toBe("true")
    rtl.fireEvent.click(stepRow(view, "Implement"))
    expect(view.queryByTestId("cost-rows-implement")).toBeNull()
  })

  test("a task with 18 agents lists all 18 across its steps", () => {
    const many = Array.from({ length: 18 }, (_, i) =>
      helper(
        `h${i}`,
        `Work ${i + 1}`,
        "claude-sonnet-5-5",
        "Sonnet 5.5",
        i < 9 ? "implement" : "verify",
        1000,
        0.1,
        MIN,
      ),
    )
    const view = rtl.render(<CostTable cost={cost({ helpers: many, checks: null })} />)
    rtl.fireEvent.click(stepRow(view, "Implement"))
    rtl.fireEvent.click(stepRow(view, "Verify"))
    for (let i = 1; i <= 18; i++) expect(view.getByText(new RegExp(`^Work ${i} · `))).toBeTruthy()
    expect(view.queryByTestId("cost-checks")).toBeNull()
  })

  describe("a step that ran many agents", () => {
    const of = (kind: "judge" | "fix", id: string, label: string, usd: number, ms = MIN) => ({
      ...helper(
        id,
        label,
        "claude-sonnet-5-5",
        "Sonnet 5.5",
        "implement",
        usd * 1_000_000,
        usd,
        ms,
      ),
      kind,
    })
    // Check n costs $n, so the costliest are 12, 11, 10, 9 and 8.
    const busy = () =>
      cost({
        steps: [
          {
            step: "implement",
            ms: 139 * MIN,
            session: { model: "claude-opus-5-5", modelLabel: "Opus 5.5", ...line(2_000_000, 1.5) },
            ...line(100_000_000, 90),
          },
        ],
        helpers: [
          ...Array.from({ length: 12 }, (_, i) =>
            of(
              "judge",
              `j${i + 1}-a`,
              `Check ${i + 1} · A long title that would wrap onto a second line in a narrow window ${i + 1}`,
              i + 1,
              (i + 1) * MIN,
            ),
          ),
          of("fix", "fx1-a", "Fix after check 1", 0.4),
          of("fix", "fx2-a", "Fix after check 2", 0.3),
        ],
        checks: null,
      })
    const names = (rows: HTMLElement) =>
      [...rows.querySelectorAll("tr")].map((row) => row.firstElementChild?.textContent ?? "")

    test("Chat slice helpers keep bounded grouping and Show all", () => {
      const chat = busy()
      chat.helpers = chat.helpers
        .filter((item) => item.kind === "judge")
        .map((item, index) => ({
          ...item,
          id: `cs${index + 1}-chat`,
          kind: "slice",
          label: `Slice ${index + 1}`,
        }))
      const view = rtl.render(<CostTable cost={chat} />)
      rtl.fireEvent.click(stepRow(view, "Implement"))
      expect(view.getByRole("button", { name: /^Slices · 12/ })).toBeDefined()
      const rows = () => names(view.getByTestId("cost-rows-implement"))
      expect(rows().filter((row) => /^Slice \d/.test(row))).toHaveLength(5)
      expect(rows().join("\n")).not.toContain("Slice 7 ·")
      rtl.fireEvent.click(view.getByRole("button", { name: /^Show all/ }))
      expect(rows().filter((row) => /^Slice \d/.test(row))).toHaveLength(12)
    })

    test("the session's row comes first, then folded groups with the five costliest each", () => {
      const view = rtl.render(<CostTable cost={busy()} />)
      rtl.fireEvent.click(stepRow(view, "Implement"))
      const rows = names(view.getByTestId("cost-rows-implement"))
      expect(rows[0]).toContain("Your session · Opus 5.5")
      expect(rows[1]).toBe("Checks · 12")
      expect(rows.slice(2, 7).map((r) => r.match(/^Check (\d+)/)?.[1])).toEqual([
        "12",
        "11",
        "10",
        "9",
        "8",
      ])
      expect(rows.join("\n")).not.toContain("Check 7 ·")
      expect(rows).toContain("Fixes · 2")
      expect(view.getByRole("button", { name: /^Checks · 12/ }).getAttribute("aria-expanded")).toBe(
        "true",
      )
      rtl.fireEvent.click(view.getByRole("button", { name: /^Checks · 12/ }))
      expect(names(view.getByTestId("cost-rows-implement")).join("\n")).not.toContain("Check 12 ·")
    })

    test("Show all lists every agent, still sorted by cost", () => {
      const view = rtl.render(<CostTable cost={busy()} />)
      rtl.fireEvent.click(stepRow(view, "Implement"))
      rtl.fireEvent.click(view.getByRole("button", { name: /^Show all/ }))
      const checks = names(view.getByTestId("cost-rows-implement")).filter((r) =>
        /^Check \d/.test(r),
      )
      expect(checks.map((r) => Number(r.match(/^Check (\d+)/)?.[1]))).toEqual([
        12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
      ])
    })

    test("time, tokens and cost never wrap, and a long title is cut with its full text on hover", () => {
      const view = rtl.render(<CostTable cost={busy()} />)
      rtl.fireEvent.click(stepRow(view, "Implement"))
      const first = view.getByTestId("cost-rows-implement").querySelectorAll("tr")[2] as HTMLElement
      for (const cell of [...first.children].slice(1))
        expect(cell.className).toContain("whitespace-nowrap")
      const title = first.firstElementChild as HTMLElement
      expect(title.className).toContain("truncate")
      expect(title.getAttribute("title")).toContain("A long title that would wrap")
      const total = view.getByTestId("cost-total")
      for (const cell of [...total.children].slice(1))
        expect(cell.className).toContain("whitespace-nowrap")
    })
  })

  test("Worth a look shows only when one agent is over half of its step, and says why", () => {
    const quiet = rtl.render(<CostTable cost={cost()} />)
    expect(quiet.queryByTestId("cost-worth")).toBeNull()
    quiet.unmount()
    const big = cost().helpers.map((h) =>
      h.id === "s1-a"
        ? { ...h, usd: 11, calls: 124, tokens: { ...h.tokens, cacheRead: 24_000_000 } }
        : h,
    )
    const view = rtl.render(<CostTable cost={cost({ helpers: big })} />)
    const worth = view.getByTestId("cost-worth")
    expect(worth.textContent).toContain("Worth a look")
    expect(worth.textContent).toContain(
      "Slice 1 · Fewer settings cost $11.00 of Implement's $18.22, over half of that step (124 calls, 24M tokens re-read).",
    )
  })

  test("the Worth a look box stays on the neutral surface; only its ring is amber", () => {
    const big = cost().helpers.map((h) => (h.id === "s1-a" ? { ...h, usd: 11 } : h))
    const view = rtl.render(<CostTable cost={cost({ helpers: big })} />)
    const box = view.getByTestId("cost-worth")
    expect(box.className).toContain("border-dashed")
    expect(box.className).toContain("border-line")
    expect(box.className).not.toContain("review-soft")
    expect(box.querySelector(".border-review")).not.toBeNull()
  })

  test("tokens read 9M and 1M, never 9.0M; a fraction keeps its digit", () => {
    expect(tokenWords(9_000_000)).toBe("9M")
    expect(tokenWords(1_000_000)).toBe("1M")
    expect(tokenWords(2_400_000)).toBe("2.4M")
    expect(tokenWords(24_000_000)).toBe("24M")
    expect(tokenWords(340_000)).toBe("340K")
    expect(tokenWords(812)).toBe("812")
    const view = rtl.render(<CostTable cost={cost()} />)
    rtl.fireEvent.click(stepRow(view, "Verify"))
    expect(view.getByTestId("cost-rows-verify").textContent).toContain("9M")
    expect(view.getByTestId("cost-panel").textContent).not.toMatch(/\d\.0M/)
  })

  test("an unread total uses a dash, and a task with nothing recorded yet says that", () => {
    const unpriced = cost({
      steps: [],
      helpers: [],
      checks: null,
      total: { ms: 0, ...line(2_400_000, null) },
    })
    expect(
      rtl.render(<CostTable cost={unpriced} />).getByTestId("cost-headline").textContent,
    ).toContain("—")
    rtl.cleanup()
    const none = cost({ steps: [], helpers: [], checks: null, total: { ms: 0, ...line(0, 0) } })
    expect(rtl.render(<CostTable cost={none} />).getByTestId("cost-panel").textContent).toContain(
      "No transcript of this task's sessions is on this machine yet.",
    )
  })
})

test("native credit value is labelled separately from list estimates and billed spend", () => {
  const native = cost({
    total: {
      ms: 0,
      ...line(120, 0.12),
      reportedCreditValueUsd: 0.12,
      nativeCredits: { amount: 12, status: "complete" },
    },
    note: "Copilot AI-credit usage value at $0.01 per credit; not additional money billed.",
  })
  const view = rtl.render(<CostTable cost={native} />)
  expect(view.getByTestId("cost-headline").textContent).toContain("AI-credit usage value")
  expect(view.getByTestId("cost-headline").textContent).toContain("$0.12")
  view.unmount()
  const mixed = rtl.render(
    <CostTable
      cost={{
        ...native,
        total: {
          ...native.total,
          estimateUsd: 0.03,
          nativeCredits: { amount: 12, status: "partial" },
        },
      }}
    />,
  )
  expect(mixed.getByTestId("cost-headline").textContent).toContain("Usage value + list estimate")
  expect(mixed.getByTestId("cost-headline").textContent).not.toContain("partial")
})
