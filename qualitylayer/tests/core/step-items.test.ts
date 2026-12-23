// What the Plan page draws, from the documents: the agent's question, "Is this what you asked for",
// Done means with its points, the scope lists, engineering decisions with their diagrams, the other
// agent's findings with the agent's own answers, a teammate's comment, and the lists around the
// items. The question mirror (`question show`, `question answered`) is here too.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { validateDoc } from "../../src/core/docs/validate.ts"
import type { GateFile } from "../../src/core/gate/gate.ts"
import { reportProgress, startHelpers } from "../../src/core/helpers.ts"
import { flattenItems, type Item, KIND_LABEL, openCount } from "../../src/core/items.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import {
  doneMeans,
  engineeringDecisions,
  noteItems,
  planLists,
  reviewFindings,
  taskPage,
} from "../../src/core/task/items.ts"
import {
  answeredQuestions,
  answerQuestion,
  openQuestion,
  showQuestion,
} from "../../src/core/task/question.ts"
import {
  appendEvent,
  createTask,
  patchReadme,
  readmePath,
  type Task,
} from "../../src/core/task/store.ts"
import { writeCardsIn } from "../helpers/cardFiles.ts"
import { memCtx } from "../helpers/memCtx.ts"
import {
  keepRequest,
  replaceBody,
  TASK_CARDS,
  TASK_FINDINGS,
  TASK_PLAN_AGENTS,
  TASK_QUESTIONS,
} from "../helpers/taskDocs.ts"
import { storeTeamComments } from "../helpers/team-comments.ts"

test("answered feedback preserves its information without asking for a hidden Plan choice", () => {
  const original = {
    id: "feedback-test",
    doc: "01-plan.md",
    quote: "",
    remark: "Looks good; testing feedback.",
    created: 1,
    delivered: true,
    answer: "Feedback received; no change requested.",
    answered: 2,
  }
  const items = noteItems([original], true)
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({
    id: "plan:note:feedback-test",
    kind: "note",
    uncounted: true,
    blocking: false,
    what: original.answer,
  })
  expect(items[0]?.answers.options).toEqual([])
  expect(openCount(items)).toBe(0)
  expect(original.answer).toBe("Feedback received; no change requested.")
  const passage = noteItems(
    [{ ...original, id: "passage", quote: "The Plan preserves the reply." }],
    true,
  )
  expect(passage[0]?.answers.options).toEqual(["resolve", "reply"])
  expect(openCount(passage)).toBe(0)
})

const REQUEST = "Please help me reorganize the settings so that we have fewer of them."

/** A step table with one step. */
const step = (id: string, action: string, expected: string) =>
  `| Step | Action | Expected |\n|---|---|---|\n| ${id} | ${action} | ${expected} |`

const DONE_MEANS = `## Done means

Runs as: a script on the built App

### 1. Links always open in the App

The Links row is gone; a printed link hands over to the App.

${step("A1", "Open a printed link", "the App opens it")}

### 2. A trial proves itself

The install reports 7 days left, proved by a test and one live call to the trial service.

${step("A2", "Install with a trial", "it reports 7 days left")}

### 3. Notifications read as one sentence

One short line, shown only where the person may need to act.

${step("A3", "Trigger a notification", "one short line")}
`

const PLAN = `# Fewer, clearer settings

## Summary

Fewer settings, each one a person can judge.

**Size:** about 2 slices and 3 tasks

**Trust boundary:** none

## Problem

Settings ask things people cannot judge; a 130-seat team ticks people one by one.

${DONE_MEANS}
## Scope

### In scope

- The Workflow tab: Links, Subagents
- Select all in the group editor

### Out of scope

- A new onboarding step

## Approach

**Chosen:** One Workflow tab that keeps only the choices a person can judge.
**Gives:** Fewer rows to read.
**Costs:** Two rows move.

- **The Links row goes.** A printed link always hands over to the App.

## Decided with you

<!-- ql:decided-by-you -->
| # | Question | Your answer |
|---|---|---|
| 1 | Keep the Links choice? | Drop it |
| 2 | How should the Models card read? | Subagents |
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->
`

/** A bug's Plan: what breaks, why, the checks the fix must pass and the fix. */
const BUG_PLAN = `# The export times out

## Summary

Large exports time out; the fix streams the rows.

**Size:** about 1 slice and 2 tasks

**Trust boundary:** none

## What breaks

| | |
|---|---|
| When | An account with 120,000 rows exports to CSV |
| Today | The request times out after 30 s |
| Expected | The export finishes at any size |
| Must keep working | Small exports stay instant |

## Why

The export builds the whole file in memory before it sends a byte.

## Done means

Runs as: a script on the server

### 1. A large export finishes

The 120,000-row export completes.

${step("A1", "Export 120,000 rows", "the file arrives")}

## Approach

**Chosen:** Stream the rows.
**Gives:** Exports of any size.
**Costs:** One more writer.

- **The export streams.** Rows are written as they are read.

## Decided with you

<!-- ql:decided-by-you -->
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->
`

const ENGINEERING = `## Engineering decisions

### The flow decides from the Plan; the config keeps only models

The flow reads the Plan's trust boundary and risky slices. Not chosen: a switch in the config.

**Kind:** architecture

\`\`\`mermaid
flowchart LR
  P[01-plan.md] --> F[flowFor]
  F --> S[second opinion]
\`\`\`

### One install, one trial call, one note

A single non-interactive install makes the one trial call.

\`\`\`mermaid
sequenceDiagram
  participant I as install
  participant T as trial service
  I->>T: start
  T-->>I: 7-day token
\`\`\`

### The rule in one signature

\`\`\`diff
-  else config.secondOpinion.on
+  else crossesBoundary(signals)
\`\`\`

`

/** The Plan's agents' file: the request, the helpers' questions and their findings, the checks. */
const AGENTS = TASK_PLAN_AGENTS.replace(
  "## Contracts",
  `${TASK_QUESTIONS}\n${TASK_FINDINGS}\n## Contracts`,
).replace(/## Your request\n\n> .*\n/, `## Your request\n\n> ${REQUEST}\n`)

async function world(
  planBody: string = PLAN,
  stage: Task["stage"] = "plan",
  agents: string = AGENTS,
): Promise<{
  mem: ReturnType<typeof memCtx>
  task: Task
}> {
  const mem = memCtx()
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  let task = await createTask(mem.ctx, repo.data, "fewer settings")
  const plan = readmePath(task)
  await mem.ctx.fs.writeFile(plan, replaceBody(await mem.ctx.fs.readFile(plan), planBody))
  const agentsPath = join(task.dir, "agents/01-plan.md")
  await mem.ctx.fs.writeFile(agentsPath, keepRequest(await mem.ctx.fs.readFile(agentsPath), agents))
  await writeCardsIn(mem.ctx.fs, task.dir, TASK_CARDS)
  if (stage !== task.stage) {
    await patchReadme(mem.ctx, task, { stage })
    task = { ...task, stage }
  }
  return { mem, task }
}

const page = async (w: Awaited<ReturnType<typeof world>>) => taskPage(w.mem.ctx, w.task, null)
const byId = (items: Item[], id: string) => {
  const found = flattenItems(items).find((i) => i.id === id)
  if (found === undefined) throw new Error(`no ${id} in ${flattenItems(items).map((i) => i.id)}`)
  return found
}

test("twenty-seven technical Plan review findings and generated proposals do not become human choices", async () => {
  const w = await world()
  await w.mem.ctx.fs.mkdir(join(w.task.dir, "reviews"))
  await w.mem.ctx.fs.writeFile(
    join(w.task.dir, "reviews/plan.md"),
    Array.from({ length: 27 }, (_, i) => `${i + 1}. Check technical boundary ${i + 1}.`).join("\n"),
  )
  await w.mem.ctx.fs.writeFile(
    join(w.task.runtimeDir, "review-plan.json"),
    JSON.stringify({
      point: "plan",
      by: "codex",
      name: "Codex",
      model: "fixture",
      state: "done",
      started: 1,
      ended: 2,
      findings: 27,
    }),
  )
  const initial = await page(w)
  const proposals = flattenItems(initial.items).filter(
    (i) =>
      i.step === "plan" && (i.kind === "decision" || i.kind === "mockup" || i.kind === "finding"),
  )
  expect(proposals.filter((i) => i.kind === "finding")).toHaveLength(27)
  expect(openCount(proposals)).toBe(0)
  expect(proposals.every((i) => i.uncounted === true)).toBe(true)
  expect(
    (
      await showQuestion(w.mem.ctx, w.task, {
        question: "Should offline operation stay in scope?",
        choices: [
          { label: "Keep it", kind: "agree" },
          { label: "Remove it", kind: "change" },
        ],
        settles: ["plan:finding:27"],
      })
    ).ok,
  ).toBe(true)
  const asked = await page(w)
  expect(
    flattenItems(asked.items).filter((i) => i.kind === "question" && i.state === "open"),
  ).toHaveLength(1)
  expect(openCount(flattenItems(asked.items).filter((i) => i.kind === "finding"))).toBe(0)
})

describe("Done means: every point in full", () => {
  test("doneMeans splits the outcome and how it shows", () => {
    const points = doneMeans(`### 1. A\n\nOne.\n\n${step("A1", "a", "b")}\n\n### 2. B\n\nTwo.\n`)
    expect(points).toEqual([
      { outcome: "A", how: "One." },
      { outcome: "B", how: "Two." },
    ])
  })

  test("the Plan's first items: Is this what you asked for, with the user's words, and Done means", async () => {
    const w = await world()
    const { items } = await page(w)
    const first = items.filter((i) => i.kind === "asked" || i.kind === "done")
    expect(first.map((i) => [i.kind, i.state])).toEqual([
      ["asked", "open"],
      ["done", "open"],
    ])
    const asked = byId(items, "plan:asked:1")
    expect(asked.kindLabel).toBe(KIND_LABEL.asked)
    expect(asked.media).toEqual({ kind: "words", text: REQUEST })
    expect(asked.answers.options).toEqual([])
    expect(asked.uncounted).toBe(true)
    expect(openCount(first)).toBe(0)
    const done = byId(items, "plan:done:1")
    expect(done.kindLabel).toBe("How we prove it · 3")
    expect(done.children?.map((c) => c.what)).toEqual([
      "Links always open in the App",
      "A trial proves itself",
      "Notifications read as one sentence",
    ])
  })

  test("the scope lists and the record of what was decided with the user", async () => {
    const w = await world()
    const { parts } = await page(w)
    expect(parts.plan).toEqual({
      inScope: ["The Workflow tab: Links, Subagents", "Select all in the group editor"],
      outOfScope: ["A new onboarding step"],
      decided: [
        { what: "Keep the Links choice?", answer: "Drop it" },
        { what: "How should the Models card read?", answer: "Subagents" },
      ],
      assumptions: [],
    })
  })

  test("a bug's Plan states When, Today, Expected and Must keep working", async () => {
    const w = await world(BUG_PLAN)
    const bug = { ...w.task, type: "bugfix" as const }
    const { items } = await taskPage(w.mem.ctx, bug, null)
    const asked = byId(items, "plan:asked:1")
    expect(asked.kindLabel).toBe("Is this the bug?")
    expect(asked.media).toEqual({
      kind: "facts",
      rows: [
        { label: "When", value: "An account with 120,000 rows exports to CSV" },
        { label: "Today", value: "The request times out after 30 s" },
        { label: "Expected", value: "The export finishes at any size" },
        { label: "Must keep working", value: "Small exports stay instant" },
      ],
    })
    expect(byId(items, "plan:done:1").what).toBe("The checks the fix must pass")
  })
})

describe("the question mirror", () => {
  test("show writes the question at once, with its number, the recommendation and the choices", async () => {
    const w = await world()
    const shown = await showQuestion(w.mem.ctx, w.task, {
      question: "When does the flow call a second opinion?",
      choices: [
        { label: "Risky Plans", detail: "A trust boundary crossed or a risky slice." },
        { label: "Only when I ask" },
      ],
      recommended: 0,
      ahead: 5,
    })
    expect(shown.ok && shown.data).toMatchObject({ number: 1, ahead: 5, recommended: 0 })
    expect((await openQuestion(w.mem.ctx, w.task))?.choices).toHaveLength(2)
    const { items } = await page(w)
    const asked = items.find((i) => i.kind === "question")
    expect(asked).toMatchObject({
      id: "plan:question:1",
      kindLabel: "Question 1 · about 5 to come",
      what: "When does the flow call a second opinion?",
      blocking: true,
      state: "open",
      answers: { options: [] },
    })
    expect(asked?.media).toMatchObject({
      kind: "choices",
      answered: 0,
      choices: [{ label: "Risky Plans", recommended: true }, { label: "Only when I ask" }],
    })
    // The question comes first, before anything else that needs the person.
    expect(items[0]?.kind).toBe("question")
  })

  test("a question that asks for a gate is over once that gate is decided, however it was decided", async () => {
    const w = await world()
    const shown = await showQuestion(w.mem.ctx, w.task, {
      question: "Approve the Plan?",
      choices: ["Approve", "Request changes"],
      gate: "01-plan.md",
    })
    if (!shown.ok) throw new Error(shown.error.message)
    const asked = shown.data.asked
    const gateFile = join(w.task.runtimeDir, "gate.json")
    const gate = (fields: Record<string, unknown>) =>
      w.mem.ctx.fs.writeFile(
        gateFile,
        JSON.stringify({ id: "g", target: "01-plan.md", opened: asked - 5_000, ...fields }),
      )
    // Still open while the gate waits.
    await gate({ decision: "pending" })
    expect((await openQuestion(w.mem.ctx, w.task))?.question).toBe("Approve the Plan?")
    // Approved in the App: nobody ran `question answered`, and the question is over all the same.
    await gate({ decision: "approved", decided: asked + 2_000, by: "cockpit" })
    expect(await openQuestion(w.mem.ctx, w.task)).toBeNull()
    // A later gate opened (the final review): the Plan's question is long over.
    await gate({ target: "final", opened: asked + 60_000, decision: "pending" })
    expect(await openQuestion(w.mem.ctx, w.task)).toBeNull()
    // A late question about an already decided gate is stale too, even if the decision predates it.
    await gate({ decision: "changes", decided: asked - 1_000 })
    expect(await openQuestion(w.mem.ctx, w.task)).toBeNull()
  })

  test("answered closes it and records the choice; the next question is the next number", async () => {
    const w = await world()
    await showQuestion(w.mem.ctx, w.task, {
      question: "First?",
      choices: ["Yes", "No"],
      recommended: "Yes",
    })
    const closed = await answerQuestion(w.mem.ctx, w.task, "2")
    expect(closed.ok && closed.data).toMatchObject({ closed: true, choice: "No" })
    expect(await openQuestion(w.mem.ctx, w.task)).toBeNull()
    expect((await answeredQuestions(w.mem.ctx, w.task)).map((q) => q.choice)).toEqual(["No"])
    const next = await showQuestion(w.mem.ctx, w.task, { question: "Second?", choices: ["A", "B"] })
    expect(next.ok && next.data.number).toBe(2)
    // Words of the person's own are kept as they are; nothing open is a quiet no-op.
    await answerQuestion(w.mem.ctx, w.task, "something else entirely")
    expect((await answeredQuestions(w.mem.ctx, w.task)).at(-1)?.choice).toBe(
      "something else entirely",
    )
    const none = await answerQuestion(w.mem.ctx, w.task, "x")
    expect(none.ok && none.data.closed).toBe(false)
  })

  const CONFIRM = {
    question: "Are the Problem and Done means right?",
    settles: ["plan:asked:1", "plan:done:1"],
    choices: [
      { label: "Yes, write the Plan", kind: "agree" },
      { label: "Not quite, change the scope", kind: "change" },
    ],
    recommended: 0,
  }

  test("a chat answer that agrees settles the items the question names", async () => {
    const w = await world()
    expect(byId((await page(w)).items, "plan:asked:1").state).toBe("open")
    await showQuestion(w.mem.ctx, w.task, CONFIRM)
    await answerQuestion(w.mem.ctx, w.task, "Yes, write the Plan")
    const { items } = await page(w)
    for (const id of ["plan:asked:1", "plan:done:1"]) {
      expect(byId(items, id)).toMatchObject({
        state: "settled",
        answer: { kind: "agree", via: "chat", note: "Yes, write the Plan" },
      })
    }
  })

  test("a chat answer of kind change leaves the items open with a change answer", async () => {
    const w = await world()
    await showQuestion(w.mem.ctx, w.task, CONFIRM)
    await answerQuestion(w.mem.ctx, w.task, "2")
    const { items } = await page(w)
    for (const id of ["plan:asked:1", "plan:done:1"]) {
      expect(byId(items, id)).toMatchObject({
        state: "open",
        answer: { kind: "change", via: "chat", note: "Not quite, change the scope" },
      })
    }
  })

  test("words that match no choice settle nothing and are kept as a reply", async () => {
    const w = await world()
    await showQuestion(w.mem.ctx, w.task, CONFIRM)
    await answerQuestion(w.mem.ctx, w.task, "No, change the scope")
    const { items } = await page(w)
    for (const id of ["plan:asked:1", "plan:done:1"]) {
      expect(byId(items, id)).toMatchObject({
        state: "open",
        answer: { kind: "reply", via: "chat", note: "No, change the scope" },
      })
    }
  })

  test("a question that names items without a kind on a choice: the recommended agrees, another changes", async () => {
    const w = await world()
    const shown = await showQuestion(w.mem.ctx, w.task, {
      ...CONFIRM,
      choices: ["Yes, write the Plan", "No"],
    })
    expect(shown.ok).toBe(true)
    await answerQuestion(w.mem.ctx, w.task, "No")
    expect(byId((await page(w)).items, "plan:asked:1")).toMatchObject({
      state: "open",
      answer: { kind: "change" },
    })
  })

  test("a question needs its text and two choices", async () => {
    const w = await world()
    expect(
      (await showQuestion(w.mem.ctx, w.task, { question: "Only one?", choices: ["A"] })).ok,
    ).toBe(false)
    expect((await showQuestion(w.mem.ctx, w.task, "nope")).ok).toBe(false)
  })

  test("a question names what it is about: a passage of a document, or a Plan item", async () => {
    const w = await world()
    const passage = await showQuestion(w.mem.ctx, w.task, {
      question: "Where does the backup go?",
      choices: ["Bucket", "Snapshots"],
      about: { doc: "01-plan.md", section: "Done means", quote: "kept nine weeks", extra: 1 },
      number: 3,
      ahead: 3,
    })
    expect(passage.ok && passage.data).toMatchObject({
      about: { doc: "01-plan.md", section: "Done means", quote: "kept nine weeks" },
      number: 3,
      ahead: 3,
    })
    expect(passage.ok && passage.data.about).not.toHaveProperty("extra")
    const decision = await showQuestion(w.mem.ctx, w.task, {
      question: "Agree?",
      choices: ["Agree", "Change"],
      about: { item: "plan:decision:storage-split" },
    })
    expect((await openQuestion(w.mem.ctx, w.task))?.about).toEqual({
      item: "plan:decision:storage-split",
    })
    // An `about` that names neither a section nor an item is no `about`.
    const vague = await showQuestion(w.mem.ctx, w.task, {
      question: "Agree?",
      choices: ["Agree", "Change"],
      about: { quote: "words alone" },
    })
    expect(decision.ok && vague.ok && vague.data.about).toBeUndefined()
  })
})

describe("the graded context of a question", () => {
  const choice = (label: string, over: Record<string, unknown> = {}) => ({ label, ...over })

  test("grade, why, ahead and each choice's facts, diagram and evidence are kept as given", async () => {
    const w = await world()
    const shown = await showQuestion(w.mem.ctx, w.task, {
      question: "Where the Builder's tests run",
      grade: 3,
      why: "It decides which runtime the proof runs on.",
      ahead: 4,
      number: 23,
      choices: [
        choice("Shared worker, spike first", {
          facts: ["Tests run on: main's runtime", "First: a spike"],
          diagram: "flowchart LR\n  B[Builder] --> S[Shared worker]",
          evidence: [
            { label: "evidence/p4.txt" },
            { label: "Risks", href: "agents/01-plan.md#Risks" },
          ],
        }),
        choice("Org flag", { facts: ["Needs: a flag"] }),
      ],
    })
    expect(shown.ok).toBe(true)
    const open = await openQuestion(w.mem.ctx, w.task)
    expect(open).toMatchObject({
      grade: 3,
      why: "It decides which runtime the proof runs on.",
      ahead: 4,
      number: 23,
    })
    expect(open?.choices[0]).toEqual({
      label: "Shared worker, spike first",
      facts: ["Tests run on: main's runtime", "First: a spike"],
      diagram: "flowchart LR\n  B[Builder] --> S[Shared worker]",
      evidence: [{ label: "evidence/p4.txt" }, { label: "Risks", href: "agents/01-plan.md#Risks" }],
    })
    expect(open?.choices[1]).toEqual({ label: "Org flag", facts: ["Needs: a flag"] })
    expect(open).not.toHaveProperty("of")
  })

  test("refuses more than three facts, a grade outside 1 to 3 and a diagram over 4 KB", async () => {
    const w = await world()
    const base = { question: "Which?", choices: [choice("A"), choice("B")] }
    const facts = await showQuestion(w.mem.ctx, w.task, {
      ...base,
      choices: [choice("A", { facts: ["1", "2", "3", "4"] }), choice("B")],
    })
    expect(facts.ok).toBe(false)
    expect(!facts.ok && facts.error.message).toContain("at most 3")
    for (const grade of [0, 4, 2.5, "2"]) {
      expect((await showQuestion(w.mem.ctx, w.task, { ...base, grade })).ok).toBe(false)
    }
    const big = await showQuestion(w.mem.ctx, w.task, {
      ...base,
      choices: [
        choice("A", { diagram: `flowchart LR\n${"  A --> B\n".repeat(500)}` }),
        choice("B"),
      ],
    })
    expect(big.ok).toBe(false)
    expect(!big.ok && big.error.message).toContain("4 KB")
    // Three facts and a diagram just under 4 KB are fine; nothing was written by the refusals.
    expect(await openQuestion(w.mem.ctx, w.task)).toBeNull()
    const fine = await showQuestion(w.mem.ctx, w.task, {
      ...base,
      grade: 2,
      choices: [choice("A", { facts: ["1", "2", "3"], diagram: "x".repeat(4096) }), choice("B")],
    })
    expect(fine.ok).toBe(true)
  })

  test("a question and a choice name the screen they are about; a name the card cannot draw is refused", async () => {
    const w = await world()
    const shown = await showQuestion(w.mem.ctx, w.task, {
      question: "Edit and Remove as in the picture?",
      artifact: "artifacts/automations-edit.html#edit",
      choices: [
        choice("One page", { artifact: "limits-page" }),
        choice("A tab per meter", { artifact: "artifacts/limits/tabs.html" }),
      ],
    })
    expect(shown.ok).toBe(true)
    const open = await openQuestion(w.mem.ctx, w.task)
    expect(open?.artifact).toBe("artifacts/automations-edit.html#edit")
    // A bare name is the task's artifact of that name.
    expect(open?.choices.map((c) => c.artifact)).toEqual([
      "artifacts/limits-page.html",
      "artifacts/limits/tabs.html",
    ])
    const base = { question: "Which?", choices: [choice("A"), choice("B")] }
    for (const artifact of ["../secrets.html", "https://example.com/a.html", "01-plan.md", 7]) {
      const refused = await showQuestion(w.mem.ctx, w.task, { ...base, artifact })
      expect(refused.ok).toBe(false)
      expect(!refused.ok && refused.error.message).toContain("artifacts/<name>.html")
    }
    const choiceRefused = await showQuestion(w.mem.ctx, w.task, {
      ...base,
      choices: [choice("A", { artifact: "not a reference" }), choice("B")],
    })
    expect(!choiceRefused.ok && choiceRefused.error.message).toContain('the choice "A"')
  })

  test("the answer records where the question was asked, for the App's marker", async () => {
    const w = await world()
    await showQuestion(w.mem.ctx, w.task, {
      question: "Where does the backup go?",
      choices: ["Bucket", "Snapshots"],
      about: { doc: "01-plan.md", section: "Done means", quote: "kept nine weeks" },
    })
    await answerQuestion(w.mem.ctx, w.task, "1")
    await showQuestion(w.mem.ctx, w.task, { question: "Anything else?", choices: ["No", "Yes"] })
    await answerQuestion(w.mem.ctx, w.task, "No")
    const answered = await answeredQuestions(w.mem.ctx, w.task)
    expect(answered[0]).toMatchObject({
      number: 1,
      choice: "Bucket",
      about: { doc: "01-plan.md", section: "Done means", quote: "kept nine weeks" },
    })
    expect(answered[1]).not.toHaveProperty("about")
  })
})

describe("engineering decisions", () => {
  const withDecisions = `${PLAN}\n${ENGINEERING}`

  test("each ### of the section is a decision with its reason and its diagram", () => {
    const decisions = engineeringDecisions(withDecisions)
    expect(decisions.map((d) => d.what)).toEqual([
      "The flow decides from the Plan; the config keeps only models",
      "One install, one trial call, one note",
      "The rule in one signature",
    ])
    expect(decisions.map((d) => d.label)).toEqual([
      "Engineering decision · architecture",
      "Engineering decision · sequence",
      "Engineering decision · diff",
    ])
    expect(decisions[0]?.why).toBe(
      "The flow reads the Plan's trust boundary and risky slices. Not chosen: a switch in the config.",
    )
    expect(decisions[0]?.media).toMatchObject({ kind: "mermaid" })
    expect(decisions[1]?.media).toMatchObject({ kind: "mermaid" })
    expect(decisions[2]?.media).toMatchObject({ kind: "diff" })
  })

  test("they become Plan items in order, each with its diagram as media", async () => {
    const w = await world(withDecisions)
    const { items } = await page(w)
    const plan = items.filter((i) => i.step === "plan")
    const decisions = plan.filter((i) => i.kind === "decision" && i.state === "open")
    // Keyed on their titles, so another decision added or moved leaves each answer on its own.
    expect(decisions.map((i) => i.id)).toEqual(
      decisions.map(
        (i) =>
          `plan:decision:${i.what
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "")
            .slice(0, 40)
            .replace(/-$/, "")}`,
      ),
    )
    expect(new Set(decisions.map((i) => i.id)).size).toBe(3)
    expect(decisions.every((i) => !/:decision:\d+$/.test(i.id))).toBe(true)
    expect(decisions.map((i) => i.media?.kind)).toEqual(["mermaid", "mermaid", "diff"])
  })

  test("the Kind line names the lens: state, data, screens and the rest label the decision", () => {
    const lensed = (kind: string, diagram: string) =>
      engineeringDecisions(
        `${PLAN}\n## Engineering decisions\n\n### A decision\n\nWhat was decided. Not chosen: the other way.\n\n**Kind:** ${kind}\n\n\`\`\`mermaid\n${diagram}\n\`\`\`\n`,
      )[0]?.label
    expect(
      lensed("state", "stateDiagram-v2\n  [*] --> Working\n  Working --> Quiet: no output"),
    ).toBe("Engineering decision · state")
    expect(lensed("data", "erDiagram\n  TASK ||--o{ SLICE : has")).toBe(
      "Engineering decision · data",
    )
    expect(lensed("commands", "mindmap\n  root((ql))\n    next")).toBe(
      "Engineering decision · commands",
    )
    // A word that is no lens falls back to what the diagram is, as its frame names it.
    expect(lensed("whatever", "flowchart LR\n  a --> b")).toBe(
      "Engineering decision · architecture",
    )
    expect(lensed("whatever", "flowchart TD\n  a{Open?} -->|yes| b")).toBe(
      "Engineering decision · flow",
    )
    expect(lensed("whatever", "stateDiagram-v2\n  [*] --> A")).toBe("Engineering decision · state")
    expect(lensed("whatever", "classDiagram\n  A <|-- B")).toBe("Engineering decision · class")
  })
})

describe("the other agent's review, a teammate's comment, and the lists around the Plan", () => {
  const REVIEW = `# Plan review by Codex (gpt-5.5 · high)

REVISE: 2 items

1. 01-plan.md, Prerequisites: the move removes the licence file before it asks the trial service. Ask first and remove after.
   Answer: Taken · slice 3 now asks the trial service first.
2. agents/02-implement.md, T4: Fable is added to the pickers without checking the Agent tool accepts it.
   Answer: Kept · it was checked before planning and the output is saved.
`

  test("reviewFindings reads each numbered finding with the answer under it", () => {
    const found = reviewFindings(REVIEW)
    expect(found).toHaveLength(2)
    expect(found[0]).toMatchObject({
      what: "01-plan.md, Prerequisites: the move removes the licence file before it asks the trial service.",
      stance: "taken",
      answer: "slice 3 now asks the trial service first.",
    })
    expect(found[1]).toMatchObject({ stance: "kept" })
  })

  const ASKED_REVIEW = `${REVIEW}3. 01-plan.md, Scope: the Plan drops the offline install without saying so.
   Answer: Ask · Should the offline install stay in this task?
`

  const reviewRun = (point: "plan" | "verify", findings: number) =>
    JSON.stringify({
      point,
      by: "codex",
      name: "Codex",
      model: "gpt-5.5",
      state: "done",
      started: 1,
      ended: 2,
      findings,
    })

  test("reviewFindings reads Answer: Ask as the agent's question, not an answer", () => {
    const found = reviewFindings(ASKED_REVIEW)
    expect(found).toHaveLength(3)
    expect(found[2]).toMatchObject({
      stance: "ask",
      answer: "Should the offline install stay in this task?",
    })
  })

  test("reviewFindings ends the last finding at the reviewer's Not checked section", () => {
    const closing = (heading: string) =>
      reviewFindings(
        `${REVIEW}3. 03-verify.md: the acceptance test never runs offline.\n   Answer: Taken · added the offline run\n\n${heading} the rendered mockups, no browser.\nAnswer: Kept · nothing to render\n`,
      )
    for (const heading of [
      "*Not checked:*",
      "**Not checked:**",
      "  *Not checked:*",
      "*Not checked*:",
    ]) {
      const found = closing(heading)
      expect(found).toHaveLength(3)
      expect(found[2]).toEqual({
        what: "03-verify.md: the acceptance test never runs offline.",
        detail: "",
        stance: "taken",
        answer: "added the offline run",
      })
    }
  })

  test("reviewFindings reads a panel's backing line apart from the finding and its answer", () => {
    const found = reviewFindings(
      [
        "# Plan review by a panel: Codex (gpt-6.1-sol), Grok (grok-4.7) · high · two rounds",
        "",
        "REVISE: 3 items",
        "",
        "1. The acceptance test cannot fail. It asserts nothing.",
        "   Panel: all · Codex, Grok",
        "   Answer: Taken · step 2 now counts the reviewers",
        "",
        "2. One limit for both rounds is too long.",
        "   Panel: split · Grok · Codex disagrees: a large Plan needs the time",
        "   Answer: Kept · one limit is simpler",
        "",
        "3. Settings never says what a panel costs.",
        "   Panel: one · Grok, second round",
      ].join("\n"),
    )
    expect(found).toEqual([
      {
        what: "The acceptance test cannot fail.",
        detail: "It asserts nothing.",
        panel: { backing: "all", who: "Codex, Grok" },
        stance: "taken",
        answer: "step 2 now counts the reviewers",
      },
      {
        what: "One limit for both rounds is too long.",
        detail: "",
        panel: { backing: "split", who: "Grok · Codex disagrees: a large Plan needs the time" },
        stance: "kept",
        answer: "one limit is simpler",
      },
      {
        what: "Settings never says what a panel costs.",
        detail: "",
        panel: { backing: "one", who: "Grok, second round" },
      },
    ])
    // A single review has no such line and reads as before.
    expect(reviewFindings(REVIEW).every((finding) => finding.panel === undefined)).toBe(true)
  })

  test("answered findings stay settled and a raw Ask note does not create a human question", async () => {
    const w = await world()
    await w.mem.ctx.fs.mkdir(join(w.task.dir, "reviews"))
    await w.mem.ctx.fs.writeFile(join(w.task.dir, "reviews", "plan.md"), ASKED_REVIEW)
    await w.mem.ctx.fs.writeFile(join(w.task.runtimeDir, "review-plan.json"), reviewRun("plan", 3))
    const { items, checked } = await page(w)
    const findings = items.filter((i) => i.kind === "finding")
    expect(findings.map((i) => [i.id, i.state])).toEqual([
      ["plan:finding:3", "open"],
      ["plan:finding:1", "settled"],
      ["plan:finding:2", "settled"],
    ])
    expect(findings.map((i) => i.kindLabel)).toEqual([
      "Codex's review · 3 of 3",
      "Codex's review · 1 of 3",
      "Codex's review · 2 of 3",
    ])
    // The settled ones carry no button; the open one is answered in the chat.
    expect(findings.every((i) => i.answers.options.length === 0)).toBe(true)
    expect(byId(items, "plan:finding:1").why).toBe(
      "Taken · slice 3 now asks the trial service first.",
    )
    expect(byId(items, "plan:finding:2").why).toContain("Kept · it was checked")
    expect(byId(items, "plan:finding:3").why).toBe("Should the offline install stay in this task?")
    expect(openCount(findings)).toBe(0)
    expect(checked.plan).toContain("Codex reviewed it: 3 findings, 1 taken")
  })

  test("the review of the change is read the same way: answered findings settled, an Ask open", async () => {
    const w = await world()
    await w.mem.ctx.fs.mkdir(join(w.task.dir, "reviews"))
    await w.mem.ctx.fs.writeFile(
      join(w.task.dir, "reviews", "verify.md"),
      `1. src/a.ts: the retry loop never stops.
   Answer: Taken · it stops after three tries.
2. src/b.ts: the cache key ignores the account.
   Answer: Ask · Should the key include the account?
`,
    )
    await w.mem.ctx.fs.writeFile(
      join(w.task.runtimeDir, "review-verify.json"),
      reviewRun("verify", 2),
    )
    const { items } = await taskPage(w.mem.ctx, w.task, { target: "final" } as GateFile)
    const found = items.filter((i) => i.kind === "finding")
    expect(found.map((i) => [i.id, i.step, i.state])).toEqual([
      ["verify:finding:2", "verify", "open"],
      ["verify:finding:1", "verify", "settled"],
    ])
    expect(openCount(found)).toBe(1)
  })

  test("a slice check that passed since it was given up is no open item", async () => {
    const w = await world()
    await w.mem.ctx.fs.writeFile(
      join(w.task.runtimeDir, "checks.json"),
      JSON.stringify([
        { scope: "slice 2", command: "bun run lint", exit: 0, revision: "b", at: 2e12, ran: true },
      ]),
    )
    await appendEvent(w.mem.ctx, w.task, { event: "slice_check_open", slice: 2 })
    const { items } = await taskPage(w.mem.ctx, w.task, { target: "final" } as GateFile)
    expect(flattenItems(items).some((i) => i.id === "verify:open-check:2")).toBe(false)
  })

  test("a finding with no answer line is open until the agent answers it", async () => {
    const w = await world()
    await w.mem.ctx.fs.mkdir(join(w.task.dir, "reviews"))
    await w.mem.ctx.fs.writeFile(
      join(w.task.dir, "reviews", "plan.md"),
      "1. 01-plan.md, Scope: nothing says what happens to old installs.\n",
    )
    await w.mem.ctx.fs.writeFile(join(w.task.runtimeDir, "review-plan.json"), reviewRun("plan", 1))
    const { items } = await page(w)
    expect(byId(items, "plan:finding:1").state).toBe("open")
  })

  test("the person's chat answer to an asked finding settles it", async () => {
    const w = await world()
    await w.mem.ctx.fs.mkdir(join(w.task.dir, "reviews"))
    await w.mem.ctx.fs.writeFile(join(w.task.dir, "reviews", "plan.md"), ASKED_REVIEW)
    await w.mem.ctx.fs.writeFile(join(w.task.runtimeDir, "review-plan.json"), reviewRun("plan", 3))
    const shown = await showQuestion(w.mem.ctx, w.task, {
      question: "Should the offline install stay in this task?",
      choices: [
        { label: "Keep it out", kind: "keep" },
        { label: "Put it back", kind: "change" },
      ],
      settles: ["plan:finding:3"],
    })
    expect(shown.ok).toBe(true)
    const done = await answerQuestion(w.mem.ctx, w.task, "Keep it out")
    expect(done.ok).toBe(true)
    const { items } = await page(w)
    expect(byId(items, "plan:finding:3")).toMatchObject({
      state: "settled",
      answer: { kind: "keep", via: "chat" },
    })
    expect(openCount(items.filter((i) => i.kind === "finding"))).toBe(0)
  })

  test("a teammate's comment on the Plan is an item to reply to or resolve", async () => {
    const w = await world()
    await storeTeamComments(w.mem.ctx, w.task, [
      {
        remote_id: "1",
        author: "Anna Hart",
        source: "team",
        doc: "01-plan.md",
        quote: "Workers only in the App",
        remark: "Two words for one thing will confuse people.",
        created: 5,
      },
    ])
    const { items } = await page(w)
    const teammate = items.find((i) => i.kind === "teammate")
    expect(teammate).toMatchObject({
      kindLabel: "Comment from Anna",
      what: "On “Workers only in the App”: Two words for one thing will confuse people.",
      answers: { options: ["reply", "resolve"] },
    })
  })

  test("Out of scope and Assumptions, the assumption naming the task that rests on it", async () => {
    const w = await world()
    const planPath = join(w.task.dir, "01-plan.md")
    await w.mem.ctx.fs.writeFile(
      planPath,
      `${await w.mem.ctx.fs.readFile(planPath)}\n## Assumptions\n\n- The trial service already keeps trials apart · T8\n- Claude Code's Agent tool accepts \`fable\` (T4)\n`,
    )
    const { parts } = await page(w)
    expect(parts.plan?.assumptions).toEqual([
      { text: "The trial service already keeps trials apart", task: "T8" },
      { text: "Claude Code's Agent tool accepts `fable`", task: "T4" },
    ])
  })

  test("an assumption marked (unconfirmed) is flagged, the marker and the task tag stripped from its text", () => {
    const parts = planLists(
      [
        "## Assumptions",
        "",
        "- The weekly backup goes to R2 (unconfirmed) · T23",
        "- Reports run nightly (unconfirmed)",
        "- The trial service keeps trials apart · T8",
      ].join("\n"),
    )
    expect(parts.assumptions).toEqual([
      { text: "The weekly backup goes to R2", task: "T23", unconfirmed: true },
      { text: "Reports run nightly", task: null, unconfirmed: true },
      { text: "The trial service keeps trials apart", task: "T8" },
    ])
  })

  test("a completed Plan review reports completion without inventing reviewer independence", async () => {
    const w = await world()
    const id = "cr-local-fallback"
    await startHelpers(w.mem.ctx, w.task, [
      {
        id,
        role: "plan-review",
        when: "after-draft",
        brief: "Read the Plan",
        fallback: "Read it locally",
      },
    ])
    expect((await page(w)).checked.plan).not.toContain(
      "a Plan review was recorded complete; reviewer independence is not established",
    )
    await reportProgress(w.mem.ctx, id, "local fallback: rereading the Plan")
    expect((await page(w)).checked.plan).not.toContain(
      "a Plan review was recorded complete; reviewer independence is not established",
    )
    await reportProgress(w.mem.ctx, id, "done")
    // A finished cold read adds nothing to the Plan's facts beyond its research.
    const { checked } = await page(w)
    expect(checked.plan).toEqual(["research findings recorded"])
    expect(checked.plan.join(" ")).not.toMatch(/independen|second agent|on its own/)
  })

  test("a Plan review names who read it and how many findings were taken", async () => {
    const w = await world()
    const taken = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => `${i + 1}. 01-plan.md, Scope: point ${i + 1}.\n   Answer: Taken · changed.\n`,
      ).join("")
    await w.mem.ctx.fs.mkdir(join(w.task.dir, "reviews"))
    await w.mem.ctx.fs.writeFile(join(w.task.dir, "reviews", "plan.md"), taken(12))
    await w.mem.ctx.fs.writeFile(join(w.task.runtimeDir, "review-plan.json"), reviewRun("plan", 12))
    expect((await page(w)).checked.plan).toContain("Codex reviewed it: 12 findings, 12 taken")
    await w.mem.ctx.fs.writeFile(join(w.task.dir, "reviews", "plan.md"), taken(1))
    await w.mem.ctx.fs.writeFile(join(w.task.runtimeDir, "review-plan.json"), reviewRun("plan", 1))
    expect((await page(w)).checked.plan).toContain("Codex reviewed it: 1 finding, 1 taken")
    await w.mem.ctx.fs.writeFile(join(w.task.dir, "reviews", "plan.md"), "")
    await w.mem.ctx.fs.writeFile(join(w.task.runtimeDir, "review-plan.json"), reviewRun("plan", 0))
    expect((await page(w)).checked.plan).toContain("Codex reviewed it: nothing to change")
  })

  test("questions for helpers whose Findings are still empty never claim the questions were answered", async () => {
    const w = await world(
      PLAN,
      "plan",
      TASK_PLAN_AGENTS.replace(
        "## Contracts",
        `${TASK_QUESTIONS}\n## Findings\n\n<!-- fill: findings -->\n\n## Contracts`,
      ),
    )
    const { checked } = await page(w)
    expect(checked.plan.join(" ")).not.toMatch(/answered|findings recorded/)
  })

  test("written research findings remain recorded without guessing question coverage", async () => {
    const w = await world()
    const { checked } = await page(w)
    expect(checked.plan).toContain("research findings recorded")
    expect(checked.plan.join(" ")).not.toContain("questions answered")
  })

  test("human choices and missing, empty or unsettled agent evidence never become checked probe counts", async () => {
    const w = await world()
    await w.mem.ctx.fs.mkdir(join(w.task.dir, "evidence"))
    await w.mem.ctx.fs.writeFile(
      join(w.task.dir, "evidence/user-choice.txt"),
      "The person chose the scope.\n",
    )
    await w.mem.ctx.fs.writeFile(join(w.task.dir, "evidence/empty.txt"), "")
    await w.mem.ctx.fs.writeFile(join(w.task.dir, "evidence/failed.txt"), "401 Unauthorized\n")
    const plan = (await w.mem.ctx.fs.readFile(join(w.task.dir, "01-plan.md"))).trimEnd()
    await w.mem.ctx.fs.writeFile(
      join(w.task.dir, "01-plan.md"),
      `${plan}\n\n## Prerequisites\n\n| # | Prerequisite | Met by | Status |\n|---|---|---|---|\n| P1 | Choose scope | the user | met · [evidence/user-choice.txt](evidence/user-choice.txt) |\n| P2 | Call the service | the agent | met · [evidence/missing.txt](evidence/missing.txt) |\n| P3 | Empty record | the agent | met · [evidence/empty.txt](evidence/empty.txt) |\n| P4 | Access still missing | the agent | not met · [evidence/failed.txt](evidence/failed.txt) |\n`,
    )
    const { checked } = await page(w)
    expect(checked.plan.join(" ")).not.toMatch(/live service|saved output|agent check/)
  })

  test("the violet line retains an agent check with actual saved output without claiming a live-service classification", async () => {
    const w = await world()
    const plan = (await w.mem.ctx.fs.readFile(join(w.task.dir, "01-plan.md"))).trimEnd()
    await w.mem.ctx.fs.mkdir(join(w.task.dir, "evidence"))
    await w.mem.ctx.fs.writeFile(join(w.task.dir, "evidence", "p1.txt"), "200 OK 2026-10-04\n")
    await w.mem.ctx.fs.writeFile(
      join(w.task.dir, "01-plan.md"),
      `${plan}\n\n## Prerequisites\n\n| # | Prerequisite | Met by | Status |\n|---|---|---|---|\n| P1 | The trial service answers | the agent | met · [evidence/p1.txt](evidence/p1.txt) |\n`,
    )
    const { checked } = await page(w)
    expect(checked.plan).toContain("1 recorded agent check with saved output")
  })
})

describe("the templates accept the new sections", () => {
  const rulesOf = async (w: Awaited<ReturnType<typeof world>>, doc: string) => {
    const report = await validateDoc(w.mem.ctx, w.task.dir, doc)
    if (!report.ok) throw new Error(report.error.message)
    return report.data.errors.map((e) => e.rule)
  }

  test("a Plan with Scope and Done means points, and a bug's Plan with What breaks and Why, validate", async () => {
    expect(await rulesOf(await world(), "01-plan.md")).not.toContain("section-missing")
    const bug = await world(BUG_PLAN)
    const plan = readmePath(bug.task)
    await bug.mem.ctx.fs.writeFile(
      plan,
      patchFrontmatter(await bug.mem.ctx.fs.readFile(plan), { type: "bugfix" }),
    )
    expect(await rulesOf(bug, "01-plan.md")).not.toContain("section-missing")
  })

  test("a Plan with Engineering decisions validates its diagrams, in any order", async () => {
    const w = await world(`${PLAN}\n${ENGINEERING}`)
    const rules = await rulesOf(w, "01-plan.md")
    expect(rules).not.toContain("mermaid-parses")
    // Section order is the template's and the page's business, no longer a refusal.
    const wrong = await world(PLAN.replace("## Problem", `${ENGINEERING}## Problem`))
    expect(await rulesOf(wrong, "01-plan.md")).not.toContain("section-order")
  })
})
