// Verify's two files in a task: the people's file (03-verify.md) is the pull request description and the
// person's review, which QualityLayer creates from its template and writes its markers in (the Code
// line, Done means as it ran, the Checks, Changed from the Plan, Ship) while the agent writes Why and the
// start line; everything above Ship is the pull request's body, exported as written. The agents' file
// (agents/03-verify.md) is theirs: what they fix, ship and follow up from.

import { describe, test } from "bun:test"
import { join } from "node:path"
import { fillMarkers, parseMarkers } from "../../src/core/docs/markers.ts"
import { agentsTemplateFor, schemas, templateFrom } from "../../src/core/docs/schema.ts"
import { validateDoc } from "../../src/core/docs/validate.ts"
import { scopeWalkthrough, type WorkflowProjection } from "../../src/core/git/workflow-changes.ts"
import { reviewSections, riskMarkdown } from "../../src/core/pages/sections/review.ts"
import { pageState } from "../../src/core/pages/state.ts"
import { tagChanges } from "../../src/core/review/by-task.ts"
import { readWalkthrough } from "../../src/core/review/walkthrough.ts"
import { DRAFT_MARKER, ensureDraftDescription } from "../../src/core/ship/closing-record.ts"
import { bodyFilePath, pullRequestBody, pullRequestBodyFile } from "../../src/core/ship/pr-body.ts"
import { parseCards, writeCardsTo } from "../helpers/cardFiles.ts"
import { licensedExpect as expect } from "../helpers/licensedExpect.ts"
import { taskWorld } from "../helpers/taskRecords.ts"
import {
  WALK_AGENT,
  WALK_CARDS,
  WALK_START,
  walkChanges,
  walkWorld,
  writeAgentVerify,
} from "../helpers/verifyRecords.ts"
import { walkthroughView } from "../helpers/walkthroughView.ts"

const REVIEW = "03-verify.md"

const marker = (markdown: string, name: string) =>
  parseMarkers(markdown).markers.find((m) => m.name === name)?.fallback ?? ""

/** A document without its `# ` title line: the two writers of the file title it differently. */
const untitled = (markdown: string) => markdown.replace(/^# .*\n/, "")

describe("03-verify.md as QualityLayer creates it", () => {
  test("is the Verify schema's template, not a draft of the pull request, with the sections of the model in order", async () => {
    const w = await taskWorld({ at: "yours" })
    const created = await ensureDraftDescription(w.ctx, w.task)
    expect(created).not.toContain(DRAFT_MARKER)
    // Changed from the Plan is in every new document, while the schema keeps it optional.
    const schema = schemas.verify as NonNullable<(typeof schemas)[string]>
    expect(untitled(created)).toBe(
      untitled(
        templateFrom(
          {
            ...schema,
            sections: schema.sections
              .filter((s) => s.file === "people")
              .map((s) => (s.heading === "Changed from the Plan" ? { ...s, required: true } : s)),
          },
          w.task.title,
        ),
      ),
    )
    const headings = [...created.matchAll(/^## (.+)$/gm)].map((m) => m[1])
    expect(headings).toEqual([
      "Why",
      "Code",
      "Done means",
      "Checks",
      "Changed from the Plan",
      "Ship",
    ])
    // The sections the model dropped are in no file: nothing lists what is left, nothing waits on the person.
    for (const gone of [
      "Why the change",
      "What a reviewer must know",
      "Built, slice by slice",
      "Deliberately not changed",
      "Known limits",
      "How it was verified",
      "Try it yourself",
      "Accepted with open items",
      "Decided while building",
      "Settled with you",
      "ql:links",
    ])
      expect(created).not.toContain(gone)
  })

  test("a task that shows nothing new has no slot for a Screens section", async () => {
    const w = await taskWorld({ at: "yours" })
    const text = await ensureDraftDescription(w.ctx, w.task)
    expect(text).not.toContain("ql:screens")
    expect(text).not.toContain('optional section "Screens"')
  })

  test("the agents' file has its own skeleton: what the agents fix and judge from, the ship steps and the rest when there is something to say", () => {
    const template = agentsTemplateFor(REVIEW, { type: "feature" }, "T") ?? ""
    expect([...template.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual([
      "For the fix round",
      "Done means, checked",
      "Findings",
      "Commands",
      "Security",
      "Second opinion",
      "Fix rounds",
      "Verification",
    ])
    for (const heading of [
      "Ship steps",
      "Fixes during your review",
      "Follow-ups",
      "Lessons to save",
      "Drafts to delete",
    ])
      expect(template).toContain(`optional section here, only when there is content: "${heading}"`)
  })
})

describe("the sections QualityLayer writes in 03-verify.md", () => {
  test("the Code line counts the points that pass; Done means and Ship follow the records", async () => {
    const w = await walkWorld()
    await writeAgentVerify(w)
    await w.refresh()
    const text = await w.read(REVIEW)
    // Every point passed or was confirmed: the line says so, in the words of the model.
    expect(marker(text, "code")).toStartWith("All 3 points pass")
    expect(text.indexOf("<!-- /ql:code -->")).toBeLessThan(text.indexOf(WALK_START))
    // The Plan's deciding test with no run recorded yet.
    expect(marker(text, "acceptance")).toContain("No run has passed yet.")
    expect(marker(text, "ship")).toContain("Not shipped yet")
    // The agent's own sections stand as written.
    expect(text).toContain(WALK_AGENT.Why as string)
    // The document validates: QualityLayer's own text is never the agent's.
    const report = await validateDoc(w.ctx, w.task.dir, REVIEW, { runtimeDir: w.task.runtimeDir })
    const errors = report.ok ? report.data.errors.filter((e) => e.severity === "error") : []
    // The agents' file was created with it when Verify started.
    expect(errors.map((e) => e.rule)).toEqual([])
  })

  test("the security counts of the quality pass stand in the Code line", async () => {
    const w = await walkWorld()
    await w.ctx.fs.writeFile(
      w.path("agents/03-verify.md"),
      (await w.read("agents/03-verify.md")).replace(
        "## Security\n",
        "## Security\n\n### Security\n\n**Result:** done · 1 medium fixed · 4 low kept\n",
      ),
    )
    await writeAgentVerify(w)
    await w.refresh()
    expect(marker(await w.read(REVIEW), "code")).toBe(
      "All 3 points pass · Security: 1 medium fixed, 4 low kept",
    )
  })

  test("Changed from the Plan lists what left the approved Plan: files outside the cards and dependency files", async () => {
    const w = await walkWorld()
    await writeAgentVerify(w)
    const file = (path: string) => ({ path, status: "M", additions: 1, deletions: 0 })
    const view = await readWalkthrough(w.ctx, w.task, {
      sources: await pageState(w.ctx, w.task),
      byTask: tagChanges({
        files: [file("src/main.ts"), file("package.json"), file("src/extra.ts")],
        outline: parseCards(WALK_CARDS),
        commits: [{ short: "def5678", paths: ["package.json", "src/extra.ts"], tasks: ["T2"] }],
        deviations: [],
        fixed: new Set(),
        baseline: new Set(),
      }),
    })
    expect(view.risk?.outside).toEqual(["package.json", "src/extra.ts"])
    expect(view.risk?.dependencies).toEqual(["package.json"])
    expect(view.risk && riskMarkdown(view.risk)).toBe(
      [
        "- 2 files outside the task cards: `package.json`, `src/extra.ts`",
        "- 1 dependency file changed: `package.json`",
        "- 1 amendment to the approved Plan",
      ].join("\n"),
    )
  })

  test("pending scoped attribution cannot claim As planned but retains known risk facts", async () => {
    const w = await walkWorld()
    const state = await pageState(w.ctx, w.task)
    const projection: WorkflowProjection = {
      files: [],
      parts: new Map(),
      commits: [],
      pending: [{ path: "unavailable.ts", reason: "Saved source is unavailable." }],
      workingFiles: [],
      localOnlyFiles: [],
    }
    const raw = walkthroughView({
      risk: { outside: ["foreign.ts"], dependencies: ["foreign/package.json"], amendments: 0 },
    })
    const scoped = scopeWalkthrough(raw, projection)
    const pendingState = { ...state, walkthrough: scoped }
    expect(reviewSections.risk?.(pendingState, { name: "risk", args: [] })).toBe("")
    const previous = `# Verify\n\n## Changed from the Plan\n\n<!-- ql:risk -->\nAs planned: built inside the task cards, no dependency file changed, no amendment.\n<!-- /ql:risk -->\n`
    const refreshed = fillMarkers(previous, (entry) =>
      entry.name === "risk" ? (reviewSections.risk?.(pendingState, entry) ?? null) : null,
    )
    expect(marker(refreshed, "risk")).toBe("")
    expect(refreshed).not.toContain("As planned:")
    expect(scoped.changeScope?.pending).toEqual(projection.pending)
    const known = scopeWalkthrough(
      walkthroughView({
        risk: { outside: ["owned.ts", "foreign.ts"], dependencies: [], amendments: 1 },
      }),
      {
        ...projection,
        files: [{ path: "owned.ts", status: "M", additions: 1, deletions: 0, tasks: [] }],
      },
    )
    expect(
      reviewSections.risk?.({ ...state, walkthrough: known }, { name: "risk", args: [] }),
    ).toBe("- 1 file outside the task cards: `owned.ts`\n- 1 amendment to the approved Plan")
    expect(known.changeScope?.pending).toEqual(projection.pending)
    expect(
      reviewSections.risk?.(
        {
          ...state,
          walkthrough: scopeWalkthrough(raw, { ...projection, pending: [] }),
        },
        { name: "risk", args: [] },
      ),
    ).toBe("As planned.")
  })

  test("planned manifests remain dependency facts without becoming Plan deviations", async () => {
    const w = await walkWorld()
    const outline = WALK_CARDS.replace(
      "`scripts/build.ts`, `src/version.ts`",
      "`package.json`, `package-lock.json`",
    )
    await writeCardsTo(w.ctx.fs, w.path("agents/02-implement.md"), outline)
    const paths = ["package.json", "package-lock.json"]
    const view = await readWalkthrough(w.ctx, w.task, {
      sources: await pageState(w.ctx, w.task),
      byTask: tagChanges({
        files: paths.map((path) => ({ path, status: "M", additions: 1, deletions: 0 })),
        outline: parseCards(outline),
        commits: [{ short: "def5678", paths, tasks: ["T1"] }],
        deviations: [],
        fixed: new Set(),
        baseline: new Set(),
      }),
    })
    expect(view.risk?.outside).toEqual([])
    expect([...(view.risk?.dependencies ?? [])].sort()).toEqual([...paths].sort())
    expect(view.risk && riskMarkdown(view.risk)).not.toContain("dependency file")
    expect(riskMarkdown({ outside: [], dependencies: paths, amendments: 0 })).toBe("As planned.")
    expect(riskMarkdown({ outside: [], dependencies: paths, amendments: 0 }, true)).toBe("")
  })

  test.each(["src/lib", "src/lib/"])(
    "Changed from the Plan respects a directory card's Files entry %s",
    async (directory) => {
      const w = await walkWorld()
      const outline = WALK_CARDS.replace("`scripts/build.ts`, `src/version.ts`", `\`${directory}\``)
      await writeCardsTo(w.ctx.fs, w.path("agents/02-implement.md"), outline)
      const paths = ["src/lib/deep/a.ts", "src/library/b.ts"]
      const view = await readWalkthrough(w.ctx, w.task, {
        sources: await pageState(w.ctx, w.task),
        byTask: tagChanges({
          files: paths.map((path) => ({ path, status: "M", additions: 1, deletions: 0 })),
          outline: parseCards(outline),
          commits: [{ short: "def5678", paths, tasks: ["T1"] }],
          deviations: [],
          fixed: new Set(),
          baseline: new Set(),
        }),
      })
      expect(view.risk?.outside).toEqual(["src/library/b.ts"])
      expect(view.risk && riskMarkdown(view.risk)).not.toContain("src/lib/deep/a.ts")
    },
  )

  test("unavailable cards omit Changed from the Plan while keeping the change and proof", async () => {
    const w = await walkWorld()
    const sources = await pageState(w.ctx, w.task)
    const byTask = walkChanges()
    const before = await readWalkthrough(w.ctx, w.task, { sources, byTask })
    await w.ctx.fs.remove(w.path("agents/02-implement.md"))
    const view = await readWalkthrough(w.ctx, w.task, { sources, byTask })
    expect(view.risk).toBeUndefined()
    expect(view.totals.files).toBe(before.totals.files)
    expect(view.decided.flatMap((file) => file.path)).toEqual(
      byTask.groups.flatMap((group) => group.files.map((file) => file.path)),
    )
    const proof = (item: typeof view) =>
      item.points.map(({ n, status, proof }) => ({ n, status, proof }))
    expect(proof(view)).toEqual(proof(before))
    expect(view.checked.lanes).toEqual(before.checked.lanes)
  })
})

describe("the pull request body", () => {
  test("is the document above Ship as written, less empty sections, and nothing that follows it", async () => {
    const w = await walkWorld()
    const text = await writeAgentVerify(w)
    await w.refresh()
    const written = await w.read(REVIEW)
    expect(written).toContain(text.slice(0, 20))
    const body = pullRequestBody(written)
    const start = written.indexOf("\n", written.indexOf("# ")) + 1
    // As written, less a section that would show only its heading (no change from the Plan yet).
    const above = written.slice(start, written.indexOf("## Ship"))
    expect(above).toContain("## Changed from the Plan\n\n<!-- ql:risk -->\n<!-- /ql:risk -->")
    expect(body).toBe(
      `${above.replace(/## Changed from the Plan\n\n<!-- ql:risk -->\n<!-- \/ql:risk -->/, "").trim()}\n`,
    )
    for (const expected of [
      "## Why",
      WALK_AGENT.Why as string,
      "## Code",
      WALK_START,
      "## Done means",
      "<!-- ql:acceptance -->",
      "## Checks",
    ])
      expect(body).toContain(expected)
    for (const left of ["Decided while building", "Settled with you", "## Ship", "ql:ship"])
      expect(body).not.toContain(left)
  })

  test("the file `gh pr create --body-file` reads holds the body, beside the records", async () => {
    const w = await walkWorld()
    await writeAgentVerify(w)
    await w.refresh()
    const text = await w.read(REVIEW)
    const file = await pullRequestBodyFile(w.ctx, w.task)
    expect(file).toBe(bodyFilePath(w.task))
    expect(file).toBe(join(w.task.dir, "records", "pull-request-body.md"))
    expect(await w.ctx.fs.readFile(file)).toBe(pullRequestBody(text))
    // Written again when the document changes.
    await w.ctx.fs.writeFile(
      w.path(REVIEW),
      text.replace(WALK_AGENT.Why as string, "A shorter reason."),
    )
    await pullRequestBodyFile(w.ctx, w.task)
    expect(await w.ctx.fs.readFile(file)).toContain("A shorter reason.")
  })
})
