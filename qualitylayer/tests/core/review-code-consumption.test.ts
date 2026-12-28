import { expect, test } from "bun:test"
import { briefCmd } from "../../src/cli/commands/brief.ts"
import { commentsCmd } from "../../src/cli/commands/task.ts"
import { putDrafts, readComments } from "../../src/core/gate/comments.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import { resolveThread } from "../../src/core/interaction-docs/threads.ts"
import { appendEvent, patchReadme } from "../../src/core/task/store.ts"
import { putComments, taskChanges } from "../../src/server/api.ts"
import { lineDraftsAfter } from "../../src/ui/review-workspace/line-drafts.ts"
import { world } from "../helpers/lastingWorld.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

test("a resolved unread code comment never advertises unavailable work; reopening makes that exact comment consumable", async () => {
  const f = await verifyFixture(undefined, { env: { QUALITYLAYER_NO_COCKPIT: "1" } })
  await f.judge(true)
  const task = await f.reload()
  const saved = await putDrafts(f.ctx, task, "final", [
    {
      quote: "src/main.ts:1 version()",
      remark: "Keep this code comment",
      anchor: { file: "src/main.ts", side: "new", line: 1 },
      ask: "change",
    },
  ])
  const comment = saved[0]
  if (!comment) throw new Error("Fixture code comment missing")
  await resolveThread(f.ctx, task, comment.id)
  const next = await briefCmd(f.ctx, ["verify"])
  expect(next.ok).toBe(true)
  if (!next.ok) throw new Error(next.error.message)
  expect(next.data.local_comments).toBeUndefined()
  expect(await commentsCmd(f.ctx, ["take"])).toMatchObject({ ok: true, data: { comments: [] } })
  await resolveThread(f.ctx, task, comment.id, true)
  const reopened = await briefCmd(f.ctx, ["verify"])
  expect(reopened.ok && reopened.data.local_comments).toBe(1)
  expect(await commentsCmd(f.ctx, ["take"])).toMatchObject({
    ok: true,
    data: { comments: [expect.objectContaining({ id: comment.id, remark: comment.remark })] },
  })
  const consumed = await briefCmd(f.ctx, ["verify"])
  expect(consumed.ok && consumed.data.local_comments).toBeUndefined()
})

test("answered and person-only saved records are not advertised as pending agent comments", async () => {
  const f = await verifyFixture(undefined, { env: { QUALITYLAYER_NO_COCKPIT: "1" } })
  await f.judge(true)
  const task = await f.reload()
  await f.ctx.fs.writeFile(
    `${task.runtimeDir}/comments.json`,
    JSON.stringify([
      {
        id: "answered-legacy",
        doc: "final",
        quote: "",
        remark: "Already answered",
        created: 1,
        answer: "Kept",
      },
      {
        id: "human-only",
        doc: "final",
        quote: "",
        remark: "For a person",
        created: 2,
        for: "person",
      },
    ]),
  )
  const next = await briefCmd(f.ctx, ["verify"])
  expect(next.ok).toBe(true)
  if (!next.ok) throw new Error(next.error.message)
  expect(next.data.local_comments).toBeUndefined()
  expect(await commentsCmd(f.ctx, ["take"])).toMatchObject({ ok: true, data: { comments: [] } })
  expect(await readComments(f.ctx, task)).toHaveLength(2)
})

test("the actual code Agent payload reaches its scoped API and CLI consumer", async () => {
  const w = await world()
  try {
    const repo = await w.repo("code-feedback-consumption")
    await repo.write({ "main.txt": "before\n" })
    const base = await repo.commit("base")
    const task = await repo.task("Code feedback")
    await patchReadme(repo.ctx, task, { base, base_ref: "main", stage: "verify" })
    // The judgement passed and stands: the review is the person's.
    await appendEvent(repo.ctx, task, { event: "verify_result", passed: true, iteration: 1 })
    await repo.write({ "main.txt": "after\n" })
    await recordSliceCommit(repo.ctx, task, await repo.commit("own change"))
    const id = `${repo.ref.id}~${task.slug}`
    const changes = await taskChanges(repo.ctx, id)
    if (!changes.ok) throw new Error(changes.error.message)
    const stamp = changes.data.files[0]?.parts?.[0]?.stamp
    if (!stamp) throw new Error("Fixture owned file revision missing")
    const anchor = { file: "main.txt", side: "new" as const, line: 1, stamp }
    const drafts = lineDraftsAfter(
      { comments: [] },
      { add: { anchor, remark: "Please adjust this line", text: "after", ask: "change" } },
    )
    const saved = await putComments(repo.ctx, id, { doc: "final", comments: drafts })
    expect(saved.ok).toBe(true)
    const taken = await commentsCmd(repo.ctx, ["take"])
    expect(taken).toMatchObject({
      ok: true,
      data: {
        comments: [
          expect.objectContaining({ remark: "Please adjust this line", anchor, ask: "change" }),
        ],
      },
    })
  } finally {
    await w.cleanup()
  }
})
