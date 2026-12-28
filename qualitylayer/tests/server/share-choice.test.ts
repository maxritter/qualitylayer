// What the App's card and New task add to a share: comments the person leaves out, the text Share
// copies, and a shared plan that starts a task as the file of a launch.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { shareTarget } from "../../src/cli/commands/share.ts"
import { addArtifactComment } from "../../src/core/gate/comments.ts"
import { newTaskCommand } from "../../src/core/handoff/new-task.ts"
import {
  HTML_PLAN_BYTES,
  pickProblem,
  SHARED_PLAN_FILE,
  uploadLimit,
} from "../../src/core/interaction-docs/attachment-rules.ts"
import { launchPrompt } from "../../src/core/run/launch-prompts.ts"
import { textOf } from "../../src/core/share/bundle.ts"
import { readBundle } from "../../src/core/share/bundle-read.ts"
import { linkText, sharedIn } from "../../src/core/share/link.ts"
import { adoptPlan } from "../../src/core/share/open-plan.ts"
import { sharedPage } from "../../src/core/share/records.ts"
import { readAdoption } from "../../src/core/task/adoption.ts"
import { sharedFile, sharePage, shareState } from "../../src/server/share.ts"
import { targetOfStop } from "../../src/server/share-target.ts"
import { person } from "../helpers/shareWorld.ts"
import { shipstatic } from "../helpers/shipstatic.ts"
import { cleanWorlds, draw, HTML, planned, unwrap } from "../helpers/stopWorld.ts"

let ship: ReturnType<typeof shipstatic>
beforeAll(() => {
  ship = shipstatic()
})
afterAll(async () => {
  ship.stop()
  await cleanWorlds()
})

async function commentedPlan() {
  const anna = await person(ship)
  const { task } = await planned(anna)
  await draw(task, "plan", HTML("A dial with the tide"))
  await addArtifactComment(anna.ctx, task, "artifacts/page-plan.html", "Could it show the moon?")
  return { ...anna, task, target: unwrap(await targetOfStop(anna.ctx, task, "plan")) }
}

const commentsIn = async (html: string) =>
  unwrap(await readBundle(html)).bundle?.comments.map(({ remark }) => remark)

test("open comments stay here when the person leaves them out, and the link still counts as current", async () => {
  const { ctx, target } = await commentedPlan()
  expect(unwrap(await shareState(ctx, target))).toMatchObject({
    kind: "plan",
    contents: { comments: 1 },
  })
  const without = unwrap(await sharePage(ctx, target, { comments: false }))
  expect(await commentsIn(ship.pageOf(without.link.url))).toEqual([])
  // The next link can still take them along, and nothing on the page changed.
  expect(without).toMatchObject({ changed: false, contents: { comments: 1 } })
  expect(unwrap(await shareState(ctx, target))).toMatchObject({ changed: false })

  const along = unwrap(await sharePage(ctx, target, {}))
  expect(await commentsIn(ship.pageOf(along.link.url))).toEqual(["Could it show the moon?"])
  expect(await commentsIn(unwrap(await sharedFile(ctx, target, { comments: false })).html)).toEqual(
    [],
  )
}, 60_000)

test("a page with scripts cannot reach what is packed beside it, with or without comments", async () => {
  const { ctx, target, task } = await commentedPlan()
  await draw(task, "plan", `${HTML("A dial with the tide")}<script>window.ready = 1</script>`)
  for (const comments of [true, false]) {
    const { link } = unwrap(await sharePage(ctx, target, { comments }))
    const html = ship.pageOf(link.url)
    // The plan's text is in the data: the page stands in a closed frame, the data outside it.
    expect(html).toContain('sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"')
    expect(html.indexOf("H4sI")).toBeGreaterThan(html.indexOf("</iframe>"))
    expect(html.slice(html.indexOf("srcdoc="), html.indexOf("</iframe>"))).not.toContain("H4sI")
  }
}, 60_000)

test("no comment leaves that the person was not shown, as a link, a file or by command", async () => {
  const { ctx, target, task } = await commentedPlan()
  const { commentsMark } = unwrap(await shareState(ctx, target))
  expect((await sharePage(ctx, target, { commentsMark })).ok).toBe(true)
  // Written while the card was open.
  await addArtifactComment(ctx, task, "artifacts/page-plan.html", "Our margin is 40 %.")
  ship.requests.length = 0
  for (const made of [
    await sharePage(ctx, target, { commentsMark }),
    await sharedFile(ctx, target, { commentsMark }),
  ])
    expect(made).toMatchObject({ ok: false, error: { reason: "comments_changed" } })
  expect(ship.requests).toHaveLength(0)
  // Without comments there is nothing to look at; the fresh mark covers the new one.
  expect((await sharePage(ctx, target, { commentsMark, comments: false })).ok).toBe(true)
  const fresh = unwrap(await shareState(ctx, target))
  expect(fresh.comments).toHaveLength(2)
  const along = unwrap(await sharePage(ctx, target, { commentsMark: fresh.commentsMark }))
  expect(along.commentsMark).toBe(fresh.commentsMark)
  expect(await commentsIn(ship.pageOf(along.link.url))).toHaveLength(2)

  // The command reads the page first and sends what it read.
  let later = false
  const withLock: typeof ctx.fs.withLock = async (path, ...more) => {
    if (!later && path.includes("sharing-")) {
      later = true
      await addArtifactComment(ctx, task, "artifacts/page-plan.html", "Third")
    }
    return ctx.fs.withLock(path, ...more)
  }
  expect(await shareTarget({ ...ctx, fs: { ...ctx.fs, withLock } }, target, {})).toMatchObject({
    ...{ ok: false, error: { reason: "comments_changed" } },
  })
}, 60_000)

test("two designs whose names would meet both travel, each under a name of its own", async () => {
  const w = await person(ship)
  const { task, plan } = await planned(w)
  const designs = { "login-settings.html": "One", "login/Settings.html": "Two" }
  await mkdir(join(task.dir, "artifacts/login"), { recursive: true })
  for (const [name, words] of Object.entries(designs))
    await writeFile(join(task.dir, "artifacts", name), HTML(words))
  const shown = Object.keys(designs).map((name) => `\`\`\`artifact\nartifacts/${name}\n\`\`\``)
  const written = await readFile(plan, "utf8")
  await writeFile(plan, written.replace("## Summary\n", `## Summary\n\n${shown.join("\n\n")}\n`))
  const target = unwrap(await targetOfStop(w.ctx, task, "plan"))
  const { bundle } = unwrap(await readBundle(unwrap(await sharedFile(w.ctx, target)).html))
  const came = bundle?.designs.map((file) => [file.path, textOf(file).match(/One|Two/)?.[0]])
  expect(came).toEqual([
    ["login-settings.html", "One"],
    ["login-Settings-2.html", "Two"],
  ])
  const text = bundle?.documents.map(textOf).join("") ?? ""
  expect(text).toContain("designs/login-settings.html")
  expect(text).toContain("designs/login-Settings-2.html")
}, 60_000)

test("a launch's plan file that Share made brings its documents, its version and its kind", async () => {
  const [anna, ben] = [await commentedPlan(), await person(ship)]
  const { html } = unwrap(await sharedFile(anna.ctx, anna.target))
  const path = join(ben.root, SHARED_PLAN_FILE)
  await writeFile(path, html)
  const source = { kind: "file" as const, path, uploaded: true }
  const { task } = unwrap(await adoptPlan(ben.ctx, ben.repo, source, { type: "bugfix" }))
  expect(task).toMatchObject({ stage: "plan", type: "bugfix" })
  const record = await readAdoption(ben.ctx, task)
  expect(record).toMatchObject({ source: { kind: "shared" }, lineage: { round: 1 } })
  expect(record?.documents?.map(({ file }) => file)).toContain("original/plan.md")
  expect(
    (await sharedPage(ben.ctx, ben.repo.id, `task:${task.slug}/page-plan`))?.received?.comments,
  ).toHaveLength(1)

  // Any other page stays the person's own plan.
  const own = join(ben.root, "own.html")
  await writeFile(own, HTML("My own plan"))
  const mine = unwrap(await adoptPlan(ben.ctx, ben.repo, { kind: "file", path: own }))
  expect(await readAdoption(ben.ctx, mine.task)).toMatchObject({ source: { kind: "file" } })
}, 60_000)

test("a shared plan may be a whole page, and no prompt sends the agent to read it as a file", () => {
  const file = (name: string) => ({ name, size: HTML_PLAN_BYTES + 1, type: "text/html" })
  expect(pickProblem([file(SHARED_PLAN_FILE)], { plan: true })).toBeNull()
  expect(pickProblem([file("plan.html")], { plan: true })).toContain("4 MB")
  expect(uploadLimit(SHARED_PLAN_FILE)).toBe(uploadLimit("notes.txt"))

  const launch = {
    agent: "codex" as const,
    purpose: { kind: "new-task" as const, request: "from the plan someone shared with me." },
    launchFiles: [
      { name: SHARED_PLAN_FILE, path: "/runs/1/shared-plan.html" },
      { name: "notes.md", path: "/runs/1/notes.md" },
    ],
  }
  const launched = launchPrompt({ ...launch, sharedPlan: true })
  expect(launched).toContain("notes.md")
  expect(launched).not.toContain(SHARED_PLAN_FILE)
  // The person's own attachment may have that name too.
  expect(launchPrompt(launch)).toContain("/runs/1/shared-plan.html")

  const { command } = newTaskCommand(
    {
      ...{ agent: "other", model: "", effort: "high", where: "new", type: "feature" },
      fromPlan: `/home/me/attachments/${SHARED_PLAN_FILE}`,
    },
    "Keep the old invoice layout",
  )
  expect(command).toContain(`task start --from-plan '/home/me/attachments/${SHARED_PLAN_FILE}'`)
  expect(command).toContain("Keep the old invoice layout")
})

test("what Share copies opens the page when it is pasted as it is", () => {
  const link = "https://quiet-page-1.shipstatic.com/"
  expect(sharedIn(linkText(link))).toEqual({ link, rest: "" })
  expect(sharedIn(linkText(link, "slack water"))).toEqual({
    link,
    password: "slack water",
    rest: "",
  })
  expect(sharedIn(`Keep the old layout, see ${link}.`)).toEqual({
    link,
    rest: "Keep the old layout, see .",
  })
  expect(sharedIn("https://my.shipstatic.com/claim/1 and https://example.com")).toBeNull()
})
