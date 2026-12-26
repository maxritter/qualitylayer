// Designs stored before the rename: read as artifacts from their old folders, never written there.
// The next save goes to the artifact folder, and where both hold the name the new one wins.

import { describe, expect, test } from "bun:test"
import { artifactMeta } from "../../src/core/artifact/format.ts"
import { parseArtifactReference } from "../../src/core/artifact/reference.ts"
import {
  type ArtifactHome,
  artifactsInPlan,
  findArtifact,
  listArtifacts,
} from "../../src/core/artifact/store.ts"
import {
  mutateArtifact,
  readArtifactSource,
  sourceRevision,
} from "../../src/core/artifact/workspace.ts"
import { parseMarkers } from "../../src/core/docs/markers.ts"
import { readComments } from "../../src/core/gate/comments.ts"
import { memCtx } from "../helpers/memCtx.ts"

const task: ArtifactHome = {
  scope: "task",
  dir: "/repo/docs/plans/t",
  runtimeDir: "/fake-home/test/.qualitylayer/projects/p/tasks/t",
}
const project: ArtifactHome = { scope: "project", root: "/repo", repoId: "p" }
const page = (title: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`

describe("a design stored in an old folder", () => {
  test("lists as an artifact, and the next save goes to the artifact folder with its comments", async () => {
    const { ctx, fs } = memCtx()
    await fs.writeFile("/repo/docs/plans/t/design/old.html", page("Old"))
    await fs.writeFile(
      "/fake-home/test/.qualitylayer/projects/p/tasks/t/comments.json",
      JSON.stringify([{ id: "a", doc: "design/old.html", quote: "", remark: "x", created: 1 }]),
    )

    const before = await listArtifacts(ctx, task, { comments: await readComments(ctx, task) })
    expect(before.map((a) => [a.file, a.name, a.title, a.comments])).toEqual([
      ["design/old.html", "old", "Old", 1],
    ])
    expect((await findArtifact(ctx, task, "old"))?.file).toBe("design/old.html")

    const source = await readArtifactSource(ctx, task, "design/old.html")
    if (!source.ok) throw new Error(source.error.message)
    const saved = await mutateArtifact(ctx, task, "design/old.html", {
      action: "write",
      html: page("Old, edited"),
      expected: source.data.revision,
    })
    expect(saved).toMatchObject({ ok: true, data: { file: "artifacts/old.html" } })
    expect(artifactMeta(await fs.readFile("/repo/docs/plans/t/artifacts/old.html")).title).toBe(
      "Old, edited",
    )
    // The old file is as it was; nothing moved or was deleted.
    expect(artifactMeta(await fs.readFile("/repo/docs/plans/t/design/old.html")).title).toBe("Old")

    const after = await listArtifacts(ctx, task, { comments: await readComments(ctx, task) })
    expect(after.map((a) => [a.file, a.title, a.comments])).toEqual([
      ["artifacts/old.html", "Old, edited", 1],
    ])
    expect((await readComments(ctx, task)).map((c) => c.doc)).toEqual(["artifacts/old.html"])
  })

  test("a change made on an older read of it moves nothing and touches no other page", async () => {
    const old = "/repo/docs/plans/t/design/a.html"
    const current = "/repo/docs/plans/t/artifacts/a.html"
    const comments = JSON.stringify([
      { id: "a", doc: "design/a.html", quote: "", remark: "x", created: 1 },
    ])
    const changes = [
      { action: "delete" as const },
      { action: "rename" as const, name: "b" },
      { action: "copy" as const, name: "b" },
      { action: "metadata" as const, title: "Mine" },
      { action: "write" as const, html: page("Mine") },
      { action: "deleteDraft" as const },
    ]
    for (const other of [page("Read"), null])
      for (const change of changes) {
        const { ctx, fs } = memCtx()
        await fs.writeFile(old, page("Newer"))
        if (other !== null) await fs.writeFile(current, other)
        await fs.writeFile(`${task.runtimeDir}/comments.json`, comments)
        const expected = sourceRevision(page("Read"))
        const done = await mutateArtifact(ctx, task, "design/a.html", { ...change, expected })
        expect(done, change.action).toMatchObject({ ok: false })
        if (!done.ok) expect(done.error.message).toContain("changed since it was read")
        expect(await fs.readFile(old)).toBe(page("Newer"))
        expect(await fs.readFile(current).catch(() => null)).toBe(other)
        expect((await readComments(ctx, task)).map((c) => c.doc)).toEqual(["design/a.html"])
      }
  })

  test("a Plan marker that names a page stored in the old folder marks it as in the Plan", async () => {
    const { ctx, fs } = memCtx()
    await fs.writeFile("/repo/docs/plans/t/design/settings.html", page("Settings"))
    const plan = "<!-- ql:artifact settings -->\nSettings\n<!-- /ql:artifact -->\n"
    const listed = await listArtifacts(ctx, task, { comments: [], plan })
    expect(listed.map((a) => [a.file, a.inPlan ?? false])).toEqual([["design/settings.html", true]])
  })

  test("a project's docs/designs lists too, and a name in both folders lists once, the new one", async () => {
    const { ctx, fs } = memCtx()
    await fs.writeFile("/repo/docs/designs/board.html", page("Board, old"))
    await fs.writeFile("/repo/docs/designs/both.html", page("Both, old"))
    await fs.writeFile("/repo/docs/artifacts/both.html", page("Both, new"))
    // The list is newest first, and by name among files of one age. The writes land in one millisecond
    // on a quick machine and in three on a slow one, so the age is set rather than left to the clock.
    for (const file of ["designs/board", "designs/both", "artifacts/both"])
      fs.mtimes.set(`/repo/docs/${file}.html`, 1_000)
    const listed = await listArtifacts(ctx, project, { comments: [] })
    expect(listed.map((a) => [a.file, a.title])).toEqual([
      ["docs/designs/board.html", "Board, old"],
      ["docs/artifacts/both.html", "Both, new"],
    ])
  })

  test("a Plan still shows a design stored under design/", () => {
    const plan = ["## Interface", "", "```artifact", "design/flow.html", "```"].join("\n")
    expect(parseMarkers(plan).problems).toEqual([])
    expect([...artifactsInPlan(plan)]).toEqual(["design/flow.html"])
    expect(parseArtifactReference("design/two/index.html")).toMatchObject({
      file: "design/two/index.html",
      scope: "task",
    })
  })
})
