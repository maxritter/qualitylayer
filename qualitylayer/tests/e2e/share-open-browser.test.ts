// Share and Open shared in the real App against the real server, with a stand-in that answers as
// ShipStatic does: a Plan and an artifact of two pages leave one project, a stranger reads them in a
// browser of their own, and the other project opens them, changes them and sends them back.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, realpath } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { BrowserContext, Locator, Page, Route } from "@playwright/test"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { addArtifactComment } from "../../src/core/gate/comment-places.ts"
import { resolveComments } from "../../src/core/gate/comments.ts"
import { open } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { linkText } from "../../src/core/share/link.ts"
import { listTasks, loadTask, registerProject } from "../../src/core/task/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { routeHash } from "../../src/ui/hooks-route-hash.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { shipstatic } from "../helpers/shipstatic.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const shots = process.env.QUALITYLAYER_DOCS_SHOTS
const PASSWORD = "tide table nine"

const drawn = (title: string, words: string, more = "") =>
  `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>body{font:16px/1.5 system-ui;margin:0;padding:32px;max-width:720px}</style></head><body><main><h1>${words}</h1>${more}</main></body></html>\n`
const planPage = (words: string) =>
  drawn("Plan", words, "<h2>What changes</h2><p>The flag prints the version and exits.</p>")

const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

type Project = Awaited<ReturnType<typeof project>>

async function project(env: Record<string, string>, cwd: string) {
  const ctx = realCtx({ env, cwd: await realpath(cwd) })
  const ref = value(await resolveRepo(ctx))
  await registerProject(ctx, ref)
  const load = async (task: string) => {
    const found = await loadTask(ctx, ref, task)
    if (found === null) throw new Error(`No task ${task}`)
    return found
  }
  return { ctx, ref, cwd: ctx.env.cwd(), load }
}

/** What a planner writes: the agreement, its agents' file and the drawn page; then it asks for approval. */
async function plans({ ctx, load }: Project, slug: string, words: string) {
  const task = await load(slug)
  const plan = join(task.dir, "01-plan.md")
  await mkdir(join(task.dir, "artifacts"), { recursive: true })
  await mkdir(join(task.dir, "agents"), { recursive: true })
  await Bun.write(join(task.dir, "artifacts/page-plan.html"), planPage(words))
  await Bun.write(plan, replaceBody(await ctx.fs.readFile(plan), TASK_PLAN))
  await Bun.write(join(task.dir, "agents/01-plan.md"), TASK_PLAN_AGENTS)
  value(await open(ctx, await load(slug), "01-plan.md"))
}

/** Two projects of one person, with an App, and a browser that reaches the stand-in for ShipStatic. */
async function start() {
  await ensureBuilt()
  const ship = shipstatic()
  const repo = await tmpRepo()
  Object.assign(repo.env, ship.env, {
    SHELL: "/bin/sh",
    QUALITYLAYER_CHROME: chrome as string,
    QUALITYLAYER_CODEX_BIN: fakePtyAgent(repo.root),
    QL_FAKE_EVENTS: join(repo.root, "events.jsonl"),
  })
  const harbour = join(repo.root, "harbour")
  await mkdir(harbour, { recursive: true })
  await Bun.$`git init -q && git commit -q --allow-empty -m start`.cwd(harbour).env({
    ...repo.env,
    ...{ GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t" },
    GIT_COMMITTER_EMAIL: "t@t",
  })
  const here = await project(repo.env, repo.repo)
  const there = await project(repo.env, harbour)
  const task = value(await startTaskCmd(here.ctx, ["Add a version flag", "--app"])) as {
    task: string
  }
  await plans(here, task.task, "Print the version")
  await writeTide(here, "High water at six")
  const server = await startCockpit(repo)
  const browser = await chromium.launch({
    ...{ executablePath: chrome as string, headless: true },
    // Nothing a page asks for leaves this computer.
    args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"],
  })
  const reach = async (context: BrowserContext) => {
    await context.route(/https:\/\/[^/]+\.shipstatic\.com\//, (route) => atShip(ship.url, route))
    return context
  }
  const context = await reach(
    await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }),
  )
  const page = await context.newPage()
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(await pairedUrl(`${server.base}/?token=${server.token}&in=app#/artifacts`))
  await skipWelcome(page)
  const close = async () => {
    await page.evaluate(async () => {
      const { runs } = await (await fetch("/api/agent-runs")).json()
      for (const { id, generation } of runs)
        await fetch(`/api/agent-runs/${id}/control`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "stop", generation }),
        })
    })
    await browser.close()
    await server.stop()
    ship.stop()
    await repo.cleanup()
  }
  return {
    ...{ ship, repo, here, there, slug: task.task, server, browser, page, errors },
    reach,
    close,
  }
}

type Setup = Awaited<ReturnType<typeof start>>

/** The browser's request for a ShipStatic address, answered by the stand-in. */
async function atShip(url: string, route: Route) {
  const request = route.request()
  const { hostname, pathname } = new URL(request.url())
  const answer = await fetch(`${url}/${hostname.split(".")[0]}${pathname}`, {
    method: request.method(),
    headers: await request.allHeaders(),
    redirect: "manual",
    ...(request.method() === "POST"
      ? { body: new Uint8Array(request.postDataBuffer() ?? []) }
      : {}),
  })
  // The browser follows a redirect past the route, so the page that says "go there" stands in for it.
  const onward = answer.status === 303
  await route.fulfill({
    status: onward ? 200 : answer.status,
    headers: { ...Object.fromEntries(answer.headers), "content-type": "text/html" },
    body: onward
      ? `<meta http-equiv="refresh" content="0;url=${answer.headers.get("location")}">`
      : Buffer.from(await answer.arrayBuffer()),
  })
}

async function writeTide({ cwd }: Project, words: string) {
  for (const [file, text] of [
    ["index.html", drawn("Tide table", words, '<p><a href="low.html">Low water</a></p>')],
    ["low.html", drawn("Low water", "Low water at noon")],
  ] as const) {
    const at = join(cwd, "docs/artifacts/tide", file)
    await mkdir(dirname(at), { recursive: true })
    await Bun.write(at, text)
  }
}

async function skipWelcome(page: Page) {
  const skip = page.locator(
    '[data-testid="tour"] button.skip, [data-testid="blocked"] .foot button',
  )
  await page.addLocatorHandler(skip, () => skip.first().click())
}

const goTo = async ({ page, server }: Setup, hash: string) => {
  await page.goto(`${server.base}/${hash}`)
  await page.reload()
}

const planHash = ({ ref }: Project, slug: string) =>
  routeHash({ view: "task", id: `${ref.id}~${slug}`, doc: "01-plan.md" })

/** The same view at both sizes and in both themes, for the person who looks at the pictures. */
async function shot(page: Page, name: string) {
  if (!shots) return
  for (const colorScheme of ["light", "dark"] as const)
    for (const [width, height] of [
      [1440, 900],
      [1024, 720],
    ] as const) {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(350)
      await page.screenshot({ path: join(shots, `${name}-${colorScheme}-${width}.png`) })
    }
  await page.emulateMedia({ colorScheme: "light" })
  await page.setViewportSize({ width: 1440, height: 900 })
}

/** Makes a link in the card that is on the screen; without a password when none is given. */
async function shareLink(page: Page, name: string, password?: string) {
  await page.getByTestId("share-trigger").click()
  const card = page.getByTestId("share-card")
  const again = card.getByRole("button", { name: "New link" })
  await webExpect(again.or(card.getByText(/^(The Plan page|The page|All \d)/))).toBeVisible()
  if (await again.isVisible()) {
    await webExpect(card.getByText("This link shows an older version")).toBeVisible()
    await shot(page, `${name}-changed`)
    await again.click()
  }
  if (password === undefined)
    await card.getByRole("radio", { name: "Anyone with the link" }).click()
  else await card.getByRole("textbox", { name: "Password" }).fill(password)
  await shot(page, `${name}-form`)
  await card.getByRole("button", { name: "Create link" }).click()
  const address = card.getByTestId("share-address")
  await webExpect(address).toBeVisible({ timeout: 60_000 })
  await shot(page, `${name}-ready`)
  const url = `https://${(await address.textContent())?.trim()}`
  await page.getByRole("button", { name: "Close share" }).click()
  return url
}

/** Open shared with this text pasted; resolves once the page was read, or with what is asked instead. */
async function openShared(at: Setup, text: string): Promise<Locator> {
  await goTo(at, "#/artifacts")
  await at.page.getByRole("button", { name: "Open shared" }).first().click()
  const dialog = at.page.getByTestId("open-shared")
  const field = dialog.getByRole("textbox", { name: "Link" })
  await field.evaluate((el, pasted) => {
    const data = new DataTransfer()
    data.setData("text/plain", pasted)
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, text)
  if ((await field.inputValue()) === "") await field.fill(text)
  return dialog
}

const facts = async (dialog: Locator) => {
  const found = dialog.getByTestId("shared-facts")
  await webExpect(found).toBeVisible({ timeout: 30_000 })
  return (await found.textContent()) ?? ""
}

async function into(page: Page, dialog: Locator, { cwd }: Project) {
  await dialog.getByRole("combobox", { name: "Project" }).click()
  await page
    .getByRole("option", { name: new RegExp(`${cwd.split("/").at(-1)}`) })
    .first()
    .click()
}

/** A fact in the task's first row, or behind the button for those that do not fit. */
async function openFact(page: Page, name: RegExp) {
  const fact = page.getByRole("button", { name })
  const more = page.getByTestId("more-facts")
  await webExpect(fact.or(more).first()).toBeVisible()
  if (!(await fact.isVisible())) await more.click()
  await fact.first().click()
}

async function withCodex(page: Page, card: Locator) {
  const agent = card.getByRole("combobox", { name: "New task: agent" })
  if ((await agent.textContent())?.includes("Codex")) return
  await agent.click()
  await page.getByRole("option", { name: /Codex/ }).click()
}

/** Somebody without QualityLayer: a browser of their own. */
async function stranger(at: Setup, url: string) {
  const context = await at.reach(await at.browser.newContext())
  const page = await context.newPage()
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(url)
  return { page, errors, context }
}

const slugs = async ({ ctx, ref }: Project) => (await listTasks(ctx, ref)).map(({ slug }) => slug)

let at: Setup
const on = chrome !== null || process.env.QUALITYLAYER_REQUIRE_RENDER === "1"
beforeAll(async () => {
  if (on) at = await start()
}, 120_000)
afterAll(async () => {
  if (on) await at.close()
})

test.skipIf(!on)(
  "a Plan goes out with a password, starts a task in the other project and comes back as its next version",
  async () => {
    const { page, here, there, slug } = at
    const task = await here.load(slug)
    await addArtifactComment(
      ...([here.ctx, task, "artifacts/page-plan.html", "Print the build date too?"] as const),
    )
    await goTo(at, planHash(here, slug))
    await webExpect(page.getByTestId("stop-page")).toBeVisible()
    const url = await shareLink(page, "plan-share", PASSWORD)

    // A stranger is asked for the password and reads the page; nothing in it runs.
    const guest = await stranger(at, url)
    await guest.page.locator('input[name="password"]').fill("not this one")
    await guest.page.keyboard.press("Enter")
    await webExpect(guest.page.getByRole("alert")).toContainText("Incorrect password")
    await guest.page.locator('input[name="password"]').fill(PASSWORD)
    await guest.page.keyboard.press("Enter")
    await webExpect(guest.page.getByRole("heading", { name: "Print the version" })).toBeVisible()
    await shot(guest.page, "stranger-plan")
    expect(guest.errors).toEqual([])
    expect(await guest.page.content()).not.toContain(at.repo.root)
    await guest.context.close()

    // Open shared asks for the password as well, and says when it is not the one.
    const locked = await openShared(at, url)
    await locked.getByLabel("Password", { exact: true }).fill("not this one")
    await locked.getByRole("button", { name: "Unlock" }).click()
    await webExpect(locked.getByRole("alert")).toContainText("That is not the password")
    await shot(page, "open-wrong-password")

    const dialog = await openShared(at, linkText(url, PASSWORD))
    expect(await facts(dialog)).toContain("Print the build date too?")
    await webExpect(dialog.getByRole("radio", { name: /Start from this plan/ })).toBeChecked()
    await shot(page, "open-plan")
    await dialog.getByRole("button", { name: "Continue in New task" }).click()
    const card = page.getByTestId("new-task")
    await webExpect(card.getByTestId("shared-facts")).toBeVisible()
    await into(page, card, there)
    await card.getByTestId("new-task-field").fill("Keep the old flag too.")
    await shot(page, "new-task-shared")
    await withCodex(page, card)
    await card.getByRole("button", { name: "Start from this plan" }).click()
    await webExpect.poll(() => slugs(there).then((all) => all.length)).toBe(1)
    const [copy = ""] = await slugs(there)
    const started = await there.load(copy)
    expect(started.stage).toBe("plan")
    await webExpect(card).toHaveCount(0)
    // The person's words stand in the task's request, which its planner reads.
    await page.getByText("Original request", { exact: true }).click()
    await webExpect(page.getByText("Keep the old flag too.").first()).toBeVisible()
    await shot(page, "task-from-shared")

    // The author goes on; the task that started from the plan takes the next version.
    await plans(here, slug, "Print the version and the date")
    await goTo(at, planHash(here, slug))
    await webExpect(page.getByTestId("stop-page")).toBeVisible()
    const second = await shareLink(page, "plan-share-again")
    const next = await openShared(at, second)
    expect(await facts(next)).toContain("version 2")
    await webExpect(next).toContainText(
      "Version 2 replaces version 1 in this task. Version 1 is kept.",
    )
    await shot(page, "open-plan-new-version")
    await next.getByRole("button", { name: "Update the task" }).click()
    await webExpect(next).toHaveCount(0)
    const original = join(started.dir, "original-plan.html")
    await webExpect.poll(() => Bun.file(original).text()).toContain("and the date")
    expect(await Bun.file(original).text()).not.toContain(at.repo.root)
    expect(await slugs(there)).toEqual([copy])
    await shot(page, "task-updated")

    // The other project changes it and sends it back.
    await plans(there, copy, "Print the version, the date and the commit")
    await goTo(at, planHash(there, copy))
    await webExpect(page.getByTestId("stop-page")).toBeVisible()
    // What came with it stands at the end of the plan they were sent, for the person too.
    await openFact(page, /The plan you were sent/)
    await page.getByRole("button", { name: "Open original plan" }).first().click()
    const sent = page.locator("iframe[title='Original plan']").last().contentFrame()
    await webExpect(sent.getByText("Comments that came with this plan")).toBeVisible()
    await webExpect(sent.getByText("Print the build date too?")).toBeVisible()
    await shot(page, "plan-you-were-sent")
    await page.keyboard.press("Escape")
    await page.keyboard.press("Escape")
    const returned = await shareLink(page, "plan-share-back")

    // It goes into the author's own task, which says first that she changed the page since.
    const mine = await here.load(slug)
    const changed = planPage("Print the version and the date, small")
    await Bun.write(join(mine.dir, "artifacts/page-plan.html"), changed)
    const back = await openShared(at, returned)
    expect(await facts(back)).toContain("version 3")
    await webExpect(back.getByTestId("shared-stands")).toContainText(
      `You changed it in “${mine.title}”`,
    )
    await webExpect(back.getByRole("radio", { name: /Start another task/ })).toBeChecked()
    await back.getByRole("radio", { name: /Update its task/ }).check({ force: true })
    await webExpect(back).toContainText("Version 2 is here, and you changed it since.")
    await shot(page, "open-plan-back")
    await back.getByRole("button", { name: "Update the task" }).click()
    await webExpect(back).toHaveCount(0)
    await webExpect(
      page.getByTestId("stop-page").locator("iframe").first().contentFrame().locator("h1"),
    ).toContainText("and the commit")
    await openFact(page, /comments? of yours/)
    await webExpect(page.getByTestId("stop-comments").first()).toBeVisible()
    await shot(page, "plan-came-back")
    expect(await slugs(here)).toEqual([slug])

    // Its planner reads what changed, quoted, brings the Plan in line and asks again; she approves.
    const told = await at.repo.run(["comments", "list", "--task", slug, "--json"], {
      env: at.repo.env,
    })
    const { comments } = JSON.parse(told.stdout) as {
      comments: { id: string; from_someone_else?: string }[]
    }
    const [comment] = comments.filter((each) => each.from_someone_else !== undefined)
    expect(comment?.from_someone_else).toContain("Before: Print the version and the date, small")
    expect(comment?.from_someone_else).toContain(
      "After: Print the version, the date and the commit",
    )
    expect(comment?.from_someone_else).toStartWith("Quoted:")
    const ids = comments.map(({ id }) => id)
    await resolveComments(here.ctx, mine, ids, "Taken into the Plan", true)
    value(await open(here.ctx, await here.load(slug), "01-plan.md"))
    expect((await here.load(slug)).stage).toBe("plan")
    await goTo(at, planHash(here, slug))
    await page.getByRole("button", { name: "Approve Plan", exact: true }).click()
    await page.getByRole("button", { name: "Approve & start", exact: true }).click()
    await webExpect.poll(async () => (await here.load(slug)).stage).toBe("implement")

    // Once approved it takes no other version, and says why.
    await goTo(at, planHash(there, copy))
    await webExpect(page.getByTestId("stop-page")).toBeVisible()
    await plans(there, copy, "Print everything")
    await page.reload()
    const late = await openShared(at, await shareLink(page, "plan-share-late"))
    await facts(late)
    await webExpect(late.getByTestId("shared-stands")).toContainText("approved already")
    await shot(page, "open-plan-late")
    expect(at.errors).toEqual([])
  },
  240_000,
)

test.skipIf(!on)(
  "an artifact of two pages goes out, is kept elsewhere, changed, and comes back over the first",
  async () => {
    const { page, here, there } = at
    const artifact = ({ ref }: Project, file: string) =>
      routeHash({ view: "artifact", project: ref.id, file })
    await goTo(at, artifact(here, "docs/artifacts/tide/index.html"))
    await webExpect(page.getByTestId("artifact-page")).toBeVisible()
    const url = await shareLink(page, "artifact-share")

    const guest = await stranger(at, url)
    await webExpect(guest.page.getByText("High water at six").first()).toBeVisible()
    await guest.page.getByText("Low water").first().click()
    await webExpect(guest.page.getByText("Low water at noon")).toBeVisible()
    await shot(guest.page, "stranger-artifact")
    expect(guest.errors).toEqual([])
    await guest.context.close()

    // This project has it already; the other one keeps a copy of its own.
    const dialog = await openShared(at, url)
    expect(await facts(dialog)).toContain("All 2 pages")
    await webExpect(dialog.getByTestId("shared-version")).toContainText(
      "This version is here already",
    )
    await into(page, dialog, there)
    await webExpect(dialog.getByTestId("shared-version")).toHaveCount(0)
    await shot(page, "open-artifact")
    await dialog.getByRole("button", { name: "Save as artifact" }).click()
    await webExpect(page.getByTestId("artifact-page")).toBeVisible()
    const copied = decodeURIComponent(page.url().split("#/artifact/")[1] ?? "")
    expect(copied).toContain("docs/artifacts/shared-tide")
    await shot(page, "opened-artifact")

    const file = copied.slice(copied.indexOf("docs/artifacts"))
    await Bun.write(
      join(there.cwd, file),
      drawn("Tide table", "High water at seven", '<p><a href="low.html">Low water</a></p>'),
    )
    await goTo(at, artifact(there, file))
    const back = await shareLink(page, "artifact-share-back")
    const next = await openShared(at, back)
    expect(await facts(next)).toContain("version 2")
    await into(page, next, here)
    await webExpect(next.getByRole("radio", { name: /New version of/ })).toHaveAttribute(
      "aria-checked",
      "true",
    )
    await shot(page, "open-artifact-new-version")
    await next.getByRole("button", { name: "Save as new version" }).click()
    await webExpect(page.getByTestId("artifact-page")).toBeVisible()
    await webExpect
      .poll(() => Bun.file(join(here.cwd, "docs/artifacts/tide/index.html")).text())
      .toContain("seven")
    expect(at.errors).toEqual([])
  },
  240_000,
)

test.skipIf(!on)(
  "an exported HTML file opens again, an ended link says so, and a page from elsewhere is no link",
  async () => {
    const { page, here, slug, ship } = at
    await goTo(at, planHash(here, slug))
    await page.getByTestId("share-trigger").click()
    await page.getByRole("radio", { name: "File", exact: true }).click()
    await shot(page, "plan-file")
    const waiting = page.waitForEvent("download")
    await page.getByRole("button", { name: "Export HTML" }).click()
    const saved = join(at.repo.root, "plan.html")
    await (await waiting).saveAs(saved)

    await goTo(at, "#/artifacts")
    await page.getByRole("button", { name: "Open shared" }).first().click()
    const dialog = page.getByTestId("open-shared")
    await dialog.getByTestId("shared-file").setInputFiles(saved)
    expect(await facts(dialog)).toContain("The Plan page")
    await shot(page, "open-file")
    await dialog.getByRole("button", { name: "See the page" }).click()
    const seen = page.locator("iframe").last().contentFrame()
    await webExpect(seen.getByRole("heading", { name: /Print the version/ })).toBeVisible()
    await shot(page, "open-file-page")
    await page.keyboard.press("Escape")

    const name = [...ship.sites.keys()].at(-1) as string
    ship.sites.clear()
    const ended = await openShared(at, `https://${name}.shipstatic.com`)
    await webExpect(ended.getByTestId("shared-problem")).toBeVisible()
    await shot(page, "open-ended")
    const elsewhere = await openShared(at, "https://example.com/plan.html")
    await webExpect(elsewhere.getByTestId("shared-problem")).toContainText("not a ShipStatic link")
    expect(at.errors).toEqual([])
  },
  180_000,
)
