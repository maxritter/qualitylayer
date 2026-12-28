// A person changes a page on the page itself: the source moves and nothing else, an approval covers the
// version they made, and what is decided, closed or from the records stays as it is.

import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { runCanvas } from "../../src/core/artifact/canvas.ts"
import { changesMessage } from "../../src/core/artifact/page-changes.ts"
import type { InlineRun } from "../../src/core/artifact/page-text.ts"
import { listedComments, roundFeedback } from "../../src/core/gate/comment-listing.ts"
import { resolveComments } from "../../src/core/gate/comments.ts"
import { open, record } from "../../src/core/gate/gate.ts"
import { approvalCurrent } from "../../src/core/gate/revision.ts"
import { shownVersion } from "../../src/core/stop/page-stamp.ts"
import { stampStopPage } from "../../src/core/stop/record.ts"
import { finalStop } from "../../src/core/stop/stops.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { advance } from "../../src/core/task/machine.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { taskDetail } from "../../src/server/api.ts"
import { postArtifactComment } from "../../src/server/artifacts.ts"
import { taskHome } from "../../src/server/artifacts-list.ts"
import {
  artifactWorkspaceRead,
  artifactWorkspaceWrite,
} from "../../src/server/artifacts-workspace.ts"
import { editPage, type PageEditReply, pageEditState } from "../../src/server/page-edit.ts"
import { approve, cleanWorlds, draw, planned, unwrap, viewOf, world } from "../helpers/stopWorld.ts"

afterEach(cleanWorlds)

/** The task's gate as the App reads it. */
const taskGate = async (ctx: Ctx, repo: { id: string }, slug: string) =>
  unwrap(await taskDetail(ctx, `${repo.id}~${slug}`)).gate

const PAGE = `<!doctype html><html><head><title>Plan</title></head><body><main>
<h1>Bill what they use</h1>
<p>Every <strong>billable</strong> request &amp; more.</p>
<img data-ql-evidence="evidence/a.png" alt="">
<section data-ql-proof><h2>Typed</h2></section>
</main></body></html>`
const FILE = "artifacts/page-plan.html"

async function plan(html = PAGE) {
  const w = await world()
  const { task, id } = await planned(w)
  const path = await draw(task, "plan", html)
  const where = { scope: "task" as const, id, file: FILE }
  const edit = async (op: Record<string, unknown>) => unwrap(await editPage(w.ctx, where, op))
  const state = async () => unwrap(await pageEditState(w.ctx, where))
  const text = async (was: string, runs: InlineRun[]) =>
    edit({ kind: "text", unit: unitOf(await state(), was), was, runs })
  const disk = () => Bun.file(path).text()
  return { w, task, id, where, edit, state, text, disk }
}
const unitOf = ({ units }: PageEditReply, text: string) =>
  units.find((unit) => unit.text === text)?.id

describe("a text changed on the Plan's page", () => {
  test("goes into the source; the answer brings the page as it is served", async () => {
    const { text, disk, where, w } = await plan()
    const said = "Every billable request & more."
    const next = await text(said, ["Each ", { part: 0, runs: ["counted"] }, " request & more."])
    expect(await disk()).toBe(
      PAGE.replace("Every <strong>billable</strong>", "Each <strong>counted</strong>"),
    )
    expect(next.html).toContain("Each <strong>counted</strong> request")
    expect(shownVersion(String(next.html))).toBe(next.revision)
    expect(next.changes).toEqual([
      { under: "Bill what they use", before: said, after: "Each counted request & more." },
    ])
    const stale = await editPage(w.ctx, where, {
      kind: "text",
      unit: "text-2",
      was: said,
      runs: ["x"],
    })
    expect(stale.ok).toBe(false)
  })

  test("says which version it was made on, of a folder all of its files", async () => {
    const { text, w, id } = await plan()
    const first = await text("Bill what they use", ["Bill use"])
    const again = await text("Bill use", ["Bill"])
    expect(again.from).toBe(shownVersion(String(first.html)))

    const task = await w.load(id.split("~")[1] ?? "")
    const dir = join(task.dir, "artifacts/page-plan")
    await mkdir(dir)
    await rename(`${dir}.html`, join(dir, "index.html"))
    await writeFile(join(dir, "main.css"), "h1{color:teal}")
    const where = { scope: "task" as const, id, file: "artifacts/page-plan/index.html" }
    const change = async (was: string, runs: InlineRun[]) => {
      const unit = unitOf(unwrap(await pageEditState(w.ctx, where)), was)
      return unwrap(await editPage(w.ctx, where, { kind: "text", unit, was, runs }))
    }
    const one = await change("Bill", ["Bill it"])
    const two = await change("Bill it", ["Bill them"])
    expect(shownVersion(String(one.html))).toBeDefined()
    expect(two.from).toBe(shownVersion(String(one.html)))

    // Its agent writes as soon as the folder is free again: the page that comes back holds more.
    const { fs } = w.ctx
    const withLock: typeof fs.withLock = async (path, action, options) => {
      const done = await fs.withLock(path, action, options)
      const file = join(dir, "index.html")
      await writeFile(file, (await Bun.file(file).text()).replace("Every", "Each"))
      return done
    }
    const unit = unitOf(unwrap(await pageEditState(w.ctx, where)), "Bill them")
    const three = unwrap(
      await editPage({ ...w.ctx, fs: { ...fs, withLock } }, where, {
        ...{ kind: "text", unit, was: "Bill them", runs: ["Bill all"] },
      }),
    )
    expect(three.html).toContain("Each")
    expect(three.from).toBeNull()
  })

  test("each text kept is one version in the page's history", async () => {
    const { text, w, id, disk } = await plan()
    await text("Bill what they use", ["Bill usage"])
    await text("Bill usage", ["Bill what is used"])
    const { revisions: kept } = unwrap(
      await artifactWorkspaceRead(w.ctx, "task", id, FILE, "history"),
    ) as { revisions: { revision: string }[] }
    expect(kept).toHaveLength(3)
    expect(new Set(kept.map(({ revision }) => revision)).size).toBe(3)
    expect(await disk()).toContain("Bill what is used")
  })

  test("undo and redo go in order, and what is undone is nothing to tell", async () => {
    const { text, edit, disk } = await plan()
    await text("Bill what they use", ["Bill usage"])
    const both = await edit({
      kind: "style",
      unit: "text-1",
      was: "Bill usage",
      property: "text-align",
      value: "center",
    })
    expect([both.canUndo, both.canRedo, both.changes.length]).toEqual([true, false, 1])
    expect(both.changes[0]).toMatchObject({ after: "Bill usage", look: "aligned center" })
    const one = await edit({ kind: "undo" })
    expect(await disk()).toBe(PAGE.replace("Bill what they use", "Bill usage"))
    expect([one.canUndo, one.canRedo]).toEqual([true, true])
    const none = await edit({ kind: "undo" })
    expect(await disk()).toBe(PAGE)
    expect([none.canUndo, none.canRedo, none.changes]).toEqual([false, true, []])
    await edit({ kind: "redo" })
    expect(await disk()).toContain("<h1>Bill usage</h1>")
  })

  test("a change is told once; later ones start afresh", async () => {
    const { text, edit } = await plan()
    const first = await text("Bill what they use", ["Bill usage"])
    expect((await edit({ kind: "told", revision: first.revision })).changes).toEqual([])
    const second = await text("Bill usage", ["Bill what is used"])
    expect(second.changes).toEqual([
      { under: "Bill usage", before: "Bill usage", after: "Bill what is used" },
    ])
    // A version nobody told the agent of keeps its changes.
    expect((await edit({ kind: "told", revision: first.revision })).changes).toHaveLength(1)
  })

  test("an approval of the version before is refused, one of the new version stands", async () => {
    const { w, task, text, state } = await plan()
    unwrap(await open(w.ctx, await w.load(task.slug), "01-plan.md"))
    const before = (await state()).revision
    const { revision } = await text("Bill what they use", ["Bill usage"])
    const decide = async (page: string) =>
      record(w.ctx, await w.load(task.slug), "approved", { by: "cockpit", force: true, page })
    const refused = await decide(before)
    if (refused.ok) throw new Error("An approval covered a page nobody read")
    expect(refused.error.message).toContain("The page changed while you were reading.")
    unwrap(await decide(revision))
    expect(await approvalCurrent(w.ctx, await w.load(task.slug), "01-plan.md")).toBe(true)
  })
})

describe("the Plan's text after an edit of its page", () => {
  const PLAN = "01-plan.md"

  async function told() {
    const made = await plan()
    const { w, task, text, edit } = made
    const gate = () => taskGate(w.ctx, w.repo, task.slug)
    unwrap(await open(w.ctx, await w.load(task.slug), PLAN))
    const { revision } = await text("Bill what they use", ["Bill usage"])
    // Nobody was told yet: nothing is on its way.
    expect((await gate())?.edited).toBeUndefined()
    const before = Date.now()
    await edit({ kind: "told", revision })
    const at = (await gate())?.edited?.at ?? 0
    expect(at).toBeGreaterThanOrEqual(before)
    expect((await gate())?.edited).toEqual({ at })
    return { ...made, gate, at }
  }

  test("is on its way until the planner writes it, and approving stays possible", async () => {
    const { w, task, gate, at } = await told()
    const file = join(task.dir, PLAN)
    // A picture drawn again, or what QualityLayer writes into the head, is not the Plan's text.
    await patchReadme(w.ctx, await w.load(task.slug), { answers: "terminal" })
    expect((await gate())?.edited).toEqual({ at })
    await writeFile(file, (await Bun.file(file).text()).replace("One help line.", "One line."))
    expect((await gate())?.edited).toEqual({ at, written: true })
    unwrap(await record(w.ctx, await w.load(task.slug), "approved", { by: "cockpit" }))
    expect((await gate())?.edited).toBeUndefined()
  })

  test("is settled once the planner opens the approval again, also when nothing had to change", async () => {
    const { w, task, gate } = await told()
    unwrap(await open(w.ctx, await w.load(task.slug), PLAN))
    expect((await gate())?.edited).toBeUndefined()
  })

  test("is settled once the planner answers the note it got", async () => {
    const { w, task, id, gate, at } = await told()
    const change = { under: "", before: "Bill usage", after: "Bill what they use" }
    const say = async (remark: string) =>
      unwrap(await postArtifactComment(w.ctx, "task", id, FILE, { remark })).comment
    const older = await say("Make the drawing larger")
    const note = await say(changesMessage([change], { file: FILE, document: PLAN }))
    // An answer to another comment on the page says nothing about the edit.
    await resolveComments(w.ctx, await w.load(task.slug), [older.id], "It is larger.")
    expect((await gate())?.edited).toEqual({ at })
    await resolveComments(w.ctx, await w.load(task.slug), [note.id], "The Plan says it already.")
    expect((await gate())?.edited).toBeUndefined()
  })
})

describe("what cannot be changed", () => {
  test("an approved Plan's page, whichever way it is written", async () => {
    const { w, task, id, state, disk, where } = await plan()
    const approved = await approve(w, task.slug)
    expect((await state()).locked).toContain("part of the approved Plan")
    const { revision } = await state()
    const ways = [
      editPage(w.ctx, where, {
        kind: "text",
        unit: "text-1",
        was: "Bill what they use",
        runs: ["x"],
      }),
      artifactWorkspaceWrite(w.ctx, "task", id, FILE, {
        action: "write",
        html: PAGE.replace("Bill", "Charge"),
        expected: revision,
      }),
      runCanvas(w.ctx, taskHome(approved), FILE, {
        kind: "edit",
        frame: "main",
        element: "element-4",
        text: "x",
        sourceRevision: revision,
      }),
    ]
    for (const way of ways) {
      const done = await way
      expect(done.ok ? "written" : done.error.message).toContain("part of the approved Plan")
    }
    expect(await disk()).toBe(PAGE)
  })

  test("an approved page is still duplicated: the copy is another artifact", async () => {
    const { w, task, id, state, disk } = await plan()
    await approve(w, task.slug)
    const { revision } = await state()
    const copy = { action: "copy", name: "my-variation", expected: revision }
    const made = "artifacts/my-variation.html"
    expect(unwrap(await artifactWorkspaceWrite(w.ctx, "task", id, FILE, copy))).toMatchObject({
      file: made,
    })
    expect(await Bun.file(join(task.dir, made)).text()).toContain("Bill what they use")
    expect(await disk()).toBe(PAGE)
  })

  test("a closed task's page, also not to duplicate it", async () => {
    const { w, task, id, state } = await plan()
    await setArchived(w.ctx, task, true)
    const { locked, revision } = await state()
    expect(locked).toContain("This task is closed")
    const copy = { action: "copy", name: "my-variation", expected: revision }
    const done = await artifactWorkspaceWrite(w.ctx, "task", id, FILE, copy)
    expect(done.ok ? "copied" : done.error.message).toContain("This task is closed")
  })

  test("the page's name: not renamed, deleted or given to another artifact", async () => {
    const { w, task, id, state } = await plan()
    const { revision } = await state()
    const change = async (file: string, body: Record<string, unknown>) => {
      const done = await artifactWorkspaceWrite(w.ctx, "task", id, file, body)
      return done.ok ? "done" : done.error.message
    }
    const own = { expected: revision }
    expect(await change(FILE, { action: "rename", name: "other", ...own })).toContain("its stop")
    expect(await change(FILE, { action: "deleteDraft", ...own })).toContain("its stop")
    expect(await change(FILE, { action: "copy", name: "page-verify", ...own })).toContain(
      "name of a stop's page",
    )
    expect(await change(FILE, { action: "copy", name: "page-layout", ...own })).toBe("done")
    const verify = "artifacts/page-verify.html"
    expect(await change(verify, { action: "write", html: PAGE, expected: "0" })).toContain(
      "artifact new page-verify",
    )
    expect(await Bun.file(join(task.dir, verify)).exists()).toBe(false)
  })

  test("recorded pictures and the proof, also in the source", async () => {
    const { w, id, state } = await plan()
    const { units, revision } = await state()
    expect(units.map((unit) => unit.text)).toEqual([
      "Bill what they use",
      "Every billable request & more.",
    ])
    const save = (html: string) =>
      artifactWorkspaceWrite(w.ctx, "task", id, FILE, { action: "write", html, expected: revision })
    const swapped = await save(PAGE.replace("evidence/a.png", "evidence/b.png"))
    expect(swapped.ok ? "" : swapped.error.message).toContain("come from the records")
    expect((await save(PAGE.replace("Bill", "Charge"))).ok).toBe(true)
  })
})

test("saving the source and restoring a version undo on the page and are told with the rest", async () => {
  const { w, id, state, edit, disk } = await plan()
  const { revision } = await state()
  const html = PAGE.replace("Bill what they use", "Charge for use")
  unwrap(
    await artifactWorkspaceWrite(w.ctx, "task", id, FILE, {
      action: "write",
      html,
      expected: revision,
    }),
  )
  const saved = await state()
  expect(saved.changes).toEqual([
    { under: "Bill what they use", before: "Bill what they use", after: "Charge for use" },
  ])
  const history = unwrap(await artifactWorkspaceRead(w.ctx, "task", id, FILE, "history")) as {
    revisions: { id: string; revision: string }[]
  }
  const first = history.revisions.find((each) => each.revision === revision)
  unwrap(
    await artifactWorkspaceWrite(w.ctx, "task", id, FILE, {
      action: "restore",
      id: first?.id,
      expected: saved.revision,
    }),
  )
  expect(await disk()).toBe(PAGE)
  expect((await state()).changes).toEqual([])
  await edit({ kind: "undo" })
  expect(await disk()).toBe(html)
})

test("a hand edit of a result older than the code leaves it older than the code", async () => {
  const w = await world()
  const { task, id } = await planned(w)
  const verify = unwrap(await advance(w.ctx, await approve(w, task.slug), "tasks_complete"))
  await patchReadme(w.ctx, verify, { base: await w.git("rev-parse", "HEAD") })
  await writeFile(join(w.cwd, "app.ts"), "export const one = 2\n")
  await draw(verify, "verify", PAGE)
  const stop = await finalStop(w.ctx, verify)
  if (stop === null) throw new Error("No final stop")
  await stampStopPage(w.ctx, verify, stop)
  await writeFile(join(w.cwd, "app.ts"), "export const one = 3\n")
  const older = async () => (await viewOf(w.ctx, verify, "verify")).page?.older
  expect(await older()).toEqual(["app.ts"])
  const where = { scope: "task" as const, id, file: "artifacts/page-verify.html" }
  const was = "Bill what they use"
  unwrap(await editPage(w.ctx, where, { kind: "text", unit: "text-1", was, runs: ["Billed"] }))
  expect(await older()).toEqual(["app.ts"])
})

test("a comment keeps the words selected and every place it was made on", async () => {
  const { w, task, id } = await plan()
  unwrap(await open(w.ctx, await w.load(task.slug), "01-plan.md"))
  const { comment } = unwrap(
    await postArtifactComment(w.ctx, "task", id, FILE, {
      remark: "Say it once",
      spot: {
        x: 10,
        y: 20,
        kind: "text",
        section: "Billing",
        quote: "billable request",
        places: [{ x: 1, y: 2, target: { tag: "h1", text: "Bill what they use" } }, { x: "no" }],
      },
    }),
  )
  expect(comment.quote).toBe("billable request")
  expect(comment.spot).toMatchObject({ kind: "text", quote: "billable request" })
  expect(comment.spot?.places).toEqual([
    { x: 1, y: 2, target: { tag: "h1", text: "Bill what they use" } },
  ])
  const now = await w.load(task.slug)
  expect((await listedComments(w.ctx, now)).map((each) => each.id)).toEqual([comment.id])
  expect(await roundFeedback(w.ctx, now)).toContain(
    `(on "Billing": "billable request" and "Bill what they use"): Say it once`,
  )
})
