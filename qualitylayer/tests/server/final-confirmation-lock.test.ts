import { expect, test } from "bun:test"
import { join } from "node:path"
import { readAttestations } from "../../src/core/attestations.ts"
import { take } from "../../src/core/gate/comments.ts"
import { open, readGate } from "../../src/core/gate/gate.ts"
import { attachmentDir } from "../../src/core/interaction-docs/attachments.ts"
import { flattenItems } from "../../src/core/items.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { sayInReview } from "../../src/core/review/threads.ts"
import { readShipRecord } from "../../src/core/ship/choice.ts"
import { takeTeam } from "../../src/core/team/comments.ts"
import type { TaskDetail } from "../../src/server/api.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { displayedGate } from "../helpers/gateSnapshot.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

const PORT = 41997
const TOKEN = "confirmation-fixture-token"
const BASE = `http://127.0.0.1:${PORT}`
const CONFIRM = "verify:confirm:done:2"

/** A Done means point with its one step, in the Plan's form. */
const point = (n: number, heading: string, how: string, action: string, expected: string) =>
  `### ${n}. ${heading}\n\n${how}\n\n| Step | Action | Expected |\n|---|---|---|\n| A${n} | ${action} | ${expected} |\n`

async function reviewing(twoConfirmations = false) {
  // The version on the built binary, and points only the owner can confirm.
  const doneMeans = [
    "Runs as: a script on the built binary\n",
    point(
      1,
      "The binary prints its version.",
      "`app --version` prints the semantic version from package.json and exits 0.",
      "Run the built binary with `--version`",
      "it prints exactly the version in package.json and exits 0",
    ),
    point(
      2,
      "A live call gives 7 days.",
      "The trial service answers one live call; only its owner can make it.",
      "The owner makes one live call to the trial service",
      "it answers with 7 days",
    ),
    ...(twoConfirmations
      ? [
          point(
            3,
            "The owner sees the new screen.",
            "The owner opens the native App.",
            "The owner opens the native App",
            "the new screen shows",
          ),
        ]
      : []),
  ].join("\n")
  const f = await verifyFixture(undefined, { doneMeans })
  const assignment = await f.judge(true, false)
  if (!assignment.ok) throw new Error(assignment.error.message)
  const path = String(assignment.data.record_in)
  await f.ctx.fs.writeFile(
    path,
    (await f.ctx.fs.readFile(path)).replace(
      "- [PASS] done 1:",
      "- [USER] done 2: one live call to the trial service; only its owner can make it\n" +
        (twoConfirmations
          ? "- [USER] done 3: the owner must open the native App\n- [USER] acceptance A3: the owner must open the native App\n"
          : "") +
        "- [PASS] done 1:",
    ),
  )
  // The judgement is handed in: it passed, so the change is the person's to review.
  expect((await verifyVerbCmd(f.ctx, "judge")).ok).toBe(true)
  const task = await f.reload()
  expect(task.stage).toBe("verify")
  await writeAgentVerify(f)
  const opened = await open(f.ctx, task, "final")
  if (!opened.ok) throw new Error(opened.error.message)
  await f.ctx.fs.writeFile(
    join(f.ctx.home, "projects", task.repoId, "project.json"),
    JSON.stringify({ id: task.repoId, paths: [task.repoRoot], name: "fixture" }),
  )
  const handle = signedIn(
    createHandler(admitted(f.ctx), { port: PORT, token: TOKEN }, new Hub()),
    TOKEN,
  )
  const id = encodeURIComponent(`${task.repoId}~${task.slug}`)
  const call = (path: string, method = "GET", body?: unknown) =>
    handle(
      new Request(`${BASE}${path}`, {
        method,
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
    )
  const route = `/api/tasks/${id}`
  const detail = async () => {
    const response = await call(route)
    expect(response.status).toBe(200)
    return ((await response.json()) as { task: TaskDetail }).task
  }
  const approve = async () =>
    call(`${route}/gate`, "POST", {
      decision: "approved",
      ship: "only",
      ...displayedGate(await detail()),
    })
  const save = async (kind: "confirm" | "record", remark = "") => {
    const item = flattenItems((await detail()).items ?? []).find((item) => item.id === CONFIRM)
    if (!item) throw new Error("missing confirmation")
    return call(`${route}/comments`, "PUT", {
      doc: "final",
      comments: [{ item: CONFIRM, kind, remark, seen: item.digest }],
    })
  }
  return { ...f, task, opened: opened.data, call, route, detail, approve, save }
}

test("human-only evidence is unverified support for one final approval, never a required questionnaire", async () => {
  const f = await reviewing(true)
  expect(f.opened.chat_review).toHaveLength(1)
  expect(f.opened.chat_review[0]?.item).toBeUndefined()
  expect((await f.detail()).gate?.locked).toBeNull()
  const listed = await f.call("/api/tasks")
  const rows = (await listed.json()) as { tasks: TaskDetail[] }
  expect(rows.tasks[0]?.gate?.locked).toBeNull()
  const approved = await f.approve()
  expect(approved.status, await approved.clone().text()).toBe(200)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
  expect(await readAttestations(f.ctx, f.task)).toEqual([])
  expect((await f.reload()).stage).toBe("shipped")
})

for (const seen of ["current", "stale", "absent"] as const)
  test(`a saved ${seen} confirmation draft is a note, never a manufactured attestation`, async () => {
    const f = await reviewing()
    const item = flattenItems((await f.detail()).items ?? []).find((row) => row.id === CONFIRM)
    expect(item).toBeDefined()
    expect(
      (
        await f.call(`${f.route}/comments`, "PUT", {
          doc: "final",
          comments: [
            {
              item: CONFIRM,
              kind: "confirm",
              remark: "A saved legacy draft",
              ...(seen === "absent"
                ? {}
                : { seen: seen === "stale" ? "older-item" : item?.digest }),
            },
          ],
        })
      ).status,
    ).toBe(200)
    expect((await f.detail()).gate?.locked).toBeNull()
    expect((await f.approve()).status).toBe(200)
    expect(await readAttestations(f.ctx, f.task)).toEqual([])
    expect(
      flattenItems((await f.detail()).items ?? []).find((row) => row.id === CONFIRM)?.state,
    ).toBe("open")
  })

test("answer-in-words remains feedback when the owner explicitly approves", async () => {
  const f = await reviewing()
  expect((await f.save("record", "I called it, 7 days left")).status).toBe(200)
  const sent = await f.approve()
  expect(sent.status, await sent.clone().text()).toBe(200)
  expect(((await sent.json()) as { decision: string }).decision).toBe("approved")
  expect(await readAttestations(f.ctx, f.task)).toEqual([])
  expect((await f.reload()).stage).toBe("shipped")
})

test("after the approved basis changed, the approval saves and the old confirmation is not recorded as proof", async () => {
  const f = await reviewing()
  expect((await f.save("confirm")).status).toBe(200)
  const path = join(f.task.dir, "01-plan.md")
  await f.ctx.fs.writeFile(
    path,
    (await f.ctx.fs.readFile(path)).replace(
      "A live call gives 7 days.",
      "The new contract requires a different live call.",
    ),
  )
  // The person's approval always saves (Max, 10 November 2026); what they confirmed against the
  // old text is still not turned into an attestation of the new one.
  expect((await f.approve()).status).toBe(200)
  expect(await readAttestations(f.ctx, f.task)).toEqual([])
})

test("a stopped review pointer is not a prerequisite for final approval", async () => {
  const f = await reviewing()
  await f.ctx.fs.atomicWrite(
    join(f.task.runtimeDir, "gate.json"),
    JSON.stringify({ ...(await readGate(f.ctx, f.task)), waitsFor: "verify" }),
  )
  expect((await f.detail()).gate?.locked).toBeNull()
  expect((await f.approve()).status).toBe(200)
  expect(await readAttestations(f.ctx, f.task)).toEqual([])
})

// The approval always saves and closes (Max, 10 November 2026). This test asserted that the
// pull-request choice was refused with the gate left pending; the open thread holds the pull
// request only, which is recorded as not opened with its reason.
test("a team thread remains support for approval, but still holds an explicit pull-request action", async () => {
  for (const ship of ["only", "pull-request"] as const) {
    const f = await reviewing()
    expect(
      (
        await sayInReview(f.ctx, f.task, {
          t: "thread",
          anchor: { kind: "doneMeans", id: "1" },
          text: "Check the account behavior",
        })
      ).ok,
    ).toBe(true)
    const view = await f.detail()
    expect(view.gate?.locked).toBeNull()
    const response = await f.call(`${f.route}/gate`, "POST", {
      decision: "approved",
      ship,
      ...displayedGate(view),
    })
    expect(response.status).toBe(200)
    expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
    expect((await readGate(f.ctx, f.task))?.settled).toBe(true)
    if (ship === "pull-request") {
      const held = await readShipRecord(f.ctx, f.task)
      expect(held).toMatchObject({ choice: "pull-request", state: "failed" })
      expect(held?.error).toContain("Opening a pull request waits for: 1 open thread")
      expect(((await response.json()) as { prError?: string }).prError).toContain("1 open thread")
    }
  }
})

test("a required teammate ask left in an old task folder does not lock the owner's final approval", async () => {
  const f = await reviewing()
  const ask = {
    t: "ask",
    id: "fixture-event",
    ask: "fixture-ask",
    by: { name: "Fixture owner", email: "owner@example.test" },
    to: { name: "Fixture teammate", email: "member@example.test" },
    at: f.ctx.clock.now(),
    src: "me",
    anchor: { kind: "gate", stage: "final" },
    need: "required",
    gate: "final",
    q: "Check the account",
  }
  await f.ctx.fs.writeFile(join(f.task.runtimeDir, "asks.json"), JSON.stringify([ask]))
  expect((await f.detail()).gate?.locked).toBeNull()
  expect((await f.approve()).status).toBe(200)
  expect(await readAttestations(f.ctx, f.task)).toEqual([])
})

test("an open task from before the update shows its reviewers' comments and saved files, lets the person approve, and hands both to the agent", async () => {
  const f = await reviewing()
  const { runtimeDir } = f.task
  const answer = { name: "steps.txt", type: "text/plain" as const, size: 9 }
  const path = join(attachmentDir(f.task, "c1-old"), answer.name)
  await f.ctx.fs.mkdir(attachmentDir(f.task, "c1-old"))
  await f.ctx.fs.writeFile(path, "try again")
  const reply = { id: "r1", author: { name: "You", email: "" }, text: "Yes", at: 3, via: "app" }
  const said = { doc: "03-verify.md", quote: "", created: 1 }
  const reviewers = [
    { ...said, id: "team-1", source: "team", author: "Ben", remark: "Fine by me" },
    { ...said, id: "link-2", source: "link", author: "Guest", remark: "Is it fast?" },
  ]
  await f.ctx.fs.writeFile(
    join(runtimeDir, "comments.json"),
    JSON.stringify([
      { ...said, id: "c1-old", remark: "See my steps", files: [{ ...answer, path }] },
      { ...reviewers[0], verdict: "approve", teamReplies: [reply], delivered: true },
      { ...reviewers[1], verdict: "changes", delivered: true },
    ]),
  )
  await f.ctx.fs.writeFile(
    join(runtimeDir, "team-comments.json"),
    JSON.stringify([{ ...reviewers[0], id: "team-9", remote_id: "9", remark: "One more" }]),
  )

  const view = await f.detail()
  expect(view.comments.map((c) => [c.id, c.author, c.remark])).toEqual([
    ["c1-old", undefined, "See my steps"],
    ["team-1", "Ben", "Fine by me"],
    ["link-2", "Guest", "Is it fast?"],
    ["team-9", "Ben", "One more"],
  ])
  const threads = await f.call(`${f.route}/interaction/docs/threads`)
  expect(JSON.stringify(await threads.json())).toContain('"text":"Yes"')
  expect(view.comments[0]?.files).toEqual([{ ...answer, path }])

  expect(view.gate?.locked).toBeNull()
  expect((await f.approve()).status).toBe(200)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
  const heard = await take(f.ctx, f.task)
  expect(heard.find((c) => c.id === "c1-old")?.files?.[0]?.path).toBe(path)
  expect((await takeTeam(f.ctx, f.task)).map((c) => c.id)).toEqual(["team-9"])
})
