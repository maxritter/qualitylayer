// The schemas of a task's three steps: one per step, each section with who writes it, where the App
// shows it and which of the step's two files holds it, and the templates generated from them as for
// every document.

import { describe, expect, test } from "bun:test"
import {
  agentsTemplateFor,
  PLAN_GATE_DOCS,
  type SectionSpec,
  schemaForDoc,
  schemas,
  sectionShow,
  sectionWriter,
  templateFrom,
  verifyTemplate,
} from "../../src/core/docs/schema.ts"
import { leftoverSlots, removeLeftoverSlots } from "../../src/core/docs/slots.ts"

const STEPS = ["plan", "plan-bugfix", "plan-adopted", "implement", "verify"]

const feature = { type: "feature" as const }
const bug = { type: "bugfix" as const }

const schemaOf = (name: string) => schemas[name] as NonNullable<(typeof schemas)[string]>
const headingsOf = (name: string, file: "people" | "agents") =>
  (schemas[name]?.sections ?? []).filter((s) => s.file === file).map((s) => s.heading)

describe("the three steps' schemas", () => {
  test("Verify's Code is QualityLayer's counts alone: the agent is asked for no line of its own", () => {
    const verify = templateFrom(schemaOf("verify"), "T")
    const code = verify.split("## Code\n")[1]?.split("\n## ")[0] ?? ""
    expect(code).toContain("<!-- ql:code -->\n<!-- /ql:code -->")
    const authored = code.replace(/<!-- ql:code -->[\s\S]*?<!-- \/ql:code -->/, "")
    expect(authored).not.toContain("<!-- fill:")
  })

  test("each exists, and every section names who writes it, where the App shows it and its file", () => {
    for (const name of STEPS) {
      const schema = schemas[name]
      expect(schema, name).toBeDefined()
      for (const section of schema?.sections ?? []) {
        expect(["agent", "ql", "helpers"]).toContain(String(section.writer))
        expect(["lead", "detail", "lead-folded"]).toContain(String(section.show))
        expect(["people", "agents"]).toContain(String(section.file))
      }
    }
  })

  test("a section QualityLayer writes carries its marker in the template", () => {
    const markers = (name: string) => schemas[name]?.markers ?? []
    expect(markers("plan")).toEqual(["decided-by-you", "reviews"])
    expect(markers("plan-bugfix")).toEqual(["decided-by-you", "reviews"])
    expect(markers("implement")).toEqual(["summary", "slices", "decisions", "limits"])
    expect(markers("verify")).toEqual(["code", "acceptance", "stages", "ship"])
    for (const name of STEPS) {
      const template = templateFrom(schemaOf(name), "T")
      for (const marker of markers(name)) expect(template).toContain(`<!-- ql:${marker}`)
    }
  })

  test("the slices and cards are Implement's: the Plan has no slice section and no slices marker", () => {
    const plan = schemas.plan
    expect(plan?.sections.some((s) => s.pattern !== undefined)).toBe(false)
    expect(plan?.markers).not.toContain("slices")
    const cards = schemas.implement?.sections.find((s) => s.heading === "Task cards")
    expect(cards).toMatchObject({ file: "agents", required: true })
    expect(cards?.skeleton?.[0]).toStartWith("### Slice 1:")
  })

  test("each step's two files hold the sections of the contract, in its order", () => {
    expect(headingsOf("plan", "people")).toEqual([
      "Summary",
      "Done means",
      "Scope",
      "Approach",
      "Decided with you",
      "Prerequisites",
      "Reviews",
      "Added while building",
    ])
    expect(headingsOf("plan", "agents")).toEqual([
      "Your request",
      "Read first",
      "Constraints",
      "Questions for helpers",
      "Findings",
      "Evidence behind the choices",
      "Contracts",
      "Decisions",
      "Code to imitate",
      "Start and test",
      "Checks",
      "Rejected approaches",
      "Risks",
      "Pitfalls",
      "Proven before the gate",
    ])
    // In every Plan: Summary, Done means and Scope; QualityLayer writes its own two.
    const required = (schemas.plan?.sections ?? [])
      .filter((s) => s.file === "people" && s.required === true)
      .map((s) => `${s.heading}:${s.writer}`)
    expect(required).toEqual([
      "Summary:agent",
      "Done means:agent",
      "Scope:agent",
      "Decided with you:ql",
      "Reviews:ql",
    ])
    expect(headingsOf("implement", "people")).toEqual([
      "Summary",
      "Slices",
      "Decided while building",
      "Known limits",
      "Program design",
    ])
    expect(headingsOf("implement", "agents")).toEqual([
      "Task cards",
      "Proof order",
      "Modules",
      "Resume",
      "Environment",
      "Tried and dropped",
      "Notes",
      "For Verify",
      "Checks",
    ])
  })

  test("the Plan names its deciding test Done means, a bug's too; Acceptance test, Oracle and Risky are gone", () => {
    for (const name of ["plan", "plan-bugfix", "plan-adopted"]) {
      const headings = (schemas[name]?.sections ?? []).map((s) => s.heading)
      expect(headings).toContain("Done means")
      expect(headings).not.toContain("Acceptance test")
      expect(headings).not.toContain("How we will know it works")
      expect(headings).not.toContain("How each point is proved")
      expect(JSON.stringify(schemas[name])).not.toMatch(/Oracle|\*\*Risky:\*\*/)
    }
  })

  test("the lead and detail split follows the Workflow model: the detail is in the agents' file", () => {
    const find = (name: string, heading: string) =>
      schemas[name]?.sections.find((s) => s.heading === heading) as SectionSpec
    const show = (name: string, heading: string) => sectionShow(find(name, heading))
    expect(show("plan", "Summary")).toBe("lead")
    expect(show("plan", "Approach")).toBe("lead")
    expect(show("plan", "Prerequisites")).toBe("lead-folded")
    expect(show("plan", "Contracts")).toBe("detail")
    expect(show("plan", "Decisions")).toBe("detail")
    expect(show("plan", "Findings")).toBe("detail")
    expect(show("plan", "Code to imitate")).toBe("detail")
    expect(show("plan", "Risks")).toBe("detail")
    expect(show("plan-bugfix", "Investigation")).toBe("detail")
    expect(show("verify", "Verification")).toBe("detail")
    expect(headingsOf("plan-bugfix", "agents")).toEqual([
      "Your request",
      "Read first",
      "Constraints",
      "Questions for helpers",
      "Findings",
      "Root cause in code",
      "Investigation",
      "Full reproduction output",
      "Evidence behind the choices",
      "Contracts",
      "Decisions",
      "Code to imitate",
      "Start and test",
      "Checks",
      "Rejected approaches",
      "Risks",
      "Pitfalls",
      "Proven before the gate",
    ])
    // QualityLayer records the checks; the build writes its own notes. Delivered is gone.
    expect(sectionWriter(find("implement", "Checks"))).toBe("ql")
    expect(sectionWriter(find("implement", "Notes"))).toBe("agent")
    expect(JSON.stringify(schemas.implement)).not.toContain("Delivered")
  })

  test("a section the layout dropped or renamed is in no Plan schema under its old name", () => {
    const old = [
      "How it works today",
      "What it means for your request",
      "What the goal puts at risk",
      "Today and after the change",
      "What we agreed",
      "Before the build",
      "Oracle",
      "How we will know it works",
      "How each point is proved",
      "Decided by you",
      "Reviewed by",
      "What the Plan rests on",
      "System design contracts",
      "Behaviour contract",
      "Fix approach",
      "Symptom and root cause",
      "The bug",
      "Acceptance test",
      "Before and after",
      "The fix",
      "What changes",
    ]
    for (const name of ["plan", "plan-bugfix", "plan-adopted"]) {
      const headings = (schemas[name]?.sections ?? []).map((s) => s.heading)
      for (const heading of old) expect(headings, `${name} ${heading}`).not.toContain(heading)
    }
    const bugPlan = headingsOf("plan-bugfix", "people")
    expect(bugPlan.slice(0, 4)).toEqual(["Summary", "What breaks", "Why", "Done means"])
    expect(bugPlan).not.toContain("Reproduction")
  })

  test("the story, the screens and the drawings are the page's: no Plan or Verify section asks for them", () => {
    const drawn = ["Problem", "Diagrams", "Interface", "Engineering decisions", "Must keep working"]
    for (const name of ["plan", "plan-bugfix", "plan-adopted", "verify"]) {
      const headings = (schemas[name]?.sections ?? []).map((s) => s.heading)
      for (const heading of drawn) expect(headings, `${name} ${heading}`).not.toContain(heading)
    }
  })

  test("the plain text of a stop is asked for only when no page can be drawn", () => {
    for (const [name, heading] of [
      ["plan", "Approach"],
      ["plan-bugfix", "Approach"],
      ["plan-adopted", "Approach"],
      ["verify", "Why"],
    ] as const) {
      const section = schemas[name]?.sections.find((s) => s.heading === heading)
      expect(section, name).toMatchObject({ required: false, writer: "agent" })
      expect(section?.when, name).toContain("only when no page can be drawn")
    }
  })

  test("a section that names neither show nor writer reads as a lead section the agent writes", () => {
    const section: SectionSpec = { heading: "S", required: false }
    expect(sectionShow(section)).toBe("lead")
    expect(sectionWriter(section)).toBe("agent")
  })
})

describe("a task's documents", () => {
  test("resolve to their step's schema, each file with the sections that name it", () => {
    const peopleOf = (name: string) => {
      const schema = schemaOf(name)
      return { ...schema, sections: schema.sections.filter((s) => s.file === "people") }
    }
    expect(schemaForDoc("01-plan.md", feature)).toEqual(peopleOf("plan"))
    expect(schemaForDoc("01-plan.md", bug)).toEqual(peopleOf("plan-bugfix"))
    expect(schemaForDoc("01-plan.md", { ...feature, origin: "existing-plan" })).toEqual(
      peopleOf("plan-adopted"),
    )
    expect(schemaForDoc("02-implement.md", feature)).toEqual(peopleOf("implement"))
    expect(schemaForDoc("03-verify.md", feature)).toEqual(peopleOf("verify"))
    // The same schema serves the agents' file of the step.
    expect(schemaForDoc("agents/01-plan.md", feature)?.sections).toEqual(
      schemas.plan?.sections.filter((s) => s.file === "agents"),
    )
    // No file of an earlier layout resolves.
    for (const old of ["01-discuss.md", "02-research.md", "04-outline.md", "07-review.md"])
      expect(schemaForDoc(old, feature), old).toBeUndefined()
  })

  test("Verify is the model's: the person's review for people, the records for agents, no lanes, open items or settled lists", () => {
    const rows = (name: string, file: string) =>
      (schemas[name]?.sections ?? [])
        .filter((s) => s.file === file)
        .map((s) => `${s.heading}:${s.writer}:${s.show}`)
    expect(rows("verify", "people")).toEqual([
      "Why:agent:lead",
      "What changed:ql:lead",
      "Code:ql:lead",
      "Done means:ql:lead",
      "Checks:ql:lead-folded",
      "Changed from the Plan:ql:lead-folded",
      "Ship:ql:lead",
    ])
    expect(rows("verify", "agents")).toEqual([
      "For the fix round:ql:detail",
      "Done means, checked:ql:detail",
      "Findings:ql:detail",
      "Commands:ql:detail",
      "Security:helpers:detail",
      "Second opinion:ql:detail",
      "Fix rounds:ql:detail",
      "Verification:helpers:detail",
      "Ship steps:agent:detail",
      "Fixes during your review:agent:detail",
      "Follow-ups:agent:detail",
      "Lessons to save:agent:detail",
      "Drafts to delete:agent:detail",
    ])
    expect(JSON.stringify(schemas.verify?.sections)).not.toMatch(
      /How it is checked|Quality pass|Open items|Accepted with open items|Settled with you|Try it yourself|Known limits/,
    )
    const verifyAgents = schemaForDoc("agents/03-verify.md", feature)
    expect(verifyAgents?.markers).toEqual([
      "fix-round",
      "proof",
      "findings",
      "checks",
      "reviews",
      "fix-rounds",
    ])
    const template = agentsTemplateFor("03-verify.md", feature, "T") ?? ""
    for (const marker of verifyAgents?.markers ?? [])
      expect(template).toContain(`<!-- ql:${marker} -->`)
  })

  test("an optional section with a `when` is offered as 'write it <when>'; one without keeps the old line", () => {
    const template = templateFrom(schemaOf("plan"))
    const when = schemas.plan?.sections.find((s) => s.heading === "Approach")?.when
    expect(template).toContain(`<!-- optional section "Approach": write it ${when} -->`)
    expect(template).not.toContain('only when there is content: "Approach"')
    expect(template).toContain(
      '<!-- optional section here, only when there is content: "Prerequisites" -->',
    )
  })

  test("a section with a `when` is still a slot: it is left over once the heading exists, and filling it removes the line", () => {
    const template = templateFrom(schemaOf("plan"))
    const slot = template.split("\n").find((l) => l.includes('"Approach"'))
    expect(slot).toBeDefined()
    const written = `${template}\n## Approach\n\nIn words.\n`
    expect(leftoverSlots(written).map((s) => s.heading)).toContain("Approach")
    expect(removeLeftoverSlots(written).markdown).not.toContain(slot as string)
  })

  test("the Plan gate reads the Plan alone", () => {
    expect(PLAN_GATE_DOCS).toEqual(["01-plan.md"])
  })
})

test("Verify's file is created with Changed from the Plan for QualityLayer to fill", () => {
  expect(verifyTemplate({ type: "feature" }, "Export rows")).toContain(
    "## Changed from the Plan\n\n<!-- ql:risk -->\n<!-- /ql:risk -->",
  )
})
