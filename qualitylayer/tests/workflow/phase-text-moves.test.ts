import { describe, expect, test } from "bun:test"
import { phaseText, skillText } from "../../src/workflow/assets.ts"

const text = (name: string) => phaseText(name) ?? ""
const WAIT_RULE =
  "If the reply names a `wait` command, run it (in the background if your harness wakes on completion) and follow its reply. Without one, end your turn: QualityLayer wakes you."

describe("each phase text names the one move the CLI takes", () => {
  test("the Plan and final gates wait the way the reply says, inside and outside the App", () => {
    for (const name of ["plan", "final"]) expect(text(name), name).toContain(WAIT_RULE)
    for (const name of ["plan", "final", "verify"]) {
      expect(text(name), name).not.toContain("Never spin")
      expect(text(name), name).not.toContain("no polling")
    }
  })

  test("the Plan gate opens while its review reads, and research helpers are a feature's", () => {
    const plan = text("plan")
    expect(plan).toContain("Run `qualitylayer gate open plan --json` at once")
    expect(plan).not.toContain("wait for it to finish")
    expect(plan).toContain("for a feature with research helpers on")
    expect(skillText()).toContain("--gates")
  })

  test("the Plan defers the build route to `next` and draws one page beside the agreement", () => {
    const plan = text("plan")
    expect(plan).not.toContain("If the task is ready for Implement, run")
    // An auto-approval under a fresh handover says to end the turn, not to run build start.
    expect(plan).not.toContain("run `qualitylayer build start` immediately")
    expect(plan).toContain("Draw the page as *Draw the page* below says.")
    // A picture lives on the page, never as a marker in the document.
    expect(plan).not.toContain("ql:artifact")
    expect(plan).not.toContain("folder)")
    expect(plan).not.toContain("lasting model first")
    expect(plan).not.toContain("Mark person-only")
    expect(plan).not.toContain("no native subagents")
    // `next` only reads; the Plan's brief (planPayload's researchStart) starts the research helpers.
    expect(plan).toContain("`qualitylayer brief plan` starts them")
    expect(plan).toContain("Questions for helpers")
    expect(skillText()).not.toMatch(/(?<!01-)plan\.md/)
  })

  test("the adopted Plan and the artifact guide leave the design check to `plan draft`", () => {
    const adopted = text("plan-adopted")
    expect(adopted).not.toContain("qualitylayer validate")
    expect(adopted).not.toContain("artifact review")
    const guide = text("artifact-authoring")
    expect(guide).toContain("`plan draft`")
    expect(guide).not.toContain("Settings › Workflow › Reviews")
  })

  test("Implement and Verify name one entry into Verify, one card run and no extra fix call", () => {
    const implement = text("implement")
    expect(implement).not.toContain("qualitylayer verify --json")
    expect(implement).toContain("follow its `then_do`")
    expect(implement).not.toContain("When a card's `verify:` command passes")
    const verify = text("verify")
    expect(verify).not.toContain("run `qualitylayer verify fix`")
    expect(verify).toContain("a reply carries a `question`")
    const bug = text("verify-bugfix")
    expect(bug).not.toContain("pre-fix baseline")
    expect(bug).not.toContain("fix guidance and exit")
  })
})
