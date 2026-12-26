import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { appendFile, rename, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { keyOf } from "../../src/core/task/binding.ts"
import { outsideConversationResponse } from "../../src/server/conversation.ts"
import {
  outsideStreamInterest,
  prepareOutsideConversationWatch,
} from "../../src/server/outside-conversation-watch.ts"
import { LIVE_EVENT_MS } from "../../src/server/watch.ts"
import { outsideFixture } from "../helpers/outsideConversation.ts"

const question = (id: string) =>
  `${JSON.stringify({
    type: "response_item",
    payload: {
      type: "function_call",
      call_id: id,
      name: "request_user_input",
      arguments: JSON.stringify({
        questions: [
          {
            id: "q1",
            header: "Colour",
            question: "Which colour?",
            options: [{ label: "Amber" }, { label: "Other" }],
          },
        ],
      }),
    },
  })}\n`
// The watch coalesces events for LIVE_EVENT_MS times the pace factor; a tenth of the live pace keeps the
// same code path and the same ordering of "quiet" and "signalled" while the waits shrink to a tenth.
const PACE = { factor: 0.1 }
const COALESCE_MS = LIVE_EVENT_MS * PACE.factor
async function until(check: () => boolean) {
  const deadline = Date.now() + LIVE_EVENT_MS + 2000
  while (!check() && Date.now() < deadline) await Bun.sleep(10)
  expect(check()).toBe(true)
}

test("outside stream accepts only a bounded task and expected native session pair", () => {
  expect(outsideStreamInterest(new URL("http://localhost/stream"))).toBeNull()
  expect(
    outsideStreamInterest(
      new URL("http://localhost/stream?outsideTask=repo~chat&expectedSession=native-1"),
    ),
  ).toEqual({ task: "repo~chat", session: "native-1" })
  for (const query of [
    "token=secret",
    "outsideTask=repo~chat",
    "outsideTask=repo~chat&expectedSession=native&path=/private",
    "outsideTask=repo~chat&outsideTask=repo~other&expectedSession=native",
    "outsideTask=repo~../chat&expectedSession=native",
    "outsideTask=repo~chat&expectedSession=../native",
  ])
    expect(outsideStreamInterest(new URL(`http://localhost/stream?${query}`))).toBe(false)
})

test("exact outside record append signals a new read, sibling stays quiet, replacement works and close stops", async () => {
  const f = await outsideFixture()
  let stop = () => {}
  try {
    const read = async () =>
      (
        await outsideConversationResponse(
          f.repo.ctx,
          f.interest.task,
          new Request("http://localhost/outside"),
          false,
        )
      ).json()
    expect((await read()).snapshot.question).toBeNull()
    const prepared = await prepareOutsideConversationWatch(f.repo.ctx, f.interest, PACE)
    expect(prepared).not.toBeNull()
    if (!prepared) throw new Error("The fixture record did not resolve")
    let changed = 0
    stop = prepared.start(
      () => {
        changed++
      },
      () => {
        throw new Error("The exact record watch failed")
      },
    )
    await writeFile(join(f.path, "../other-session.jsonl"), question("foreign"))
    await Bun.sleep(COALESCE_MS + 150)
    expect(changed).toBe(0)
    await appendFile(f.path, question("question-one"))
    await appendFile(f.path, "\n")
    await until(() => changed === 1)
    expect((await read()).snapshot.question).toMatchObject({
      id: "question-one",
      answerable: false,
    })
    await writeFile(`${f.path}.replacement`, f.initial + question("question-two"))
    await rename(`${f.path}.replacement`, f.path)
    await until(() => changed === 2)
    expect((await read()).snapshot.question).toMatchObject({
      id: "question-two",
      answerable: false,
    })
    stop()
    stop()
    await appendFile(f.path, question("after-close"))
    await Bun.sleep(COALESCE_MS + 150)
    expect(changed).toBe(2)
    expect(
      await prepareOutsideConversationWatch(
        f.repo.ctx,
        { ...f.interest, session: "foreign" },
        PACE,
      ),
    ).toBeNull()
    expect(
      await prepareOutsideConversationWatch(
        f.repo.ctx,
        { ...f.interest, task: "unknown~task" },
        PACE,
      ),
    ).toBeNull()
  } finally {
    stop()
    await f.w.cleanup()
  }
})

test("changed native binding emits once for fresh task data and releases the old record", async () => {
  const f = await outsideFixture()
  let stop = () => {}
  try {
    const prepared = await prepareOutsideConversationWatch(f.repo.ctx, f.interest, PACE)
    if (!prepared) throw new Error("The fixture record did not resolve")
    let changed = 0
    stop = prepared.start(
      () => {
        changed++
      },
      () => {
        throw new Error("The exact record watch failed")
      },
    )
    await f.repo.ctx.fs.atomicWrite(
      join(f.live, "owner.json"),
      JSON.stringify({ key: keyOf("new-session"), at: Date.now() }),
    )
    await appendFile(f.path, question("old-record"))
    await until(() => changed === 1)
    await appendFile(f.path, question("old-record-again"))
    await Bun.sleep(COALESCE_MS + 150)
    expect(changed).toBe(1)
  } finally {
    stop()
    await f.w.cleanup()
  }
})

test("a lost watch folder fails once so the existing stream can reconnect, with no orphan timer", async () => {
  const f = await outsideFixture()
  let stop = () => {}
  try {
    const prepared = await prepareOutsideConversationWatch(f.repo.ctx, f.interest, PACE)
    if (!prepared) throw new Error("The fixture record did not resolve")
    await rename(dirname(f.path), `${dirname(f.path)}-moved`)
    let failed = 0
    let changed = 0
    stop = prepared.start(
      () => {
        changed++
      },
      () => {
        failed++
      },
    )
    expect(failed).toBe(1)
    expect(changed).toBe(0)
    stop()
    stop()
    expect(failed).toBe(1)
  } finally {
    stop()
    await f.w.cleanup()
  }
})

test("an exact OpenCode database binding keeps ordinary task events without a file watch", async () => {
  const f = await outsideFixture()
  try {
    const path = join(f.w.root, "home/.local/share/opencode/opencode.db")
    await f.repo.ctx.fs.mkdir(dirname(path))
    const db = new Database(path)
    db.close()
    await f.repo.ctx.fs.atomicWrite(
      join(f.live, f.key, "process.json"),
      JSON.stringify({ ...f.process, agent: "opencode", transcript: path }),
    )

    expect(await prepareOutsideConversationWatch(f.repo.ctx, f.interest, PACE)).toBeUndefined()
    expect(
      await prepareOutsideConversationWatch(
        f.repo.ctx,
        { ...f.interest, session: "wrong-session" },
        PACE,
      ),
    ).toBeNull()
  } finally {
    await f.w.cleanup()
  }
})
