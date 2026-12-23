// The Plan's Decided with you is written by QualityLayer between its markers. An approval recorded
// while that block was still empty must not read as "moved" once a refresh fills it, or an agent
// amendment is refused until the person approves an unchanged Plan again. What the person approved
// outside the markers (the Plan's Done means, text written by hand in the section) stays theirs.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { sectionText } from "../../src/core/docs/build-log.ts"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import { withoutMarkerText } from "../../src/core/docs/markers.ts"
import { amendPlan } from "../../src/core/gate/amend.ts"
import { DECIDED_BY_YOU, readBaseline, writeBaseline } from "../../src/core/gate/baseline.ts"
import { movedByUser } from "../../src/core/gate/plan-moved.ts"
import { refreshPages } from "../../src/core/pages/refresh.ts"
import { writeAnswered } from "../../src/core/task/question.ts"
import { taskBuild } from "../helpers/taskBuild.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"

const CALL = `late: true

**A:** keep the held posts in one digest.
**B:** post each held item on its own.
**Recommended:** A`

/** The Plan with one Your call under Engineering decisions, which come after Reviews. */
const PLAN = `${TASK_PLAN}
## Engineering decisions

### Held posts at the end of quiet hours

Held items go out once, as one digest, so a team is not woken by a burst. Not chosen: posting each held item on its own.

**Kind:** flow
${CALL}

\`\`\`mermaid
flowchart LR
  H[Held items] --> D[One digest]
\`\`\`

<!-- ql:decide d6 -->
<!-- /ql:decide -->
`

const decidedOf = (markdown: string) => sectionText(parseDoc(markdown).body, DECIDED_BY_YOU)

type Build = Awaited<ReturnType<typeof taskBuild>>

/** The person agrees with call d6; the refresh writes its row into Decided with you. */
async function agreeAndRefresh(w: Build) {
  await w.ctx.fs.writeFile(
    join(w.task.runtimeDir, "comments.json"),
    JSON.stringify([
      {
        id: "c1",
        doc: "01-plan.md",
        quote: "",
        remark: "",
        created: 1,
        item: "plan:decision:d6",
        kind: "agree",
      },
    ]),
  )
  await refreshPages(w.ctx, w.task)
  expect(decidedOf(await w.read("01-plan.md"))).toContain("Held posts at the end of quiet hours")
}

/**
 * A build approved while the Decided-with-you block was still empty (taskBuild records the
 * baseline before any refresh), then refreshed.
 */
async function approvedEmptyThenFilled() {
  const w = await taskBuild({ plan: PLAN, repoFiles: ["README.md"] })
  const decided = decidedOf(await w.read("01-plan.md"))
  expect(withoutMarkerText(decided)).toBe(decided)
  await agreeAndRefresh(w)
  return w
}

/** The agent's own change to a detail of the Plan: one more bullet under its Approach. */
const editDetail = async (w: Build) =>
  w.write(
    "01-plan.md",
    (await w.read("01-plan.md")).replace(
      "answers `--version` before any subcommand.",
      "answers `--version` before any subcommand.\n- **The README names it.** `README.md` lists the flag.",
    ),
  )

describe("text QualityLayer writes between its markers is not the person's change", () => {
  test("an agent amendment of the Plan's details goes through after the block was filled", async () => {
    const w = await approvedEmptyThenFilled()
    expect(await movedByUser(w.ctx, w.task, await readBaseline(w.ctx, w.task))).toEqual({
      agreed: false,
      decided: false,
      page: false,
    })
    await editDetail(w)
    const amended = await amendPlan(w.ctx, w.task, {
      by: "agent",
      note: "the README names the flag",
    })
    if (!amended.ok) throw new Error(amended.error.message)
    expect(amended.data.changed).toEqual(["01-plan.md"])
  })

  test("an agent edit to the Plan's Done means is still refused and named", async () => {
    const w = await approvedEmptyThenFilled()
    await w.write(
      "01-plan.md",
      (await w.read("01-plan.md")).replace("and exits 0.", "and exits 2."),
    )
    await editDetail(w)
    const amended = await amendPlan(w.ctx, w.task, { by: "agent", note: "exit code" })
    expect(amended.ok).toBe(false)
    if (amended.ok) return
    expect(amended.error.message).toContain(
      "Moved since approval: what you agreed (Problem, Scope, Done means)",
    )
    expect(amended.error.message).toContain("Put those passages back as approved")
  })

  test("hand-written text in Decided with you, outside the markers, still counts as moved", async () => {
    const w = await approvedEmptyThenFilled()
    await w.write(
      "01-plan.md",
      (await w.read("01-plan.md")).replace(
        "<!-- ql:decided-by-you -->",
        "The digest also goes out at noon.\n\n<!-- ql:decided-by-you -->",
      ),
    )
    expect((await movedByUser(w.ctx, w.task, await readBaseline(w.ctx, w.task))).decided).toBe(true)
    const amended = await amendPlan(w.ctx, w.task, { by: "agent", note: "noon" })
    expect(amended.ok).toBe(false)
    if (amended.ok) return
    expect(amended.error.message).toContain("Moved since approval: Decided with you")
    expect(amended.error.message).toContain("+ The digest also goes out at noon.")
  })
})

describe("the person's planning answers", () => {
  test("an answer the person changed after approval counts as moved", async () => {
    const w = await approvedEmptyThenFilled()
    const answer = {
      id: "q-format",
      question: "Output format?",
      number: 1,
      choice: "YAML",
      at: w.clock.now() - 1,
    }
    await writeAnswered(w.ctx, w.task, [answer])
    await refreshPages(w.ctx, w.task)
    // Approved with that answer: the baseline holds it.
    await writeBaseline(w.ctx, w.task)
    expect((await movedByUser(w.ctx, w.task, await readBaseline(w.ctx, w.task))).decided).toBe(
      false,
    )
    w.clock.set(w.clock.now() + 1000)
    await writeAnswered(w.ctx, w.task, [
      { ...answer, reopened: true },
      { ...answer, choice: "JSON", at: w.clock.now() },
    ])
    await refreshPages(w.ctx, w.task)
    expect((await movedByUser(w.ctx, w.task, await readBaseline(w.ctx, w.task))).decided).toBe(true)
  })
})
