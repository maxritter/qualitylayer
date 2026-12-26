import { afterEach, beforeAll, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { reachPlanGate } from "../cli/build-session.ts"
import { admitted } from "../helpers/admission.ts"
import { present } from "../helpers/present"
import { planWithDoneMeans, writePlanBody } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
beforeAll(ensureBuilt)
afterEach(() => repo?.cleanup())
test("bulk agreement rejects all stale points and keeps an existing change request", async () => {
  repo = await tmpRepo()
  const started = await repo.run(["task", "start", "guarded bulk agreements"])
  await writePlanBody(
    repo.repo,
    String(started.json.task),
    planWithDoneMeans(["Outcome one", "Outcome two", "Outcome three"]),
  )
  const base = "http://127.0.0.1:41978"
  const handle = signedIn(
    createHandler(
      admitted(realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })),
      { port: 41978, token: "bulk-test" },
      new Hub(),
    ),
    "bulk-test",
  )
  const request = (path: string, body?: unknown) =>
    handle(
      new Request(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { host: "127.0.0.1:41978", origin: base, "x-qualitylayer-token": "bulk-test" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
  const id = (await (await request("/api/tasks")).json()).tasks[0].id
  const path = `/api/tasks/${encodeURIComponent(id ?? "")}/interaction`
  const read = async () =>
    (await (await request(path)).json()).interaction.turn.items.flatMap(
      (item: import("../../src/core/items.ts").Item) => item.children ?? [item],
    ) as import("../../src/core/items.ts").Item[]
  const points = (await read()).filter((item) => item.kind === "done")
  const first = points[0],
    second = points[1],
    third = points[2]
  if (!first || !second || !third) throw new Error("missing fixture points")
  const stale = await request(`${path}/turn/items`, {
    items: [
      { item: first.id, seen: first.digest },
      { item: second.id, seen: "old" },
    ],
    answer: { kind: "agree" },
  })
  expect(stale.status).toBe(400)
  expect((await stale.json()).error.stale).toEqual([second.id])
  expect(
    (await read()).filter((item) => item.kind === "done").every((item) => item.state === "open"),
  ).toBe(true)
  expect(
    (
      await request(`${path}/turn/item`, {
        item: second.id,
        seen: second.digest,
        answer: { kind: "change", note: "Keep this correction" },
      })
    ).status,
  ).toBe(200)
  expect(
    (
      await request(`${path}/turn/items`, {
        items: points.map((item) => ({ item: item.id, seen: item.digest })),
        answer: { kind: "agree" },
      })
    ).status,
  ).toBe(200)
  const answered = (await read()).filter((item) => item.kind === "done")
  expect(answered.find((item) => item.id === first.id)?.answer?.kind).toBe("agree")
  expect(answered.find((item) => item.id === third.id)?.answer?.kind).toBe("agree")
  expect(answered.find((item) => item.id === second.id)?.answer).toMatchObject({
    kind: "change",
    note: "Keep this correction",
  })
})
test("Undo reopens a Plan decision even when its agreement was already picked up", async () => {
  repo = await tmpRepo()
  const trace = { taskSlug: (await reachPlanGate(repo, "add a --version flag")).slug }
  const base = "http://127.0.0.1:41978"
  const handle = signedIn(
    createHandler(
      admitted(realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })),
      { port: 41978, token: "undo-test" },
      new Hub(),
    ),
    "undo-test",
  )
  const request = (path: string, body?: unknown) =>
    handle(
      new Request(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { host: "127.0.0.1:41978", origin: base, "x-qualitylayer-token": "undo-test" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
  const id = ((await (await request("/api/tasks")).json()) as { tasks: { id: string }[] }).tasks[0]
    ?.id
  const path = `/api/tasks/${encodeURIComponent(id ?? "")}/interaction`
  const read = async () =>
    (await (await request(path)).json()).interaction.turn
      .items as import("../../src/core/items.ts").Item[]
  const point = present(
    (await read()).find((i) => i.id === "plan:decision:d1"),
    "the point",
  )
  expect(
    (
      await request(`${path}/turn/item`, {
        item: point.id,
        seen: point.digest,
        answer: { kind: "agree" },
      })
    ).status,
  ).toBe(200)
  expect(
    (await repo.run(["question", "poll", "--task", trace.taskSlug])).json.item_answers,
  ).toMatchObject([{ item: point.id, kind: "agree" }])
  expect(
    (await request(`${path}/turn/item`, { item: point.id, seen: point.digest, answer: null }))
      .status,
  ).toBe(200)
  expect((await read()).find((i) => i.id === point.id)?.state).toBe("open")
  expect(
    (await repo.run(["question", "poll", "--task", trace.taskSlug])).json.item_answers,
  ).toMatchObject([{ item: point.id, kind: "revisit" }])
  expect((await read()).find((i) => i.id === point.id)?.state).toBe("open")
})
test("real CLI publishes a nonblocking batch and polls each App answer, then records an honest reply", async () => {
  repo = await tmpRepo()
  await repo.run(["task", "start", "batched user answers"])
  const batch = {
    id: "b1",
    questions: [1, 2].map((n) => ({
      id: `q${n}`,
      question: `Point ${n}?`,
      choices: ["Yes", "No"],
      recommended: 0,
      points: [n],
    })),
  }
  expect((await repo.run(["question", "ask", "--batch", JSON.stringify(batch)])).json.ok).toBe(true)
  // Independent agent work succeeds with both questions open.
  expect(await repo.git(["status", "--porcelain"])).toBeString()
  const base = "http://127.0.0.1:41978"
  const handle = signedIn(
    createHandler(
      admitted(realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })),
      { port: 41978, token: "turn-test" },
      new Hub(),
    ),
    "turn-test",
  )
  const request = (path: string, body?: unknown) =>
    handle(
      new Request(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { host: "127.0.0.1:41978", origin: base, "x-qualitylayer-token": "turn-test" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
  const tasks = (await (await request("/api/tasks")).json()) as { tasks: { id: string }[] }
  const path = `/api/tasks/${encodeURIComponent(tasks.tasks[0]?.id ?? "")}/interaction/turn`
  expect((await request(`${path}/answer`, { batch: "stale", id: "q2", choice: 1 })).status).toBe(
    400,
  )
  expect((await request(`${path}/answer`, { batch: "b1", id: "q2", choice: 1 })).status).toBe(200)
  const poll = await repo.run(["question", "poll", "--batch", "b1"])
  expect(poll.json.answered_meanwhile).toMatchObject([{ id: "q2", choice: "No" }])
  expect((await repo.run(["question", "poll"])).json.answered_meanwhile).toBeUndefined()
  expect(
    (await repo.run(["question", "reply", "q2", "--text", "Updated Done means 2 to exclude it."]))
      .json.ok,
  ).toBe(true)
  const receipts = (await (await request(`${path}/receipts`)).json()) as { receipts: unknown[] }
  expect(receipts.receipts).toMatchObject([
    { state: "acted", reply: "Updated Done means 2 to exclude it." },
  ])
  expect((await request(`${path}/answer`, { batch: "b1", id: "q1", unsure: true })).status).toBe(
    200,
  )
  // `next` only reads; the poll is what hears an answer given meanwhile.
  expect((await repo.run(["question", "poll"])).json.answered_meanwhile).toMatchObject([
    { id: "q1", status: "unsure" },
  ])
})

test("per-point agreement is enabled on real core items and stale wording is refused", async () => {
  repo = await tmpRepo()
  const started = await repo.run(["task", "start", "per-point agreements"])
  await writePlanBody(repo.repo, String(started.json.task))
  const base = "http://127.0.0.1:41978"
  const handle = signedIn(
    createHandler(
      admitted(realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })),
      { port: 41978, token: "turn-test" },
      new Hub(),
    ),
    "turn-test",
  )
  const request = (path: string, body?: unknown) =>
    handle(
      new Request(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { host: "127.0.0.1:41978", origin: base, "x-qualitylayer-token": "turn-test" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
  const tasks = (await (await request("/api/tasks")).json()) as { tasks: { id: string }[] }
  const path = `/api/tasks/${encodeURIComponent(tasks.tasks[0]?.id ?? "")}/interaction`
  const snapshot = (await (await request(path)).json()) as {
    interaction: { turn: { items: import("../../src/core/items.ts").Item[] } }
  }
  const point = snapshot.interaction.turn.items.find((i) => i.kind === "done")?.children?.[0]
  if (!point) throw new Error("no Done means point")
  expect(
    (
      await request(`${path}/turn/item`, {
        item: point.id,
        seen: "stale",
        answer: { kind: "agree" },
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await request(`${path}/turn/item`, {
        item: point.id,
        seen: point.digest,
        answer: { kind: "agree" },
      })
    ).status,
  ).toBe(200)
  const receipt = await repo.run(["question", "poll"])
  expect(receipt.json.item_answers).toMatchObject([{ item: point.id, kind: "agree" }])
})
test("cancel-more ends one member's Tell me more request, keeps every answer, and the single cancel refuses a batch", async () => {
  repo = await tmpRepo()
  await repo.run(["task", "start", "cancel a batch member's request"])
  const batch = {
    id: "b1",
    questions: [1, 2, 3].map((n) => ({
      id: `q${n}`,
      question: `Point ${n}?`,
      choices: ["Yes", "No"],
      recommended: 0,
      points: [n],
    })),
  }
  expect((await repo.run(["question", "ask", "--batch", JSON.stringify(batch)])).json.ok).toBe(true)
  const base = "http://127.0.0.1:41978"
  const handle = signedIn(
    createHandler(
      admitted(realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })),
      { port: 41978, token: "cancel-more-test" },
      new Hub(),
    ),
    "cancel-more-test",
  )
  const request = (path: string, body?: unknown) =>
    handle(
      new Request(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          host: "127.0.0.1:41978",
          origin: base,
          "x-qualitylayer-token": "cancel-more-test",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
  const tasks = (await (await request("/api/tasks")).json()) as { tasks: { id: string }[] }
  const id = encodeURIComponent(tasks.tasks[0]?.id ?? "")
  const path = `/api/tasks/${id}/interaction/turn`
  const members = async () =>
    (
      (await (await request(`${path}/snapshot`)).json()) as {
        turn: { questions: { id: string; more?: { request: string; cancelled?: number } }[] }
      }
    ).turn.questions
  expect((await request(`${path}/answer`, { batch: "b1", id: "q1", choice: 0 })).status).toBe(200)
  for (const q of ["q2", "q3"])
    expect(
      (await request(`${path}/answer`, { batch: "b1", id: q, more: { request: `What is ${q}?` } }))
        .status,
    ).toBe(200)
  // Nothing to cancel on a member without a request, an answered one or a stale batch.
  expect((await request(`${path}/cancel-more`, { batch: "b1", id: "q1" })).status).toBe(400)
  expect((await request(`${path}/cancel-more`, { batch: "stale", id: "q2" })).status).toBe(400)
  expect((await request(`${path}/cancel-more`, { batch: "b1" })).status).toBe(400)
  // The single-question cancel does not take a batch member.
  const single = await request(`/api/tasks/${id}/question/cancel`, {})
  expect(single.status).toBe(400)
  expect(JSON.stringify(await single.json())).toContain("batch")
  expect((await members()).every((q) => q.more?.cancelled === undefined)).toBe(true)

  const cancelled = await request(`${path}/cancel-more`, { batch: "b1", id: "q2" })
  expect(cancelled.status).toBe(200)
  expect(await cancelled.json()).toMatchObject({ ok: true, question: { id: "q2" } })
  const after = await members()
  expect(typeof after.find((q) => q.id === "q2")?.more?.cancelled).toBe("number")
  expect(after.find((q) => q.id === "q3")?.more?.cancelled).toBeUndefined()
  expect(after.find((q) => q.id === "q3")?.more?.request).toBe("What is q3?")
  // q1's answer is kept; the agent hears only the open request.
  const poll = await repo.run(["question", "poll", "--batch", "b1"])
  expect(poll.json.answered_meanwhile).toMatchObject([{ id: "q1" }])
  expect(poll.json.more_requests).toMatchObject([{ id: "q3" }])
  expect((poll.json.more_requests as unknown[]).length).toBe(1)
  // A second cancel is refused.
  expect((await request(`${path}/cancel-more`, { batch: "b1", id: "q2" })).status).toBe(400)
})
