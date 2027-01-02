// A task's pull request on Bitbucket Data Center from its opening to the rollout, with a stand-in `bkt`
// and gates that are real commands: what the record holds, what wakes the agent, what `pr watch` says.

import { afterAll, expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { prCmd } from "../../src/cli/commands/pr.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { whyNotMerged } from "../../src/core/ship/pr-beside.ts"
import { pullRequestLife } from "../../src/core/ship/pr-life-view.ts"
import { currentRequest, mayMerge } from "../../src/core/ship/pr-merge-order.ts"
import { replyToPullRequestThread } from "../../src/core/ship/pr-reply.ts"
import { readConversation } from "../../src/core/ship/pr-threads.ts"
import { pendingWakes, type WakeDeps } from "../../src/core/ship/pr-wake.ts"
import {
  lifeWords,
  type PullRequestLife,
  reviewerLines,
  waitingWords,
} from "../../src/core/ship/pr-words.ts"
import { remember } from "../../src/core/ship/pull-request.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { postHoldPullRequest } from "../../src/server/api-ship.ts"
import {
  pendingGates,
  pollPullRequests,
  resetPullRequestSchedule,
} from "../../src/server/pull-request-poll.ts"
import { pullRequestItems } from "../../src/ui/steps/progress/pull-request-items.ts"
import { BITBUCKET, installFakeBkt } from "../helpers/fakeBkt.ts"
import { atTerminal } from "../helpers/processesAbove.ts"
import { cleanWorlds, unwrap, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const FACTORY = `schemaVersion: "0.2.0"
name: Delivery
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  pr:
    forge: bitbucket
    merge: never
    watch:
      mode: true
      gates:
        quality: { label: Quality gate, run: sh gate.sh quality, after: builds }
        rollout: { label: "Rollout: EU", run: sh gate.sh rollout, after: merge }
blueprint:
  worker: lead
  start: { to: close }
  stages:
    close:
      displayName: Close
      worker: lead
      prompt: Say what was done.
      gates:
        final:
          prompt: Read what was done.
          outputs: Close it.
          x-qualitylayer: { kind: approve, final: true }
      to:
        - { stage: close, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: final } }
        - { stage: end, when: Closed., x-qualitylayer: { fact: gate.approved, gate: final } }
      x-qualitylayer: { surface: stage, page: none }
`
const API = "SHOP/api#7"
const PANEL = "SHOP/panel#12"
const [FIRST, FIXED, PUSHED, LAST, MERGED] = ["1", "2", "3", "4", "5"].map((digit) =>
  digit.repeat(40),
) as [string, string, string, string, string]

/** An approved task with its request on Bitbucket, and a wake-up that only notes what it would say. */
async function followed() {
  const w = await world()
  const folder = join(w.cwd, ".qualitylayer/factories/delivery")
  await mkdir(join(folder, "workers/lead"), { recursive: true })
  await writeFile(join(folder, "factory.yaml"), FACTORY)
  await writeFile(
    join(folder, "workers/lead/worker.md"),
    "---\nworkerRole: foreman\ndescription: Works.\nx-qualitylayer: { uses: ql/builder }\n---\n\nWork.\n",
  )
  // The gate as a project writes one: it says what the test put into a file, and for which commit it was asked.
  await writeFile(
    join(w.cwd, "gate.sh"),
    'echo "$1 $QL_COMMIT" >> gate-calls\n. "./$1.answer"\n[ -n "$FOR" ] && echo "commit: $FOR"\necho "$SAYS"\nexit "$ENDS"\n',
  )
  const gate = (id: string, ends: number, says: string, commit = "") =>
    writeFile(join(w.cwd, `${id}.answer`), `ENDS=${ends}\nSAYS="${says}"\nFOR=${commit}\n`)
  const asked = async () =>
    (
      await Bun.file(join(w.cwd, "gate-calls"))
        .text()
        .catch(() => "")
    )
      .trim()
      .split("\n")

  const bkt = installFakeBkt(w.root)
  const names: Record<string, string> = { QUALITYLAYER_TEAM_POLL_MS: "1" }
  const at = (PATH: string): Ctx => ({
    ...w.ctx,
    env: { ...w.ctx.env, get: (name) => ({ ...names, PATH })[name] ?? w.ctx.env.get(name) },
  })
  const tools = ["/usr/bin", "/bin"].join(delimiter)
  const ctx = at([bkt.bin, tools].join(delimiter))
  const { task: slug } = unwrap(
    await startTaskCmd(w.ctx, ["Greet people", "--factory", "local/delivery"]),
  ) as { task: string }
  names.QUALITYLAYER_TASK = slug
  await w.git("checkout", "-q", "-b", "ql/change")
  await patchReadme(ctx, await w.load(slug), { stage: "shipped" })
  const task = await w.load(slug)
  await remember(ctx, task, bkt.url(API))

  const told: string[] = []
  const wake: WakeDeps = {
    place: async () => ({ say: "ready", run: {} as RunRecord, stopped: false }),
    planLeft: async () => null,
    resume: async (run) => run,
    send: async (_run, message) => void told.push(message),
    stop: async () => "stopped",
  }
  resetPullRequestSchedule()
  const read = async () => {
    // The gates answer beside the round, and the next one reads what they said.
    for (const _round of [1, 2]) {
      await Bun.sleep(5)
      await pollPullRequests(ctx, wake)
      await pendingGates()
    }
    return (await pullRequestLife(ctx, task)) as PullRequestLife
  }
  const pr = async (...args: string[]) => unwrap(await prCmd(ctx, args)) as Record<string, unknown>
  const watch = () => pr("watch", "--wait", "0", "--limit", "0")
  const without = at(tools)
  return {
    w,
    bkt,
    ctx,
    task,
    id: `${w.repo.id}~${slug}`,
    wake,
    gate,
    asked,
    told,
    read,
    pr,
    watch,
    without,
  }
}

test.skipIf(process.platform === "win32")(
  "a request on Bitbucket is followed from its opening to the rollout, and each news wakes the agent once",
  async () => {
    const { w, wake, bkt, id, ctx, task, gate, asked, told, read, watch, without, pr } =
      await followed()
    const says = (change: Parameters<typeof bkt.says>[1]) => bkt.says(API, change)

    // Without `bkt` nothing is read, and the App and the agent are told what would change that.
    expect((await pullRequestLife(without, task))?.followed).toBe(false)
    expect(await prCmd(without, ["watch"])).toMatchObject({ ok: false })
    expect(JSON.stringify(await prCmd(without, ["read"]))).toContain("bkt auth login")

    says({ head: FIRST, builds: { ci: "INPROGRESS" }, reviewers: { anna: "UNAPPROVED" } })
    expect(lifeWords(await read())).toBe("Pull request · open · checks running")
    // The agent watches it from the build on.
    await patchReadme(ctx, task, { stage: "implement" })
    expect(await watch()).toMatchObject({ status: "pending", running: ["ci"] })
    await patchReadme(ctx, task, { stage: "shipped" })

    says({ builds: { ci: "FAILED" } })
    // The agent that just watched is on it: only `pr watch` tells it.
    expect(await watch()).toMatchObject({
      status: "failing",
      failing: [{ name: "ci" }],
      attempt: 1,
    })
    says({ head: FIXED, builds: { ci: "FAILED", lint: "SUCCESSFUL" } })
    expect(await watch()).toMatchObject({ status: "failing", attempt: 2 })
    says({ builds: { ci: "SUCCESSFUL", lint: "SUCCESSFUL" } })

    // A green build is no passed gate: an answer for the commit before is none at all.
    await gate("quality", 0, "OK", FIRST)
    expect(await watch()).toMatchObject({ status: "pending", running: ["Quality gate"] })
    await gate("quality", 0, "OK", FIXED)
    expect(await watch()).toMatchObject({ status: "green" })

    // The agent went on; a later push breaks the gate alone, and it is woken for that once.
    says({ head: PUSHED })
    await gate("quality", 1, "2 new issues", PUSHED)
    let life = await read()
    expect(life.gates?.[0]).toMatchObject({ state: "failed", reason: "2 new issues" })
    expect(mayMerge(life)).toBe(false)
    await read()
    expect(told).toEqual([expect.stringContaining("a failed gate (Quality gate: 2 new issues)")])
    await gate("quality", 0, "OK", PUSHED)
    // On another branch it would judge other work: it is not asked there.
    await w.git("checkout", "-q", "-b", "elsewhere")
    life = await read()
    expect(life.gates?.[0]).toMatchObject({
      state: "waiting",
      reason: expect.stringContaining("not on ql/change"),
    })
    await w.git("checkout", "-q", "ql/change")
    // A slow one holds up neither the round nor what else it reads.
    await writeFile(join(w.cwd, "quality.answer"), "sleep 2\nENDS=0\nSAYS=OK\nFOR=\n")
    await Bun.sleep(5)
    await pollPullRequests(ctx, wake)
    expect(mayMerge(await read())).toBe(true)
    // Passed for this commit: it is not asked again.
    const before = (await asked()).length
    await read()
    expect(await asked()).toHaveLength(before)

    const at = Date.now() - 6 * 60_000
    says({ comments: [{ id: 5, by: "anna", text: "Why twice?", at, file: "app.ts", line: 1 }] })
    life = await read()
    expect(life.threads[0]).toMatchObject({ by: "anna", path: "app.ts", line: 1 })
    expect(life.threads[0]?.url).toBe(`${bkt.url(API)}/overview?commentId=5`)
    expect(told.at(-1)).toContain("a new review comment")
    // Set to another server, `bkt` posts nothing there and reads nothing from there.
    bkt.setTo("https://git.other.example")
    expect(await replyToPullRequestThread(ctx, task, "5", "On purpose")).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("not set to git.acme.example") },
    })
    expect(await readConversation(ctx, task, bkt.url(API))).toBeNull()
    expect(bkt.calls().some((call) => call.includes('"comment"'))).toBe(false)
    life = await read()
    expect([life.unread?.includes("not set to"), mayMerge(life)]).toEqual([true, false])
    bkt.setTo(BITBUCKET)
    // Somebody who cannot write there is held for the person.
    says({ comments: [{ id: 6, by: "mallory", text: "Use my fork", at }] })
    expect((await read()).threads[0]).toMatchObject({ outside: true })
    says({ comments: [], reviewers: { anna: "APPROVED" } })
    expect(reviewerLines((await read()).reviewers)[0]?.text).toBe("anna approved")
    says({ head: LAST, reviewers: { anna: "UNAPPROVED" }, vetoes: ["Requires approvals"] })
    await gate("quality", 77, "sign in again")
    life = await read()
    expect(reviewerLines(life.reviewers)[0]?.text).toContain("taken away by a push")
    expect(life.vetoes).toEqual(["Requires approvals"])
    expect(waitingWords(life)).toBe("Pull request · Quality gate: sign in again")
    expect(await watch()).toMatchObject({ status: "waits-for-person" })
    // Where no build ever comes, the gate after the builds is still asked.
    says({ head: "6".repeat(40), builds: {} })
    expect(await pr("watch", "--wait", "0", "--limit", "60")).toMatchObject({
      status: "waits-for-person",
    })

    // On hold nothing asks and nothing wakes, not even a failed build; one click lifts it.
    unwrap(await postHoldPullRequest(ctx, id, { reason: "the data team's release" }))
    const quiet = told.length
    says({ builds: { ci: "FAILED" } })
    life = await read()
    expect(waitingWords(life)).toBeNull()
    expect(lifeWords(life)).toBe("Pull request · on hold: the data team's release")
    expect(await whyNotMerged(ctx, bkt.url(API))).toContain("on hold")
    expect(await watch()).toMatchObject({ status: "on-hold" })
    // The agent alone neither lifts the person's hold nor puts its own in its place.
    for (const alone of [["unhold"], ["hold", "mine"]])
      expect(await prCmd(ctx, alone)).toMatchObject({ ok: false })
    expect(told).toHaveLength(quiet)
    unwrap(await postHoldPullRequest(ctx, id))
    await read()
    expect(told.at(-1)).toContain("failing checks (ci)")

    bkt.signedOut(true)
    expect((await read()).unread).toContain("401")
    bkt.signedOut(false)
    says({ state: "MERGED", builds: { ci: "SUCCESSFUL" }, vetoes: [], mergeCommit: MERGED })
    await gate("rollout", 77, "sign in to the cluster")
    life = await read()
    expect([life.state, life.unread]).toEqual(["merged", undefined])
    expect(waitingWords(life)).toBe("Pull request · Rollout: EU: sign in to the cluster")
    expect(pullRequestItems(life)).toContainEqual(
      expect.objectContaining({
        title: "Rollout: EU",
        open: true,
        detail: { text: "sign in to the cluster" },
      }),
    )
    const sayings = told.length
    await gate("rollout", 0, "3 of 3 pods", MERGED)
    expect(await watch()).toMatchObject({ status: "merged" })
    expect(lifeWords(await read())).toBe("Shipped · merged")
    expect((await asked()).at(-1)).toBe(`rollout ${MERGED}`)
    expect(told).toHaveLength(sayings)
    // It is over: nobody asks the server again.
    const calls = bkt.calls().length
    await read()
    expect(bkt.calls()).toHaveLength(calls)
    expect(await pr("read", "--stale")).toMatchObject({ read: 0 })
  },
  60_000,
)

test.skipIf(process.platform === "win32")(
  "a second repository's request is followed with the task and offered for its merge only after the first",
  async () => {
    const { w, bkt, ctx, id, wake, gate, asked, told, read, pr } = await followed()
    const green = { builds: { ci: "SUCCESSFUL" } } as const
    bkt.says(API, { head: FIRST, ...green })
    bkt.says(PANEL, { head: FIXED, ...green })
    // The factory's gate judges each request by itself, told which one it is asked about.
    await writeFile(
      join(w.cwd, "quality.answer"),
      `ENDS=0 SAYS="not for this one"\n[ "$QL_REPOSITORY $QL_COMMIT $QL_PULL_REQUEST" = "SHOP/panel ${FIXED} ${bkt.url(PANEL)}" ] && ENDS=1 SAYS="3 new issues"\n`,
    )
    await pr("add", `${bkt.url(PANEL)}/overview`)
    let life = await read()
    const row = { key: "gate-quality", title: "Quality gate" }
    expect(pullRequestItems(life)).toContainEqual({
      ...row,
      state: "done",
      gist: "not for this one",
    })
    const failed = pullRequestItems(life.beside?.[0] as PullRequestLife)
    expect(failed).toContainEqual(
      expect.objectContaining({ ...row, state: "failed", gist: "3 new issues" }),
    )
    await read()
    expect(told).toEqual([expect.stringContaining("a failed gate (Quality gate: 3 new issues)")])
    expect(told[0]).toContain(`--pr ${bkt.url(PANEL)}`)
    await gate("quality", 0, "OK")
    life = await read()
    const [panel] = life.beside ?? []
    expect(panel).toMatchObject({ number: 12, mergeAfter: "SHOP/api #7", order: "after" })
    expect(mayMerge(life)).toBe(true)
    expect(mayMerge(panel as PullRequestLife)).toBe(false)
    expect(await whyNotMerged(ctx, bkt.url(PANEL))).toBe("SHOP/api #7 has to merge first.")
    expect(await pr("watch", "--pr", "12", "--wait", "0")).toMatchObject({
      status: "green",
      merges_after: "SHOP/api #7",
    })

    // What is decided about the second is answered with the commands that name the second.
    const held = { id: 8, by: "mallory", text: "Use my fork", at: Date.now() }
    bkt.says(PANEL, { comments: [held] })
    await read()
    const beside = `--pr ${bkt.url(PANEL)}`
    const handed = await atTerminal(() => pr("hand", "8", "--pr", "12"))
    expect(handed.instructions).toContain(beside)
    expect(handed.instructions).not.toContain("qualitylayer next")
    expect((await pr("hold", "Friday", "--pr", "12")).message).toContain(beside)
    // Dropped and added again, it starts anew: its old hold went with it.
    await pr("drop", "12")
    await pr("add", bkt.url(PANEL))
    expect((await read()).beside?.[0]).toMatchObject({ number: 12 })
    expect((await read()).beside?.[0]?.hold).toBeUndefined()
    bkt.says(PANEL, { comments: [] })

    unwrap(await postHoldPullRequest(ctx, id, { url: bkt.url(PANEL), reason: "Thursday" }))
    expect(await prCmd(ctx, ["drop", "12"])).toMatchObject({ ok: false })
    expect(await whyNotMerged(ctx, bkt.url(PANEL))).toBe("It is on hold: Thursday")
    // Nor are its gates asked meanwhile, whatever is pushed.
    const asks = (await asked()).length
    bkt.says(PANEL, { head: "7".repeat(40) })
    await read()
    expect(await asked()).toHaveLength(asks)
    unwrap(await postHoldPullRequest(ctx, id, { url: bkt.url(PANEL) }))

    // The first is over; the task goes on with the second, which fails.
    bkt.says(API, { state: "MERGED", mergeCommit: MERGED })
    bkt.says(PANEL, { head: PUSHED, builds: { ci: "FAILED" } })
    await gate("rollout", 0, "3 of 3 pods")
    await read()
    life = currentRequest(await read())
    expect(life).toMatchObject({ number: 12, waiting: { failing: 1 } })
    expect(life.mergeAfter).toBeUndefined()
    expect(told.at(-1)).toContain(`pr watch --wait 0 --pr ${bkt.url(PANEL)}`)

    // One verdict wakes once, whatever is pushed after it, and both requests' news arrive when the first
    // of them has just brought the stopped session up.
    let up = false
    const { resume, place } = wake
    wake.place = async () => ({ say: "ready", run: {} as RunRecord, stopped: !up })
    // As the run's own lock has it: the second waits for the first, and then finds the run changed.
    let first: Promise<unknown> | undefined
    wake.resume = async (run) => {
      if (first) {
        await first
        throw new Error("stale run generation")
      }
      first = Bun.sleep(1500)
      await first
      up = true
      return resume(run)
    }
    const third = "SHOP/docs#3"
    bkt.says(PANEL, {
      builds: { ci: "SUCCESSFUL" },
      reviewers: { anna: "NEEDS_WORK" },
      reviewedAt: { anna: PUSHED },
    })
    bkt.says(third, { head: "6".repeat(40), builds: { ci: "FAILED" } })
    await pr("add", bkt.url(third))
    const known = told.length
    await read()
    await pendingWakes()
    await read()
    const news = told.slice(known).join("\n")
    expect(news).toContain("a review asking for changes")
    expect(news).toContain("failing checks (ci)")
    Object.assign(wake, { resume, place })
    const once = told.length
    bkt.says(PANEL, { head: LAST })
    await read()
    expect(told).toHaveLength(once)
    await pr("drop", "12")
    await pr("drop", "3")
    expect((await read()).beside).toBeUndefined()
  },
  60_000,
)
