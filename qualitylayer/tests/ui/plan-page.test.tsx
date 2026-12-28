// The Plan's second opinion: the text QualityLayer wrote, read back, and the line and panel that show it.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { verdictWords } from "../../src/core/pages/sections/plan.ts"
import { backingOf, reviewOf } from "../../src/ui/steps/plan/plan-reviews.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { SecondOpinionLine } = await import("../../src/ui/steps/stop/StopLines.tsx")
const { factButton, loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

/** The fact in the task's first row, opened where a review stands. */
const draw = (written: string) => {
  const view = rtl.render(
    <TaskBars>
      <SecondOpinionLine
        review={reviewOf(written)}
        before={false}
        working={false}
        running={undefined}
      />
    </TaskBars>,
  )
  const fact = factButton("second-opinion")
  if (fact !== null) rtl.fireEvent.click(fact)
  return view
}

describe("the review line", () => {
  const TEXT = `**Second opinion · Codex, GPT-6.1 Sol** · REVISE: 2 items · 1 taken, 1 kept.
- The cursor is lost between polls · Taken: kept per session.
- Stopped can hide a live waiter · Kept: the process check wins.`

  test("names the reviewer, its verdict and each finding with the planner's answer", () => {
    expect(reviewOf(TEXT)).toEqual({
      label: "Second opinion · Codex, GPT-6.1 Sol",
      summary: "asked for 2 changes · 1 taken, 1 kept.",
      findings: [
        { what: "The cursor is lost between polls", answer: "Taken: kept per session." },
        { what: "Stopped can hide a live waiter", answer: "Kept: the process check wins." },
      ],
    })
    expect(reviewOf("")).toBeNull()
  })

  test("the reviewer's protocol word reads as words: approved, asked for changes, blocked", () => {
    expect(verdictWords("APPROVE")).toBe("approved")
    expect(verdictWords("REVISE: 1 items")).toBe("asked for 1 change")
    expect(verdictWords("REVISE")).toBe("asked for changes")
    expect(verdictWords("BLOCK: the schema is missing")).toBe("blocked: the schema is missing")
    expect(verdictWords(null)).toBeNull()
    expect(reviewOf("**Plan review · Sonnet** · APPROVE · nothing to change.")?.summary).toBe(
      "approved · nothing to change.",
    )
  })

  test("a review that could not run is said on the line, with its reason (D19)", () => {
    expect(
      reviewOf("**The Plan review could not run:** Codex could not be started (tried twice)."),
    ).toEqual({
      label: "The Plan review could not run",
      summary: "Codex could not be started (tried twice).",
      findings: [],
    })
  })

  test("says when no second vendor was installed, and draws nothing while no review stands", () => {
    const sonnet = "**Plan review · Sonnet 5.5 (no second vendor installed)** · nothing to change."
    expect(reviewOf(sonnet)?.label).toBe("Plan review · Sonnet 5.5 (no second vendor installed)")
    const view = draw(sonnet)
    expect(view.getByTestId("reviewed-by").textContent).toContain("no second vendor installed")
    rtl.cleanup()
    expect(draw("").queryByTestId("second-opinion")).toBeNull()
  })
})

describe("a review panel's line", () => {
  const PANEL = [
    "**Review panel · Codex, Grok, Pi** · asked for 4 changes · 4 findings: 2 taken, 1 kept, 1 asked of you.",
    "- The acceptance test cannot fail. · Panel: all · Codex, Grok, Pi · Taken: step 2 asserts",
    "- One limit for both rounds is too long. · Panel: split · Grok · Codex disagrees: a large Plan needs the time; Pi gave no readable answer · Kept: one limit is simpler",
    "- The cost row can be lost. · Panel: all · Codex, Grok, Pi · Asked of you: one row per reviewer?",
    "- Settings never says what a panel costs. · Panel: one · Pi, second round · Taken: the hint names it",
  ].join("\n")

  test("reads back the reviewers and, per finding, who backs it, who objects and whose answer is missing", () => {
    const review = reviewOf(PANEL)
    expect(review?.panel).toEqual(["Codex", "Grok", "Pi"])
    expect(review?.findings.map((f) => f.backing)).toEqual([
      { kind: "all", backers: ["Codex", "Grok", "Pi"], objections: [], silent: [] },
      {
        kind: "split",
        backers: ["Grok"],
        objections: [{ name: "Codex", reason: "a large Plan needs the time" }],
        silent: ["Pi"],
      },
      { kind: "all", backers: ["Codex", "Grok", "Pi"], objections: [], silent: [] },
      { kind: "one", backers: ["Pi"], objections: [], secondRound: true, silent: [] },
    ])
    expect(review?.findings[1]?.answer).toBe("Kept: one limit is simpler")
    expect(backingOf("split", "Grok, Pi · Codex disagrees")).toMatchObject({
      backers: ["Grok", "Pi"],
      objections: [{ name: "Codex", reason: "" }],
    })
    // A reason may hold a semicolon; only a closing "gave no readable answer" part is a gap.
    expect(
      backingOf(
        "split",
        "Grok · Codex disagrees: a large Plan needs the time; the brief is long; Pi gave no readable answer",
      ),
    ).toMatchObject({
      backers: ["Grok"],
      objections: [{ name: "Codex", reason: "a large Plan needs the time; the brief is long" }],
      silent: ["Pi"],
    })
  })

  test("draws the reviewers as agent marks, the tally, and the backing under each finding", () => {
    const view = draw(PANEL)
    const block = view.getByTestId("reviewed-by")
    const marks = [...view.getByTestId("review-panel").querySelectorAll("[data-agent-mark]")]
    expect(marks.map((m) => m.getAttribute("data-agent-mark"))).toEqual(["codex", "grok", "pi"])
    expect(block.querySelector(".pl-review-h")?.textContent).toContain("Review panel")
    expect(block.querySelector('[data-testid="review-status-pill"]')?.textContent).toBe(
      "4 resolved (2 taken, 1 kept, 1 asked)",
    )
    const backing = view.getAllByTestId("finding-backing")
    expect(backing.map((b) => b.getAttribute("data-backing"))).toEqual([
      "all",
      "split",
      "all",
      "one",
    ])
    expect(backing[0]?.textContent).toBe("All three ·Taken: step 2 asserts")
    expect(backing[0]?.querySelector(".who")?.getAttribute("title")).toBe(
      "Codex, Grok and Pi back it",
    )
    expect(backing[1]?.textContent).toBe(
      "Grok ·Codex disagrees: a large Plan needs the time ·Pi gave no readable answer ·Kept: one limit is simpler",
    )
    expect(backing[3]?.textContent).toBe("Pi, second round ·Taken: the hint names it")
    // Nothing about a missing answer is a warning: no alert role, no danger or warning class.
    expect(block.querySelector('[role="alert"], .danger, .warn, .warning')).toBeNull()
  })

  test("shows Reviewing pill while panel runs, and single reviewer leads with AgentMark and status pill", () => {
    const running = draw(
      "**Review panel · Codex, Grok, Pi** · round 2 of 2, answering each other's findings.",
    )
    expect(running.getByTestId("review-status-pill").textContent).toBe("Reviewing…")
    expect(running.queryAllByTestId("finding-backing")).toEqual([])
    rtl.cleanup()
    const single = draw(
      "**Second opinion · Codex, GPT-6.1 Sol** · asked for 1 change · 1 finding: 1 taken, 0 kept.\n- The cursor is lost between polls · Taken: kept per session.",
    )
    expect(single.queryByTestId("review-panel")).toBeNull()
    expect(
      single
        .getByTestId("reviewed-by")
        .querySelector("[data-agent-mark]")
        ?.getAttribute("data-agent-mark"),
    ).toBe("codex")
    expect(single.getByTestId("reviewed-by").querySelector(".pl-review-h")?.textContent).toContain(
      "Codex · GPT-6.1 Sol",
    )
    expect(single.getByTestId("review-status-pill").textContent).toBe("1 resolved (1 taken)")
    expect(single.getByTestId("finding").textContent).toContain("The cursor is lost between polls")
    expect(single.getByTestId("finding").textContent).toContain("Taken")
    expect(single.getByTestId("finding").textContent).toContain("kept per session.")
  })
})
