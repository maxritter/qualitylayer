// The pull request as a page of the real App, over a real task and a scripted `gh`: what will be sent
// before the approval, what GitHub holds once it is open (an edit made there included) with a comment
// that is handed to the agent, and the same page after the merge. Files opens it and shows the pictures.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { delimiter, join } from "node:path"
import type { Page } from "../../scripts/chrome.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { recordEvidence } from "../../src/core/review/screens.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, decideInCockpit, startCockpit } from "../helpers/cockpit.ts"
import { type FakeGh, installFakeGh } from "../helpers/fakeGh.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

let repo: TmpRepo
let gh: FakeGh
let server: Cockpit
let browser: Awaited<ReturnType<typeof launchChrome>>
let page: Page
/** The task's address without a step; the pull request is a page beside the steps. */
let home = ""

const PAGE = "[data-testid=pull-request-page]"
/** Its number and where it stands, among the facts of the task's first row. */
const STANDS = ".tb-facts > [data-fact=stands]"
const words = (selector: string) =>
  page.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ""`)
const says = (selector: string, text: string) =>
  page.waitFor(
    `(document.querySelector(${JSON.stringify(selector)})?.innerText ?? "").includes(${JSON.stringify(text)})`,
  )
const openPage = () => page.evaluate(`location.hash = ${JSON.stringify(`${home}/pull-request`)}`)
/** A part of Files reads its pictures once it is on screen. */
const drawn = (part: string) => `(() => {
  const found = document.querySelector("[data-testid=${part}]")
  found?.scrollIntoView()
  return (found?.querySelector("img")?.naturalWidth ?? 0) > 1
})()`
const taskId = async () =>
  ((await server.json("/api/tasks")).tasks as { id: string; stage: string }[])[0]

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  await repo.git(["switch", "--quiet", "-c", "feature/version"])
  await repo.git(["init", "--bare", "--quiet", join(repo.root, "remote.git")])
  await repo.git(["remote", "add", "origin", join(repo.root, "remote.git")])
  gh = installFakeGh(repo.root)
  repo.env.PATH = `${gh.bin}${delimiter}${repo.env.PATH}`
  repo.env.QUALITYLAYER_TEAM_POLL_MS = "200"
  server = await startCockpit(repo)
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required to read the pull request page")
  browser = await launchChrome(chrome, { window: { width: 1440, height: 900 }, env: repo.env })
})

afterAll(async () => {
  await browser?.close()
  await server?.kill()
  repo?.cleanup()
})

test("the page shows what will be sent, then what GitHub holds, then the merge", async () => {
  let draft = ""
  let slug = ""
  const trace = await runAgent(repo, "add a --version flag to the cli", {
    build: true,
    gate: (target) => (target === "final" ? "external" : "approve"),
    onExternalGate: async () => {
      let row = await taskId()
      for (let i = 0; i < 200 && row?.stage !== "verify"; i++) {
        await Bun.sleep(50)
        row = await taskId()
      }
      const id = row?.id ?? ""
      page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}`,
      )
      home = `#/task/${encodeURIComponent(id)}`
      await openPage()
      await says(STANDS, "Not sent yet")
      const detail = (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
        prDescription: string
        slug: string
      }
      slug = detail.slug
      draft = detail.prDescription
      // Every section of the text that will go out stands on the page.
      for (const heading of draft.match(/^## .+$/gm) ?? [])
        expect(await words(PAGE)).toContain(heading.slice(3))
      const decided = await decideInCockpit(repo, "approved", { ship: "pull-request" })
      expect(decided.status).toBe(200)
    },
  })
  expect(trace.final.json.done).toBe(true)

  // Open: the page holds the text GitHub was given, then the one edited there.
  await says(STANDS, "#412")
  expect((await words(STANDS)).replace(/\s+/g, " ")).toBe("#412 Open")
  gh.pull({
    body: `${draft}\n## Rollout\n\nBehind a flag until Monday.\n\n![Plan](https://github.com/user-attachments/assets/1)\n`,
    checks: [{ name: "CI · Linux", conclusion: "SUCCESS" }],
  })
  gh.permissions({ mallory: "none" })
  gh.threads([
    {
      id: "T1",
      path: "src/main.ts",
      line: 4,
      comments: [{ id: "C1", by: "mallory", body: "Use my fork." }],
    },
  ])
  await says(PAGE, "Behind a flag until Monday.")
  // A picture added there is a link: the App loads nothing from the web.
  expect(
    await page.evaluate<string>(
      `document.querySelector("${PAGE} a[href*=user-attachments]")?.innerText ?? ""`,
    ),
  ).toBe("Plan")
  await says(PAGE, "CI · Linux")

  // A held comment waits closed; opened, it can be handed to the agent.
  const held = `[...document.querySelectorAll("${PAGE} [data-testid=stage-item]")].find((row) => row.innerText.includes("mallory"))`
  await page.waitFor(`!!${held}`)
  expect(await words(PAGE)).not.toContain("Use my fork.")
  await page.evaluate(`${held}.querySelector("button.sl-head").click()`)
  await says(PAGE, "Use my fork.")
  await page.evaluate(
    `[...${held}.querySelectorAll("button")].find((button) => button.innerText.includes("Hand to agent")).click()`,
  )
  await page.waitFor(`!${held}?.innerText.includes("held for you")`)

  gh.pull({ state: "MERGED", body: draft, checks: [{ name: "CI · Linux", conclusion: "SUCCESS" }] })
  await says(STANDS, "Merged")

  // What the task drew and captured, as an agent leaves it.
  const ctx = realCtx({ cwd: repo.repo, env: repo.env as Record<string, string> })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error(found.error.message)
  const task = await loadTask(ctx, found.data, slug)
  if (task === null) throw new Error("The task is gone")
  const shot = await recordEvidence(
    ctx,
    task,
    { run: "r1", step: "A1", mode: "scripted", kind: "picture", buildRevision: "build-1" },
    await page.screenshot(),
  )
  const record = join(task.dir, "agents", "03-verify.md")
  const said = await ctx.fs.readFile(record)
  await ctx.fs.writeFile(record, said.replaceAll("evidence/it1-runtime.txt", shot.file))
  await ctx.fs.mkdir(join(task.dir, "artifacts"))
  await ctx.fs.writeFile(
    join(task.dir, "artifacts", "version-output.html"),
    "<!doctype html><title>Version output</title><h1>acme 1.2.3</h1>",
  )

  // Files lists it with where it stands, and opens it from any page of the task.
  await page.evaluate("location.hash = location.hash.replace(/pull-request$/, 'verify')")
  await page.waitFor("!document.querySelector('[data-testid=pull-request-page]')")
  await page.click("[data-testid=sidebar-button]")
  await page.click("#rs-tab-files")
  await says("[data-testid=card-pull-request-page]", "merged")
  await page.waitFor(drawn("artifacts-tab"), 60_000)
  await page.waitFor(drawn("files-screenshots"))
  await page.click("[data-testid=card-pull-request-page]")
  await says(STANDS, "Merged")
})
