// The review as a log: threads, replies, who approved and who was asked again are all folded
// from what was said, so the author's machine and a teammate's read the same review.

import { describe, expect, test } from "bun:test"
import { shipBlockers } from "../../src/core/review/summary.ts"
import {
  foldReview,
  fromWire,
  type ReviewBody,
  type ReviewEvent,
  readReview,
  sayInReview,
} from "../../src/core/review/threads.ts"
import { settleDecisions } from "../../src/core/review/triage.ts"
import type { Task } from "../../src/core/task/store.ts"
import { readOwn } from "../../src/core/team/own-log.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { asWritten, storeTeamComments } from "../helpers/team-comments.ts"

let counter = 0
const say = (
  by: string,
  body: ReviewBody,
  src: ReviewEvent["src"] = by === "You" ? "me" : "team",
): ReviewEvent => ({ ...body, id: `e${++counter}`, by, at: 1_000 + counter, src })

const done2 = { kind: "doneMeans" as const, id: "2", quote: "A customer sees how long to wait." }

test("settling a fix asks same-name reviewers again under their own member emails", async () => {
  const { ctx } = memCtx()
  const task = { runtimeDir: "/runtime/review", iterations: 2 } as Task
  const opened = await sayInReview(ctx, task, { t: "thread", anchor: done2, text: "Fix the check" })
  if (!opened.ok || opened.data.t !== "thread") throw new Error("no thread")
  await sayInReview(ctx, task, {
    t: "decision",
    thread: opened.data.thread,
    kind: "fix",
    note: "Fixed",
    round: 1,
    head: "fixture",
  })
  for (const [index, email] of ["alex-a@acme.test", "alex-b@acme.test"].entries()) {
    await storeTeamComments(ctx, task, [
      {
        remote_id: String(index + 1),
        source: "team",
        author: "Alex",
        actor: { name: "Alex", email },
        doc: "review",
        quote: JSON.stringify({ t: "verdict", state: "changes" }),
        remark: "",
        created: ctx.clock.now() - 1,
      },
    ])
  }
  expect(await settleDecisions(ctx, task)).toBe(1)
  const asked = (await readOwn<ReviewEvent>(ctx, task, "review")).filter((e) => e.t === "rereview")
  expect(asked.map((e) => (e.t === "rereview" ? e.to : ""))).toEqual([
    "alex-a@acme.test",
    "alex-b@acme.test",
  ])
  expect(
    (await readReview(ctx, task)).reviewers.filter((r) => r.role === "team").map((r) => r.state),
  ).toEqual(["requested", "requested"])
})

describe("foldReview", () => {
  test("a named member's email re-review replaces their vote and their next approval clears it", () => {
    const member = (name: string, email: string, state: "changes" | "approved") => {
      const event = say(name, { t: "verdict", state })
      const opened = fromWire({
        ...asWritten(event),
        id: event.id,
        author: name,
        source: "team",
        actor: { name, email },
        created: event.at,
      })
      if (opened === null) throw new Error("the member's verdict did not open")
      return opened
    }
    const changes = member("Dee Park", "dee@acme.test", "changes")
    const again = say("You", { t: "rereview", to: "DEE@ACME.TEST" })
    expect(foldReview([changes, again]).reviewers).toEqual([
      { name: "You", role: "author", state: "author", at: 0 },
      { name: "Dee Park", email: "dee@acme.test", role: "team", state: "requested", at: again.at },
    ])
    const approved = member("Dee Park", "dee@acme.test", "approved")
    const reviewed = foldReview([changes, again, approved])
    expect(reviewed.reviewers).toHaveLength(2)
    expect(shipBlockers({ ...reviewed, threads: [] })).toEqual([])
    const requestedFirst = foldReview([again, approved])
    expect(requestedFirst.reviewers[1]?.name).toBe("Dee Park")
    expect(requestedFirst.reviewers[1]?.state).toBe("approved")
  })

  test("members sharing a display name keep separate votes under their authenticated emails", () => {
    const first = {
      ...say("Alex", { t: "verdict", state: "changes" }),
      actor: { name: "Alex", email: "alex-a@acme.test" },
    }
    const second = {
      ...say("Alex", { t: "verdict", state: "approved" }),
      actor: { name: "Alex", email: "alex-b@acme.test" },
    }
    const review = foldReview([first, second])
    expect(review.reviewers.filter((r) => r.role === "team").map((r) => r.email)).toEqual([
      "alex-a@acme.test",
      "alex-b@acme.test",
    ])
    expect(review.reviewers.filter((r) => r.role === "team").map((r) => r.state)).toEqual([
      "changes",
      "approved",
    ])
  })
  test("a thread opens, takes replies, resolves and reopens", () => {
    const events = [
      say("Ben", { t: "thread", thread: "t1", anchor: done2, text: "Does it survive a reload?" }),
      say("You", { t: "reply", thread: "t1", text: "Checking." }),
    ]
    const open = foldReview(events).threads
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({
      id: "t1",
      state: "open",
      by: "Ben",
      src: "team",
      anchor: done2,
    })
    expect(open[0]?.messages.map((m) => [m.by, m.text])).toEqual([
      ["Ben", "Does it survive a reload?"],
      ["You", "Checking."],
    ])
    const resolved = foldReview([...events, say("Ben", { t: "resolve", thread: "t1" })])
    expect(resolved.threads[0]?.state).toBe("resolved")
    const again = foldReview([
      ...events,
      say("Ben", { t: "resolve", thread: "t1" }),
      say("You", { t: "reopen", thread: "t1" }),
    ])
    expect(again.threads[0]?.state).toBe("open")
    // Words about a thread nobody opened change nothing.
    expect(foldReview([say("Ben", { t: "reply", thread: "ghost", text: "x" })]).threads).toEqual([])
  })

  test("a reviewer's state follows their last verdict, and asking again sets it to requested", () => {
    const state = (events: ReviewEvent[]) =>
      foldReview(events).reviewers.map((r) => [r.name, r.role, r.state])
    const thread = say("Ben", { t: "thread", thread: "t1", anchor: done2, text: "Hm." })
    // The author is always the first reviewer; speaking in a thread makes a teammate "commented".
    expect(state([thread])).toEqual([
      ["You", "author", "author"],
      ["Ben", "team", "commented"],
    ])
    const changes = say("Ben", { t: "verdict", state: "changes" })
    expect(state([thread, changes])).toContainEqual(["Ben", "team", "changes"])
    const asked = say("You", { t: "rereview", to: "Ben" })
    expect(state([thread, changes, asked])).toContainEqual(["Ben", "team", "requested"])
    const approved = say("Ben", { t: "verdict", state: "approved" })
    expect(state([thread, changes, asked, approved])).toContainEqual(["Ben", "team", "approved"])
  })

  test("an outside link reviewer comments as advice and has no vote", () => {
    const guest = say(
      "Guest",
      { t: "verdict", state: "approved", text: "Looks right to me." },
      "link",
    )
    const reviewers = foldReview([guest]).reviewers
    expect(reviewers.find((r) => r.name === "Guest")).toMatchObject({
      role: "link",
      state: "commented",
    })
  })

  test("how the author settled a thread is kept with it", () => {
    const events = [
      say("Ben", { t: "thread", thread: "t1", anchor: done2, text: "Hm." }),
      say("You", {
        t: "decision",
        thread: "t1",
        kind: "fix",
        note: "Fix it as asked.",
        round: 1,
        head: "abc",
      }),
    ]
    expect(foldReview(events).threads[0]?.decision).toMatchObject({
      kind: "fix",
      note: "Fix it as asked.",
    })
  })
})

describe("a review an older App shared", () => {
  test("every event is read back from the comment it was carried in", () => {
    const bodies: ReviewBody[] = [
      { t: "thread", thread: "t1", anchor: done2, text: "Hm." },
      { t: "reply", thread: "t1", text: "Checking." },
      { t: "resolve", thread: "t1" },
      { t: "reopen", thread: "t1" },
      { t: "verdict", state: "changes", text: "Not yet." },
      { t: "verdict", state: "commented" },
      { t: "rereview", to: "Ben" },
      { t: "decision", thread: "t1", kind: "answer", note: "It does.", round: 1, head: "abc" },
    ]
    for (const body of bodies) {
      const event = say("Ben", body)
      const back = fromWire({
        id: "9",
        author: "Ben",
        created: event.at,
        source: "team",
        ...asWritten(event),
        ...(body.t === "decision" || body.t === "rereview" ? { owner: true as const } : {}),
      })
      expect(back).toMatchObject({ ...body, by: "Ben", at: event.at, src: "team" })
    }
  })

  test("a comment that is no part of the review is not an event", () => {
    expect(
      fromWire({
        id: "1",
        author: "Ben",
        created: 1,
        source: "team",
        doc: "03-plan.md",
        quote: "x",
        remark: "y",
      }),
    ).toBeNull()
    expect(
      fromWire({
        id: "1",
        author: "Ben",
        created: 1,
        source: "team",
        doc: "review",
        quote: "{not json",
        remark: "y",
      }),
    ).toBeNull()
  })
})

describe("what holds Approve and ship back", () => {
  test("nothing, once it is verified, no thread is open and every reviewer approved", () => {
    const state = foldReview([
      say("Ben", { t: "verdict", state: "approved" }),
      say("Ben", { t: "thread", thread: "t1", anchor: done2, text: "Hm." }),
      say("Ben", { t: "resolve", thread: "t1" }),
    ])
    expect(shipBlockers(state)).toEqual([])
  })

  test("names an open thread and each reviewer who has not approved", () => {
    const state = foldReview([
      say("Ben", { t: "thread", thread: "t1", anchor: done2, text: "Hm." }),
      say("Cy", { t: "verdict", state: "changes" }),
    ])
    expect(shipBlockers(state)).toEqual(["1 open thread", "Ben, Cy have not approved yet"])
  })
})
