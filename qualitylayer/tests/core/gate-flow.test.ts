// The Plan's gate: it reads the Plan, binds the whole Plan file minus the text QualityLayer writes
// between its markers, and Approve waits for every Your call and every Ask. The Plan has no slices,
// and the gate opens on it as it is.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { parseDoc, patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { putDrafts, resolveComments } from "../../src/core/gate/comments.ts"
import { open, readGate, record, settle, wait } from "../../src/core/gate/gate.ts"
import { approvalCurrent, gateRevision, reviewTargets } from "../../src/core/gate/revision.ts"
import { flattenItems } from "../../src/core/items.ts"
import { compass } from "../../src/core/next/compass.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { taskItems } from "../../src/core/task/items.ts"
import {
  answerBatch,
  answerBatchInChat,
  askBatch,
  pollBatch,
  replyBatch,
} from "../../src/core/task/question-batch.ts"
import { createTask, type Task } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { keepRequest, replaceBody, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"

const PLAN_DOC = "01-plan.md"

/** The Plan's first sentence, which the tests below edit. */
const SUMMARY =
  "The build passes the version into the binary and the CLI prints it for `--version`."

const DECISION = (n: number, extra = "") => `### Decision ${n} keeps the wait in one command

Every agent runs one command to wait. Not chosen: a wake only one agent has.

**Kind:** flow
${extra}
\`\`\`mermaid
flowchart LR
  A[Agent asks] --> B[qualitylayer wait]
\`\`\`

<!-- ql:decide d${n} -->
<!-- /ql:decide -->
`

const CALL = `late: true

**A:** two labelled places, Home and Team.
**B:** one switcher the whole sidebar follows.
**Recommended:** A
`

/** A Plan with no slices; `decisions` replaces its engineering decisions. */
const plan = (decisions = DECISION(1)) => `# Plan: a root-level --version flag

## Summary

${SUMMARY}

**Size:** about 2 slices and 3 tasks

**Trust boundary:** none

## Problem

The CLI has no way to print its own version.

## Done means

Runs as: a script on the built binary

### 1. The binary prints its version.

\`app --version\` prints the version and exits 0.

| Step | Action | Expected |
|---|---|---|
| A1 | Run the built binary with \`--version\` | it prints exactly the version in package.json |

## Approach

**Chosen:** The build passes the package version in as one constant; the CLI reads it.
**Gives:** Users can tell which build runs.
**Costs:** One more define in the build script.

- **The CLI prints it.** \`src/main.ts\` answers \`--version\` before any subcommand.

## Decided with you

<!-- ql:decided-by-you -->
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->

## Engineering decisions

${decisions}`

/** A task at its Plan, in memory, with the Plan and its agents' file written. */
async function planTask(decisions?: string) {
  const mem = memCtx()
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  const task: Task = await createTask(mem.ctx, repo.data, "add a --version flag")
  const path = join(task.dir, PLAN_DOC)
  // The Plan keeps the task's identity in its frontmatter; `status` is a state field of it.
  const current = patchFrontmatter(await mem.ctx.fs.readFile(path), { status: "draft" })
  await mem.ctx.fs.writeFile(path, replaceBody(current, plan(decisions)))
  const agents = join(task.dir, "agents/01-plan.md")
  await mem.ctx.fs.writeFile(
    agents,
    keepRequest(await mem.ctx.fs.readFile(agents), TASK_PLAN_AGENTS),
  )
  await mem.ctx.fs.writeFile(join(mem.repoRoot, "src", "main.ts"), "// fixture\n")
  return { mem, task }
}

describe("the Plan's gate", () => {
  test("a valid edited Plan approves its freshly validated revision without reopening", async () => {
    const { mem, task } = await planTask()
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    const before = await readGate(mem.ctx, task)
    const path = join(task.dir, PLAN_DOC)
    await mem.ctx.fs.writeFile(
      path,
      (await mem.ctx.fs.readFile(path)).replace("The build passes", "The implementation passes"),
    )
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    const approved = await readGate(mem.ctx, task)
    expect(approved?.id).toBe(before?.id)
    expect(approved?.revision).not.toBe(before?.revision)
    expect(approved?.revision).toBe(await gateRevision(mem.ctx, task, PLAN_DOC))
  })

  test("generated-only marker text keeps the opened Plan revision approvable", async () => {
    const { mem, task } = await planTask()
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    const path = join(task.dir, PLAN_DOC)
    await mem.ctx.fs.writeFile(
      path,
      (await mem.ctx.fs.readFile(path)).replace(
        "<!-- ql:reviews -->\n",
        "<!-- ql:reviews -->\nGenerated review status.\n",
      ),
    )
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    const gate = await readGate(mem.ctx, task)
    if (!gate) throw Error("gate missing")
    expect((await settle(mem.ctx, task, gate)).ok).toBe(true)
    expect(await approvalCurrent(mem.ctx, task, PLAN_DOC)).toBe(true)
  })

  test("a pending legacy gate binds validated current inputs; settled legacy approvals stay settled", async () => {
    const { mem, task } = await planTask()
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    const gate = await readGate(mem.ctx, task)
    if (!gate) throw Error("gate missing")
    delete gate.revision
    await mem.ctx.fs.writeFile(join(task.runtimeDir, "gate.json"), JSON.stringify(gate))
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    const fresh = await readGate(mem.ctx, task)
    if (!fresh) throw Error("gate missing")
    expect(fresh.revision).toBe(await gateRevision(mem.ctx, task, PLAN_DOC))
    expect((await settle(mem.ctx, task, fresh)).ok).toBe(true)
    const settled = await readGate(mem.ctx, task)
    if (!settled) throw Error("gate missing")
    delete settled.revision
    await mem.ctx.fs.writeFile(join(task.runtimeDir, "gate.json"), JSON.stringify(settled))
    expect((await settle(mem.ctx, task, settled)).ok).toBe(true)
  })

  test("an existing legacy Plan revision retains its supported digest meaning", async () => {
    const { mem, task } = await planTask()
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    const gate = await readGate(mem.ctx, task)
    if (!gate) throw Error("gate missing")
    gate.revision = await gateRevision(mem.ctx, task, PLAN_DOC, { legacy: true })
    await mem.ctx.fs.writeFile(join(task.runtimeDir, "gate.json"), JSON.stringify(gate))
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    expect((await settle(mem.ctx, task, gate)).ok).toBe(true)
    expect(await approvalCurrent(mem.ctx, task, PLAN_DOC)).toBe(true)
  })

  test("approval preserves the Plan's body without a blank separator and still expires on edits", async () => {
    const { mem, task } = await planTask()
    const path = join(task.dir, PLAN_DOC)
    const markdown = (await mem.ctx.fs.readFile(path)).replace(/^(---\n[\s\S]*?\n---\n)\n/, "$1")
    await mem.ctx.fs.writeFile(path, markdown)
    const body = parseDoc(markdown).body
    expect(body.startsWith("#")).toBe(true)
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    const gate = JSON.parse(await mem.ctx.fs.readFile(join(task.runtimeDir, "gate.json")))
    const settled = await settle(mem.ctx, task, gate)
    expect(settled.ok && settled.data.decision).toBe("approved")
    expect(parseDoc(await mem.ctx.fs.readFile(path)).body).toBe(body)
    expect(await approvalCurrent(mem.ctx, task, PLAN_DOC)).toBe(true)
    const planFile = join(task.dir, PLAN_DOC)
    await mem.ctx.fs.writeFile(
      planFile,
      `${await mem.ctx.fs.readFile(planFile)}\nA different contract.\n`,
    )
    expect(await approvalCurrent(mem.ctx, task, PLAN_DOC)).toBe(false)
  })

  test("reads the Plan, and a Plan with no slices opens", async () => {
    const { mem, task } = await planTask()
    expect(reviewTargets(PLAN_DOC)).toEqual([PLAN_DOC])
    const opened = await open(mem.ctx, task, PLAN_DOC)
    expect(opened.ok ? "opened" : JSON.stringify(opened.error)).toBe("opened")
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  })

  test("the approval reply tells the planner how the approved Plan changes from now on", async () => {
    const { mem, task } = await planTask()
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    const gate = JSON.parse(await mem.ctx.fs.readFile(join(task.runtimeDir, "gate.json")))
    const settled = await settle(mem.ctx, task, gate)
    expect(settled.ok && settled.data).toMatchObject({ decision: "approved" })
    const reply = settled.ok && settled.data.decision === "approved" ? settled.data : null
    expect(reply?.afterApproval).toContain("plan amend --by agent")
    expect(reply?.afterApproval).toContain("leave that call's block exactly as it is")
    // The Plan's approval also keeps a copy of the Plan for a later refusal to diff against.
    expect(await mem.ctx.fs.exists(join(task.runtimeDir, "plan-approved.md"))).toBe(true)
  })

  test("the approval digest ignores the text between markers and changes with the Plan's prose", async () => {
    const { mem, task } = await planTask()
    const before = await gateRevision(mem.ctx, task, PLAN_DOC)
    const path = join(task.dir, PLAN_DOC)
    const text = await mem.ctx.fs.readFile(path)

    // What QualityLayer writes between its markers never expires an approval.
    await mem.ctx.fs.writeFile(
      path,
      text
        .replace(
          "<!-- ql:decided-by-you -->\n",
          "<!-- ql:decided-by-you -->\n- Plan · Telemetry — drop it\n",
        )
        .replace(
          "<!-- ql:reviews -->\n",
          "<!-- ql:reviews -->\n**Second opinion · Codex** · 2 findings\n",
        ),
    )
    expect(await gateRevision(mem.ctx, task, PLAN_DOC)).toBe(before)

    // Neither does a state field of the frontmatter.
    await mem.ctx.fs.writeFile(path, text.replace("status: draft", "status: review"))
    expect(await gateRevision(mem.ctx, task, PLAN_DOC)).toBe(before)

    // The whole file counts: prose in a lead section and in a working section both change it.
    await mem.ctx.fs.writeFile(path, text.replace("the CLI prints it", "the CLI shows it"))
    const lead = await gateRevision(mem.ctx, task, PLAN_DOC)
    expect(lead).not.toBe(before)
    await mem.ctx.fs.writeFile(
      path,
      text.replace("Every agent runs one command to wait", "Every agent runs one wait"),
    )
    const working = await gateRevision(mem.ctx, task, PLAN_DOC)
    expect(working).not.toBe(before)
    expect(working).not.toBe(lead)

    // The Problem, which the Plan holds now, is bound with it.
    await mem.ctx.fs.writeFile(path, text.replace("no way to print", "no way to show"))
    expect(await gateRevision(mem.ctx, task, PLAN_DOC)).not.toBe(before)
  })

  test("the digest binds the recorded answers too, which the documents hold only between markers", async () => {
    const { mem, task } = await planTask()
    const before = await gateRevision(mem.ctx, task, PLAN_DOC)
    const asked = await askBatch(mem.ctx, task, {
      id: "plan-asks",
      questions: [
        {
          id: "wait",
          points: [1],
          question: "Keep the wait in one command, or change the Plan?",
          choices: [
            { label: "Keep it", kind: "keep" },
            { label: "Change the Plan", kind: "change" },
          ],
          recommended: 0,
          late: true,
          settles: ["plan:finding:1"],
        },
      ],
    } as Parameters<typeof askBatch>[2])
    expect(asked.ok).toBe(true)
    expect(
      (await answerBatch(mem.ctx, task, { batch: "plan-asks", id: "wait", choice: 0 })).ok,
    ).toBe(true)
    expect(await gateRevision(mem.ctx, task, PLAN_DOC)).not.toBe(before)
  })

  test("an approval stands until a word of the Plan changes, and no marker text ever ends it", async () => {
    const { mem, task } = await planTask()
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    const gate = JSON.parse(await mem.ctx.fs.readFile(join(task.runtimeDir, "gate.json")))
    expect((await settle(mem.ctx, task, gate)).ok).toBe(true)
    expect(await approvalCurrent(mem.ctx, task, PLAN_DOC)).toBe(true)
    const path = join(task.dir, PLAN_DOC)
    const text = await mem.ctx.fs.readFile(path)
    await mem.ctx.fs.writeFile(
      path,
      text.replace(
        "<!-- ql:reviews -->\n",
        "<!-- ql:reviews -->\n**Second opinion · Codex** · 1 finding\n",
      ),
    )
    expect(await approvalCurrent(mem.ctx, task, PLAN_DOC)).toBe(true)
    await mem.ctx.fs.writeFile(
      path,
      text.replace("Every agent runs one command to wait", "Every agent runs one wait"),
    )
    expect(await approvalCurrent(mem.ctx, task, PLAN_DOC)).toBe(false)
  })
})

describe("a Your call", () => {
  test("is an item with two options and a recommendation, open until the person answers", async () => {
    const { mem, task } = await planTask(`${DECISION(1)}\n${DECISION(2, CALL)}`)
    const items = flattenItems(await taskItems(mem.ctx, task, null))
    const calls = items.filter((item) => item.call !== undefined)
    expect(calls.map((item) => item.id)).toEqual(["plan:decision:d2"])
    expect(calls[0]?.call).toEqual({
      options: ["two labelled places, Home and Team.", "one switcher the whole sidebar follows."],
      recommended: 0,
    })
    expect(calls[0]?.state).toBe("open")
    // An engineering decision that is not a call is documentary: it asks nothing of the person.
    const plain = items.find((item) => item.id === "plan:decision:d1")
    expect(plain?.uncounted).toBe(true)
    expect(calls[0]?.uncounted).toBeUndefined()
  })

  test("locks Approve until it is answered, and A lets it through", async () => {
    const { mem, task } = await planTask(`${DECISION(1)}\n${DECISION(2, CALL)}`)
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    const locked = await record(mem.ctx, task, "approved", { by: "cockpit" })
    expect(locked.ok).toBe(false)
    if (!locked.ok) {
      expect(locked.error.code).toBe("review_pending")
      expect(locked.error.message).toContain("Plan decisions")
    }
    await putDrafts(mem.ctx, task, PLAN_DOC, [
      { item: "plan:decision:d2", kind: "agree", remark: "A" },
    ])
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  })

  test("B is a change the planner must fold in: the main button sends it, never approves over it", async () => {
    const { mem, task } = await planTask(`${DECISION(1)}\n${DECISION(2, CALL)}`)
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    await putDrafts(mem.ctx, task, PLAN_DOC, [
      { item: "plan:decision:d2", kind: "change", remark: "B" },
    ])
    const sent = await record(mem.ctx, task, "approved", { by: "cockpit" })
    expect(sent.ok ? "sent" : JSON.stringify(sent.error)).toBe("sent")
    if (sent.ok) expect(sent.data).toMatchObject({ decision: "changes", turned: true })
  })
})

describe("an Ask", () => {
  test("keeps Approve locked until the person answers it", async () => {
    const { mem, task } = await planTask()
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    const asked = await askBatch(mem.ctx, task, {
      id: "plan-asks",
      questions: [
        {
          id: "finding-3",
          points: [1],
          question: "Keep the wait in one command, or change the Plan?",
          choices: [
            { label: "Keep it", kind: "keep" },
            { label: "Change the Plan", kind: "change" },
          ],
          recommended: 0,
          late: true,
          settles: ["plan:finding:3"],
        },
      ],
    } as Parameters<typeof askBatch>[2])
    expect(asked.ok ? "asked" : JSON.stringify(asked.error)).toBe("asked")
    const locked = await record(mem.ctx, task, "approved", { by: "cockpit" })
    expect(locked.ok).toBe(false)
    if (!locked.ok) expect(locked.error.code).toBe("review_pending")
    expect(
      (await answerBatch(mem.ctx, task, { batch: "plan-asks", id: "finding-3", choice: 0 })).ok,
    ).toBe(true)
    // Answered is not yet folded: Approve waits for the planner's reply to that answer.
    const folding = await record(mem.ctx, task, "approved", { by: "cockpit" })
    expect(!folding.ok && folding.error.message).toContain("folded your answer to question")
    await pollBatch(mem.ctx, task)
    expect((await replyBatch(mem.ctx, task, "finding-3", "Kept the wait as it is")).ok).toBe(true)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  })
})

describe("a finding every reviewer of a panel backs", () => {
  const PANEL_REVIEW = (first: string, second: string) =>
    [
      "# Plan review by a panel: Codex (gpt-6.1-sol), Grok (grok-4.7) · high · two rounds",
      "",
      "REVISE: 2 items",
      "",
      "1. The acceptance test cannot fail.",
      "   Panel: all · Codex, Grok",
      `   ${first}`,
      "",
      "2. One limit for both rounds is too long.",
      "   Panel: split · Grok · Codex disagrees: a large Plan needs the time",
      `   ${second}`,
      "",
    ].join("\n")

  async function reviewed(first: string, second: string) {
    const planned = await planTask()
    const mem = planned.mem
    // Approvals in the App, whatever this machine would default to: the gate's reply to the
    // planner is what these tests read, and with approvals in the agent it leads with the person's turn.
    const task: Task = { ...planned.task, answers: "app", approvals: "app" }
    await mem.ctx.fs.mkdir(task.runtimeDir)
    await mem.ctx.fs.writeFile(
      join(task.runtimeDir, "review-plan.json"),
      JSON.stringify({
        point: "plan",
        by: "codex",
        name: "Codex and Grok",
        model: "gpt-6.1-sol",
        state: "done",
        started: 1,
        ended: 2,
        findings: 2,
      }),
    )
    const file = join(task.dir, "reviews", "plan.md")
    await mem.ctx.fs.mkdir(join(task.dir, "reviews"))
    await mem.ctx.fs.writeFile(file, PANEL_REVIEW(first, second))
    return { mem, task, file }
  }

  test("is not settled by Kept: the gate stays locked and names both moves", async () => {
    const { mem, task } = await reviewed(
      "Answer: Kept · the test is fine",
      "Answer: Kept · simpler",
    )
    const opened = await open(mem.ctx, task, PLAN_DOC)
    expect(opened.ok).toBe(true)
    if (!opened.ok) return
    expect(opened.data.message).toContain("needs planner work")
    // The review is already in: the reply says what to do now, not to wait for it.
    expect(opened.data.message).toContain("'s review is in and needs planner work")
    expect(opened.data.message).toContain("then open the gate again.")
    expect(opened.data.message).toContain(
      "Finding 1 is backed by every reviewer and cannot be kept without the person: answer Taken, or Answer: Ask · <the question> and ask them.",
    )
    const locked = await record(mem.ctx, task, "approved", { by: "cockpit" })
    expect(locked.ok).toBe(false)
    if (!locked.ok) expect(locked.error.code).toBe("review_pending")
  })

  test("is settled by Taken, and a disputed one by Kept", async () => {
    const { mem, task } = await reviewed("Answer: Taken · step 2 asserts", "Answer: Kept · simpler")
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  })

  /** The planner asks about finding 1 and the person picks `choice` (0 keeps, 1 changes). */
  async function askedAndAnswered(choice: number | string) {
    const { mem, task, file } = await reviewed(
      "Answer: Ask · Keep the test as it is?",
      "Answer: Kept · simpler",
    )
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    const asked = await askBatch(mem.ctx, task, {
      id: "plan-asks",
      questions: [
        {
          id: "finding-1",
          points: [1],
          question: "Keep the acceptance test as it is, or change the Plan?",
          choices: [
            { label: "Keep it", kind: "keep" },
            { label: "Change the Plan", kind: "change" },
          ],
          recommended: 0,
          late: true,
          settles: ["plan:finding:1"],
        },
      ],
    } as Parameters<typeof askBatch>[2])
    expect(asked.ok ? "asked" : JSON.stringify(asked.error)).toBe("asked")
    const message = "Plan review finding 1 waits for the answer to question finding-1."
    const move = "qualitylayer next"
    expect(await open(mem.ctx, task, PLAN_DOC)).toMatchObject({
      ok: true,
      data: { message: expect.stringContaining(message), then_do: move },
    })
    expect(await compass(mem.ctx, task.slug)).toMatchObject({
      ok: true,
      data: {
        message,
        moves: expect.arrayContaining([expect.objectContaining({ command: move })]),
      },
    })
    expect(await wait(mem.ctx, task, { untilDecided: true })).toMatchObject({
      ok: true,
      data: { decision: "review-ready", then_do: expect.stringContaining("qualitylayer next") },
    })
    expect(
      (typeof choice === "number"
        ? await answerBatch(mem.ctx, task, { batch: "plan-asks", id: "finding-1", choice })
        : await answerBatchInChat(mem.ctx, task, "finding-1", choice)
      ).ok,
    ).toBe(true)
    // The planner takes the answer and says what it did with it.
    await pollBatch(mem.ctx, task)
    expect((await replyBatch(mem.ctx, task, "finding-1", "Answered the finding")).ok).toBe(true)
    await resolveComments(mem.ctx, task, ["all"], "Answered as you chose.")
    return { mem, task, file }
  }

  test("is settled by Kept once the person picked the keep choice of the question that names it", async () => {
    const { mem, task, file } = await askedAndAnswered(0)
    // The person kept the Plan: now the planner's Kept, with their words, settles the finding.
    await mem.ctx.fs.writeFile(
      file,
      PANEL_REVIEW("Answer: Kept · you chose to keep it", "Answer: Kept · simpler"),
    )
    const reopened = await open(mem.ctx, task, PLAN_DOC)
    expect(reopened.ok ? "open" : JSON.stringify(reopened.error)).toBe("open")
    if (reopened.ok) expect(reopened.data.message).not.toContain("needs planner work")
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  })

  test("stays locked on Kept when the person chose to change the Plan, and Taken settles it", async () => {
    const { mem, task, file } = await askedAndAnswered(1)
    await mem.ctx.fs.writeFile(
      file,
      PANEL_REVIEW("Answer: Kept · the test is fine", "Answer: Kept · simpler"),
    )
    const reopened = await open(mem.ctx, task, PLAN_DOC)
    expect(reopened.ok).toBe(true)
    if (reopened.ok)
      expect(reopened.data.message).toContain("after the change choice take the finding")
    const locked = await record(mem.ctx, task, "approved", { by: "cockpit" })
    expect(locked.ok).toBe(false)
    if (!locked.ok) expect(locked.error.code).toBe("review_pending")
    await mem.ctx.fs.writeFile(
      file,
      PANEL_REVIEW("Answer: Taken · step 2 asserts, as you chose", "Answer: Kept · simpler"),
    )
    expect((await open(mem.ctx, task, PLAN_DOC)).ok).toBe(true)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  })

  test("stays locked on Kept after the person's own typed words: the gate cannot read them", async () => {
    const { mem, task, file } = await askedAndAnswered("no, change it so the step can fail")
    await mem.ctx.fs.writeFile(
      file,
      PANEL_REVIEW("Answer: Kept · the test is fine", "Answer: Kept · simpler"),
    )
    const reopened = await open(mem.ctx, task, PLAN_DOC)
    expect(reopened.ok).toBe(true)
    if (reopened.ok)
      expect(reopened.data.message).toContain(
        "after their own typed words take it or ask again with the two choices",
      )
    const locked = await record(mem.ctx, task, "approved", { by: "cockpit" })
    expect(locked.ok).toBe(false)
  })
})
