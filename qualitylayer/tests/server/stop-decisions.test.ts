// A decision covers the page the person had on their screen: an approval at the Plan and at a factory's
// own stage is refused for another one there by now; the last approval, and every request for changes,
// records and keeps the one they read.
import { afterEach, describe, expect, test } from "bun:test"
import { readdir, readFile, rm, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { readerPackage } from "../../src/core/build-package.ts"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import { stageGateHold } from "../../src/core/factory-runtime/stage-hold.ts"
import { decidedPage } from "../../src/core/gate/decided-page.ts"
import { ensureFinalReview, open, readGate, record } from "../../src/core/gate/gate.ts"
import { stampApprovedDocuments } from "../../src/core/gate/gate-settle-stamp.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { approvalCurrent } from "../../src/core/gate/revision.ts"
import { pageInApproval } from "../../src/core/stop/approved-digest.ts"
import { showStopPage } from "../../src/core/stop/decision.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import { mixedVersion, shownVersion, unopenedVersion } from "../../src/core/stop/page-stamp.ts"
import { keepPageCopy, readPageCopy, stampStopPage } from "../../src/core/stop/record.ts"
import { keepShown, lastShown, readShown, wasShown } from "../../src/core/stop/shown.ts"
import { finalStop, planStop, taskStops } from "../../src/core/stop/stops.ts"
import { advance } from "../../src/core/task/machine.ts"
import { appendEvent, patchReadme, type Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { postGate } from "../../src/server/api-gates.ts"
import { artifactPage } from "../../src/server/artifacts-locate.ts"
import { artifactRevisionPage } from "../../src/server/artifacts-workspace.ts"
import {
  approve,
  cleanWorlds,
  draw,
  HTML,
  planned,
  reproduced,
  unwrap,
  viewOf,
  type World,
  world,
} from "../helpers/stopWorld.ts"

afterEach(cleanWorlds)

const CHANGED = "The page changed while you were reading. Look at the new version, then decide."

/** The page as the App's frame gets it, and the version the App reads out of it. */
async function onScreen(w: World, id: string, stop: string): Promise<string> {
  const { html } = unwrap(await artifactPage(w.ctx, "task", id, `artifacts/page-${stop}.html`))
  const version = shownVersion(html)
  if (version === undefined) throw new Error("The frame's page names no version")
  return version
}

const keptCopy = async (w: World, id: string, stop: string, copy: "approved" | "seen") =>
  unwrap(await artifactRevisionPage(w.ctx, "task", id, `artifacts/page-${stop}.html`, copy)).html

/** The same files, with `before` run each time this lock is asked for. */
const lockedAfter = (ctx: Ctx, lock: string, before: () => Promise<unknown>): Ctx => ({
  ...ctx,
  fs: {
    ...ctx.fs,
    withLock: async (path, action, options) => {
      if (path.endsWith(lock)) await before()
      return ctx.fs.withLock(path, action, options)
    },
  },
})

describe("the Plan's approval", () => {
  async function opened(w: World, words?: string) {
    const made = await planned(w)
    if (words !== undefined) await draw(made.task, "plan", HTML(words))
    unwrap(await open(w.ctx, await w.load(made.task.slug), "01-plan.md"))
    const gate = await readGate(w.ctx, made.task)
    const send = (page?: string | null, decision = "approved") =>
      postGate(w.ctx, made.id, {
        decision,
        gateId: gate?.id,
        revision: gate?.revision,
        handover: "manual",
        ...(page === undefined ? {} : { pageDigest: page }),
      })
    return { ...made, send }
  }
  const stampOf = async (w: World, plan: string) =>
    parseDoc(await w.ctx.fs.readFile(plan)).frontmatter?.review_page

  test("is refused for a page the person did not see, and covers the one they did", async () => {
    const w = await world()
    const { task, plan, id, send } = await opened(w, "One flag")
    const read = await onScreen(w, id, "plan")
    await draw(task, "plan", HTML("Two flags"))
    for (const page of [read, undefined, null]) {
      const refused = await send(page)
      if (refused.ok) throw new Error("Approved a page nobody saw")
      expect(refused.error.code).toBe("review_pending")
      expect(refused.error.message).toStartWith(CHANGED)
      expect((await readGate(w.ctx, task))?.decision).toBe("pending")
      expect((await w.load(task.slug)).stage).toBe("plan")
      expect(await stampOf(w, plan)).toBeUndefined()
      // Without a screen the refusal is what shows the new version: another one follows here.
      if (page === undefined) await draw(task, "plan", HTML("Three flags"))
    }
    const now = await onScreen(w, id, "plan")
    unwrap(await send(now))
    expect(await stampOf(w, plan)).toBe(`artifacts/page-plan.html@${now}`)
  })

  test("without a page is refused once one was drawn, and with it once it is gone", async () => {
    const w = await world()
    const { task, id, send } = await opened(w)
    const file = await draw(task, "plan", HTML("Late"))
    expect((await send(null)).ok).toBe(false)
    const read = await onScreen(w, id, "plan")
    await rm(file)
    expect((await send(read)).ok).toBe(false)
    expect((await send(null)).ok).toBe(true)
  })

  test("of the plain document, where the page did not open, covers no page and no newer one", async () => {
    const w = await world()
    const { task, plan, id, send } = await opened(w, "One flag")
    const unread = await onScreen(w, id, "plan")
    await draw(task, "plan", HTML("Two flags"))
    expect((await send(unopenedVersion(unread))).ok).toBe(false)
    unwrap(await send(unopenedVersion(await onScreen(w, id, "plan"))))
    expect(await stampOf(w, plan)).toBeUndefined()
    expect((await viewOf(w.ctx, await w.load(task.slug), "plan")).page?.compare).toBe(false)
  })

  test("on a screen with other words in it is refused, and any other decision names the real version", async () => {
    const w = await world()
    const { task, id, send } = await opened(w, "One flag")
    const read = await onScreen(w, id, "plan")
    const refused = await send(mixedVersion(read))
    expect(refused).toMatchObject({ ok: false, error: { code: "review_pending" } })
    const page = { page: mixedVersion(read) }
    const changes = await decidedPage(w.ctx, task, { target: "01-plan.md" }, "changes", page)
    expect(unwrap(changes)?.digest).toBe(read)
    expect(await readPageCopy(w.ctx, task, "plan", "seen")).toContain("One flag")
  })

  test("never leaves an earlier copy to be read as the approved one", async () => {
    const w = await world()
    const { task } = await opened(w, "One flag")
    const kept = { copy: "approved", file: "artifacts/page-plan.html" } as const
    await keepPageCopy(w.ctx, task, "plan", { ...kept, digest: "one", html: HTML("One flag") })
    expect(await readPageCopy(w.ctx, task, "plan", "approved")).toContain("One flag")
    await keepPageCopy(w.ctx, task, "plan", { ...kept, digest: "two", html: null })
    expect(await readPageCopy(w.ctx, task, "plan", "approved")).toBeNull()
  })

  test("in the chat it covers the version the gate named; a refusal shows the new one", async () => {
    const w = await world()
    const { task, plan } = await opened(w, "One flag")
    await draw(task, "plan", HTML("Two flags"))
    const chat = async () => record(w.ctx, await w.load(task.slug), "approved", { force: true })
    const refused = await chat()
    if (refused.ok) throw new Error("Approved a page nobody saw")
    expect(refused.error.message).toBe(`${CHANGED} It is \`artifacts/page-plan.html\`.`)
    unwrap(await chat())
    const now = (await viewOf(w.ctx, await w.load(task.slug), "plan")).page
    expect(now?.changedSinceApproval).toBe(false)
    expect(await stampOf(w, plan)).toBe(`artifacts/page-plan.html@${now?.revision}`)
  })

  test("a request for changes keeps the version the person read, whatever was drawn since", async () => {
    const w = await world()
    const { task, id, send } = await opened(w, "One flag")
    const read = await onScreen(w, id, "plan")
    await draw(task, "plan", HTML("Two flags"))
    unwrap(await send(read, "changes"))
    expect((await readGate(w.ctx, task))?.page?.digest).toBe(read)
    expect(await keptCopy(w, id, "plan", "seen")).toContain("One flag")
  })

  test("a page redrawn while the approval is applied is a change since it, never the approved one", async () => {
    const w = await world()
    const { task, plan, id } = await opened(w, "One flag")
    const read = await onScreen(w, id, "plan")
    const gate = await readGate(w.ctx, task)
    if (gate === null) throw new Error("No gate")
    await draw(task, "plan", HTML("Two flags"))
    const page = { file: "artifacts/page-plan.html", digest: read }
    await stampApprovedDocuments(w.ctx, task, { ...gate, decision: "approved", page })
    expect(await stampOf(w, plan)).toBe(`${page.file}@${read}`)
    expect(await approvalCurrent(w.ctx, task, "01-plan.md")).toBe(false)
    expect(await keptCopy(w, id, "plan", "approved")).toContain("One flag")
    await draw(task, "plan", HTML("One flag"))
    expect(await approvalCurrent(w.ctx, task, "01-plan.md")).toBe(true)
  })
})

describe("a stage's own decision", () => {
  test("on another version is a conflict; the version decided on is kept", async () => {
    const w = await world()
    const { task, id, run, complete, decide } = await reproduced(w)
    expect((await taskStops(w.ctx, task)).stops.map((stop) => stop.id)).toEqual([
      "reproduce",
      "root-cause",
      "verify",
    ])
    expect((await planStop(w.ctx, task))?.id).toBe("root-cause")
    expect(await complete()).toContain("artifacts/page-reproduce.html")
    // The person read the plain document; the page came after it.
    await draw(task, "reproduce", HTML("Red output"))
    expect((await decide("approved", null)).status).toBe(409)
    // Said in the chat, the refusal names the page for the agent to show.
    const said = await decide("approved")
    expect(said.status).toBe(409)
    expect(await said.text()).toContain("It is `artifacts/page-reproduce.html`.")
    // No Plan exists yet, so the page promises nothing.
    expect(await viewOf(w.ctx, task, "reproduce")).toMatchObject({
      state: "open",
      gate: "repro",
      proof: [],
    })
    const shown = await onScreen(w, id, "reproduce")
    await draw(task, "reproduce", HTML("Red output, redrawn"))
    const refused = await decide("approved", shown)
    expect(refused.status).toBe(409)
    expect(await refused.text()).toContain(CHANGED)
    expect(stageGateHold(await run())).not.toBeNull()
    // Sent back on the version they read: taken, whatever was drawn since, and that one is kept.
    expect((await decide("changes-requested", shown)).status).toBe(200)
    expect(await keptCopy(w, id, "reproduce", "seen")).not.toContain("redrawn")
    await draw(task, "reproduce", HTML("Third"))
    expect((await viewOf(w.ctx, task, "reproduce")).page?.compare).toBe(true)
    await complete()
    expect((await decide("approved", await onScreen(w, id, "reproduce"))).status).toBe(200)
    expect(await viewOf(w.ctx, task, "reproduce")).toMatchObject({
      state: "decided",
      page: { changedSinceApproval: false },
    })
    await draw(task, "reproduce", HTML("Fourth"))
    expect((await viewOf(w.ctx, task, "reproduce")).page?.changedSinceApproval).toBe(true)
  })

  test("a redraw while it is saved is refused before, and a change since the approval after", async () => {
    const w = await world()
    const { task, id, complete, decide } = await reproduced(w)
    await draw(task, "reproduce", HTML("Red output"))
    await complete()
    const shown = await onScreen(w, id, "reproduce")
    const real = w.ctx
    w.ctx = lockedAfter(real, "comments.lock", () => draw(task, "reproduce", HTML("Before")))
    expect((await decide("approved", shown)).status).toBe(409)
    await draw(task, "reproduce", HTML("Red output"))
    w.ctx = lockedAfter(real, "stop-pages.lock", () => draw(task, "reproduce", HTML("After")))
    expect((await decide("approved", shown)).status).toBe(200)
    w.ctx = real
    expect(await keptCopy(w, id, "reproduce", "approved")).toContain("Red output")
    expect((await viewOf(w.ctx, task, "reproduce")).page).toMatchObject({
      changedSinceApproval: true,
      compare: true,
    })
  })

  test("approved without a page, a page drawn later was never read", async () => {
    const w = await world()
    const { task, complete, decide } = await reproduced(w)
    await complete()
    expect((await decide("approved", null)).status).toBe(200)
    await draw(task, "reproduce", HTML("Late"))
    expect((await viewOf(w.ctx, task, "reproduce")).page?.changedSinceApproval).toBe(true)
  })
})

describe("the last approval", () => {
  async function reviewing(w: World) {
    const { task, id } = await planned(w)
    const approved = await approve(w, task.slug)
    const verify = unwrap(await advance(w.ctx, approved, "tasks_complete"))
    await patchReadme(w.ctx, verify, { base: await w.git("rev-parse", "HEAD") })
    await writeFile(join(w.cwd, "app.ts"), "export const one = 2\n")
    await draw(verify, "verify", HTML("Result A"))
    await appendEvent(w.ctx, verify, { event: "verify_result", passed: true, iteration: 1 })
    const gate = await ensureFinalReview(w.ctx, await w.load(task.slug))
    if (gate === null) throw new Error("No review opened")
    const send = (page?: string | null, decision = "approved") =>
      postGate(w.ctx, id, {
        decision,
        gateId: gate.id,
        revision: gate.revision,
        ...(decision === "approved" ? { ship: "only" } : { remark: "Again" }),
        ...(page === undefined ? {} : { pageDigest: page }),
      })
    return { task: verify, id, send }
  }
  const pageOf = async (w: World, task: Task) => (await viewOf(w.ctx, task, "verify")).page

  test("records and keeps the version read, and a redraw never asks again", async () => {
    const w = await world()
    const { task, id, send } = await reviewing(w)
    const read = await onScreen(w, id, "verify")
    await draw(task, "verify", HTML("Result B"))
    unwrap(await send(read))
    expect((await readGate(w.ctx, task))?.page?.digest).toBe(read)
    expect(await keptCopy(w, id, "verify", "approved")).toContain("Result A")
    expect(await keptCopy(w, id, "verify", "approved")).toContain("How it was proven")
    expect(await pageOf(w, await w.load(task.slug))).toMatchObject({
      changedSinceApproval: true,
      compare: true,
    })
  })

  test("counts the same while the agents check again", async () => {
    const w = await world()
    const { task, id, send } = await reviewing(w)
    const read = await onScreen(w, id, "verify")
    await appendEvent(w.ctx, task, { event: "verify_reopened", from: "verify", to: "verify" })
    unwrap(await send(read))
    const gate = await readGate(w.ctx, task)
    expect(gate).toMatchObject({ approvedDuring: "verify", page: { digest: read } })
    expect(await pageOf(w, await w.load(task.slug))).toMatchObject({ changedSinceApproval: false })
    expect(await keptCopy(w, id, "verify", "approved")).toContain("Result A")
    await draw(task, "verify", HTML("Result B"))
    expect(await pageOf(w, await w.load(task.slug))).toMatchObject({
      changedSinceApproval: true,
      compare: true,
    })
  })

  test("in the chat covers the version last shown, and none when none was", async () => {
    const w = await world()
    const { task, id } = await reviewing(w)
    const read = await onScreen(w, id, "verify")
    await draw(task, "verify", HTML("Result B"))
    unwrap(await record(w.ctx, await w.load(task.slug), "approved", { by: "chat" }))
    expect((await readGate(w.ctx, task))?.page?.digest).toBe(read)

    const other = await world()
    const plain = await reviewing(other)
    await rm(join(plain.task.dir, "artifacts/page-verify.html"))
    unwrap(await plain.send(null))
    await draw(plain.task, "verify", HTML("Late"))
    expect((await readGate(other.ctx, plain.task))?.page).toBeNull()
    expect((await pageOf(other, await other.load(plain.task.slug)))?.changedSinceApproval).toBe(
      true,
    )
  })

  test("given before the task was built on again is not the one of the result that stands", async () => {
    const w = await world()
    const { task, id, send } = await reviewing(w)
    unwrap(await send(await onScreen(w, id, "verify")))
    const stop = await finalStop(w.ctx, task)
    const gate = await readGate(w.ctx, task)
    if (stop === null || gate === null) throw new Error("No approval")
    expect(await pageInApproval(w.ctx, task, stop)).toBe(gate.page?.digest)
    await writeGate(w.ctx, task, { ...gate, reopened: true })
    expect(await pageInApproval(w.ctx, task, stop)).toBeUndefined()
  })

  test("without a page leaves no earlier page as the approved copy", async () => {
    const w = await world()
    const { task, send } = await reviewing(w)
    const file = "artifacts/page-verify.html"
    const earlier = { copy: "approved", file, digest: "one", html: HTML("Round one") } as const
    await keepPageCopy(w.ctx, task, "verify", earlier)
    await rm(join(task.dir, file))
    unwrap(await send(null))
    expect(await readPageCopy(w.ctx, task, "verify", "approved")).toBeNull()
  })

  test("a page read before any command noted it still grows old with the code", async () => {
    const w = await world()
    const { task, id, send } = await reviewing(w)
    unwrap(await send(await onScreen(w, id, "verify"), "changes"))
    const stop = await finalStop(w.ctx, task)
    if (stop === null) throw new Error("No final stop")
    await stampStopPage(w.ctx, task, stop)
    await writeFile(join(w.cwd, "app.ts"), "export const one = 3\n")
    expect((await pageOf(w, task))?.older).toEqual(["app.ts"])
  })
})

describe("the versions that were shown", () => {
  const digestOf = (at: number) => String(at).repeat(64)

  test("of more than are kept, the oldest go and the newest is the last shown", async () => {
    const w = await world()
    const { task } = await planned(w)
    const dir = join(task.runtimeDir, "stop-pages")
    for (let at = 1; at <= 9; at++) {
      await keepShown(w.ctx, task, "plan", { digest: digestOf(at), html: HTML(`Version ${at}`) })
      // Each its own time: files written in one go can share a millisecond.
      for (const name of await readdir(dir))
        if (name.includes(digestOf(at))) await utimes(join(dir, name), at, at)
    }
    expect(await lastShown(w.ctx, task, "plan")).toBe(digestOf(9))
    expect(await readShown(w.ctx, task, "plan", digestOf(9))).toContain("Version 9")
    expect(await wasShown(w.ctx, task, "plan", digestOf(1))).toBe(false)
  })

  test("a page drawn again while it is read is kept as neither version", async () => {
    const w = await world()
    const { task } = await planned(w)
    const file = await draw(task, "plan", HTML("One flag"))
    const stop = await planStop(w.ctx, task)
    if (stop === null) throw new Error("No Plan stop")
    const first = (await readStopPage(w.ctx, task, "plan"))?.digest ?? ""
    // Its version is known; its words are read after it was drawn again.
    let drawn = false
    const { fs } = w.ctx
    const readFile: Ctx["fs"]["readFile"] = async (path) => {
      if (path === file && !drawn) {
        drawn = true
        await draw(task, "plan", HTML("Two flags"))
      }
      return fs.readFile(path)
    }
    const shown = await showStopPage({ ...w.ctx, fs: { ...fs, readFile } }, task, stop)
    expect(shown?.html).toContain("Two flags")
    expect(await wasShown(w.ctx, task, "plan", first)).toBe(false)
  })
})

describe("the Plan a reviewer measures against", () => {
  const plans = async (w: World, task: Task) => {
    const { read } = await readerPackage(w.ctx, "judge", task)
    const texts = read.filter((path) => path.endsWith(".html")).map((p) => w.ctx.fs.readFile(p))
    return (await Promise.all(texts)).join("\n")
  }

  test("is the approved page alone: not one drawn since, and not lost with its file", async () => {
    const w = await world()
    const without = await approve(w, (await planned(w)).task.slug)
    await draw(without, "plan", HTML("Never approved"))
    expect(await plans(w, without)).not.toContain("Never approved")

    const other = await world()
    const { task } = await planned(other)
    const file = await draw(task, "plan", HTML("As agreed"))
    const approved = await approve(other, task.slug)
    expect(await plans(other, approved)).toContain("As agreed")
    await draw(approved, "plan", HTML("Drawn since"))
    expect(await plans(other, approved)).toContain("As agreed")
    expect(await plans(other, approved)).not.toContain("Drawn since")
    await rm(file)
    expect(await plans(other, approved)).toContain("As agreed")
    // Without the approved version there is only the agreement in words.
    await rm(join(approved.runtimeDir, "stop-pages"), { recursive: true })
    await draw(approved, "plan", HTML("Drawn since"))
    expect(await plans(other, approved)).not.toContain("Drawn since")
  })
})

describe("a kept version that was damaged on the disk", () => {
  const damage = async (task: Task, name: string) => {
    const dir = join(task.runtimeDir, "stop-pages")
    const file = (await readdir(dir)).find((each) => each.startsWith(name))
    if (file === undefined) throw new Error(`No ${name}`)
    await writeFile(join(dir, file), "<!doctype html")
  }
  async function agreed(w: World) {
    const { task, id } = await planned(w)
    const file = await draw(task, "plan", HTML("As agreed"))
    const approved = await approve(w, task.slug)
    await rm(file)
    return { task: approved, id }
  }
  const reviewers = async (w: World, task: Task) =>
    (await readerPackage(w.ctx, "judge", task)).read.filter((path) => path.endsWith(".html"))
  const asked = (w: World, id: string) =>
    artifactRevisionPage(w.ctx, "task", id, "artifacts/page-plan.html", "approved")

  test("is missing for the reviewer, for Compare and in the App's view", async () => {
    const w = await world()
    const { task, id } = await agreed(w)
    expect(await reviewers(w, task)).toHaveLength(1)
    await draw(task, "plan", HTML("Drawn since"))
    expect((await viewOf(w.ctx, task, "plan")).page?.compare).toBe(true)
    await damage(task, "page-plan.approved")
    expect(await reviewers(w, task)).toEqual([])
    expect((await asked(w, id)).ok).toBe(false)
    expect((await viewOf(w.ctx, task, "plan")).page).toMatchObject({
      changedSinceApproval: true,
      compare: false,
    })
  })

  test("stays readable when it was kept before copies carried a digest", async () => {
    const w = await world()
    const { task, id } = await agreed(w)
    const path = join(task.runtimeDir, "stop-pages.json")
    const records = JSON.parse(await readFile(path, "utf8"))
    delete records.plan.approved.copyDigest
    await writeFile(path, JSON.stringify(records))
    expect(unwrap(await asked(w, id)).html).toContain("As agreed")
    expect(await reviewers(w, task)).toHaveLength(1)
  })

  test("never becomes the approved copy, and never holds the decision", async () => {
    const w = await world()
    const { task, id } = await planned(w)
    await draw(task, "plan", HTML("One flag"))
    unwrap(await open(w.ctx, await w.load(task.slug), "01-plan.md"))
    const read = await onScreen(w, id, "plan")
    await damage(task, "page-plan.shown-")
    expect(await readShown(w.ctx, task, "plan", read)).toBeNull()
    // The page still is that version: it is kept anew from the file.
    await onScreen(w, id, "plan")
    expect(await readShown(w.ctx, task, "plan", read)).toContain("One flag")
    await damage(task, "page-plan.shown-")
    await draw(task, "plan", HTML("Two flags"))
    const gate = await readGate(w.ctx, task)
    const changes = { decision: "changes", gateId: gate?.id, revision: gate?.revision }
    unwrap(await postGate(w.ctx, id, { ...changes, pageDigest: read }))
    expect((await readGate(w.ctx, task))?.page?.digest).toBe(read)
    expect((await viewOf(w.ctx, task, "plan")).page?.compare).toBe(false)
  })
})
