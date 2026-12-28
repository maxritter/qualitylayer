import { expect, test } from "bun:test"
import { cp, readdir, rename } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { addArtifactThread } from "../../src/core/artifact/feedback.ts"
import { sourceRevision } from "../../src/core/artifact/workspace.ts"
import { buildRevision } from "../../src/core/gate/revision.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { recordScreen, screenSurfaces } from "../../src/core/review/screens.ts"
import { readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { loadTask } from "../../src/core/task/store-identity.ts"
import { realCtx } from "../../src/ctx.ts"
import { createMakekitFinder } from "../../src/ctx-real-makekit.ts"
import { artifactTools, showVariations } from "../helpers/artifactView.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { openFact } from "../helpers/task-facts.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect as playwrightExpect } from "../helpers/webExpect.ts"

// Five seconds are too few while the whole suite runs beside it.
const webExpect = playwrightExpect.configure({ timeout: 45_000 })

const chrome = findChrome()
const file = "artifacts/booking.html"
const story = "Pick shared times for linked visits"
const finding =
  "Linked visits such as lab before doctor, siblings back to back, or therapy series must be booked one by one, causing errors and calls."
const source = "ana_01M919BC8V4X9FDJS3RH78QPS3"
const html = `<!doctype html><meta charset="utf-8"><title>Booking</title><style>body{margin:0;padding:40px;font:18px/1.5 system-ui;background:#f4f8fc;color:#163852}main{padding:30px;background:white;border:1px solid #cad7e4}button{font:inherit;padding:12px}</style><main id="booking" data-screen-label="Booking"><h1>Booking together</h1><section id="choose" data-ql-state="Choose"><button id="shared-times">${story}</button></section><section id="confirmed" data-ql-state="Confirmed"><h2>Booking confirmed</h2><button id="departures">Compare departures</button></section></main>`

const chip = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" }).first()
const summary = (page: Page, title: string) =>
  page
    .locator(".av-product details")
    .filter({ has: page.locator("summary").filter({ hasText: title }) })

async function openApp(page: Page, cockpit: Cockpit, route: string) {
  await page.goto(await pairedUrl(`${cockpit.base}/?token=${cockpit.token}&in=app#${route}`))
  for (let i = 0; i < 60; i++) {
    const skip = page.locator('[data-testid="tour"] button.skip')
    const welcome = page.locator('[data-testid="blocked"] .foot button')
    if (await skip.isVisible()) await skip.click()
    if (await welcome.isVisible()) await welcome.click()
    if (await page.getByTestId("artifact-page").isVisible()) return
    await page.waitForTimeout(100)
  }
  throw new Error("The task artifact did not open")
}

async function linkMakekit(
  cockpit: Cockpit,
  project: string,
  dir: string,
  action: "link" | "switch" = "link",
) {
  const endpoint = `/api/projects/${encodeURIComponent(project)}/product/library`
  const post = (body: object) => ({ method: "POST", body: JSON.stringify(body) })
  const before = await cockpit.json(endpoint)
  const preview = await cockpit.json("/api/makekit/preview", post({ sourceDir: dir }))
  expect(preview.ok, JSON.stringify(preview.error)).toBe(true)
  const linked = await cockpit.json(
    endpoint,
    post({
      action,
      sourceDir: dir,
      sourceRevision: preview.revision,
      revision: before.revision,
    }),
  )
  expect(linked.ok, JSON.stringify(linked.error)).toBe(true)
  return linked
}

async function compareEditableCopy(page: Page, cockpit: Cockpit, project: string, dir: string) {
  const local = "Keep the local booking brief."
  const incoming = "Review the incoming MakeKit booking brief."
  await linkMakekit(cockpit, project, dir, "switch")
  const base = `${cockpit.base}/?in=app#/product/${encodeURIComponent(project)}`
  await page.goto(`${base}/prd`)
  await webExpect(page.getByTestId("product-prd-tab")).toBeVisible()
  await page.getByRole("tab", { name: "Brief & principles" }).click()
  await page.getByRole("radio", { name: "For agents" }).click()
  await webExpect(page.getByTestId("brief-content")).toContainText("Agent Brief")
  await page.getByRole("radio", { name: "For people" }).click()
  await chip(page, "Edit brief").click()
  await page.getByRole("textbox", { name: "Brief Markdown" }).fill(local)
  await chip(page, "Save brief").click()
  await webExpect(page.getByTestId("brief-content")).toContainText(local)
  const manifest = join(dir, "product.json")
  await Bun.write(
    manifest,
    JSON.stringify({ ...(await Bun.file(manifest).json()), brief: incoming }),
  )
  await page.getByRole("tab", { name: "MakeKit", exact: true }).click()
  await page.getByLabel("MakeKit folder path").fill(dir)
  await chip(page, "Compare").click()
  await webExpect(page.getByText("Keep local edit", { exact: true }).first()).toBeVisible()
  await page.getByText("Review changes", { exact: true }).first().click()
  const values = page.getByRole("region", { name: "MakeKit" }).locator("pre")
  await webExpect(values.nth(0)).toContainText(local)
  await webExpect(values.nth(1)).toContainText(incoming)
  await chip(page, "Product actions").click()
  await page.getByRole("menuitem", { name: "Check design" }).click()
  await webExpect(page.getByTestId("product-notice")).toBeVisible()
  await page.getByRole("tab", { name: /^Product map/ }).click()
  await webExpect(page.getByTestId("product-prd-tab")).toBeVisible()
}

// Keep the MakeKit input local and deterministic, including enough results to exercise scroll restoration.
async function bookingExample(dir: string) {
  const write = (file: string, value: unknown) =>
    Bun.write(join(dir, file), typeof value === "string" ? value : JSON.stringify(value))
  await write("product.json", {
    id: "prd_book",
    name: "Booking",
    brief: "Manage linked bookings",
    goals: [],
    targetUsers: "Families",
    designRules: "",
  })
  await write(
    "principles.md",
    "# Principles\n\n## 1. Show costs\n- Why: Trust\n- Check: Show total\n- Id: pri_1\n",
  )
  await write("tokens.json", { radius: 8, spacing: 4 })
  await write("fixtures.json", {})
  await write("components/cmp_btn.json", {
    id: "cmp_btn",
    name: "Button",
    shadcn: "Button",
    props: {},
  })
  await write("screens/scr_home.json", {
    id: "scr_home",
    name: "Pick times together",
    root: { id: "n1", kind: "stack" },
  })
  await write("flows/flw_main.json", {
    id: "flw_main",
    name: "Main",
    type: "master",
    status: "confirmed",
    steps: [{ id: "stp_1", screenId: "scr_home" }],
  })
  await write(
    "research/analyses/ana_booking.md",
    `---
id: ${source}
question: How do people book visits?
claims:
  - id: c26
    text: Private linked booking context
  - id: c27
    text: Parents need shared time slots
---
Research notes
`,
  )
  const insight = "ins_01M919HB79NG55BJYJA1ZFE70T"
  await write(
    "research/insights/ins-01M919HB79NG55BJYJA1ZFE70T.md",
    `---
id: ${insight}
basis:
  - "${source}#c26"
  - "${source}#c27"
implications: []
---
${finding}
`,
  )
  await write("prd/itm_epic.md", "---\nid: itm_epic\nkind: epic\n---\n# Booking\n")
  const addStory = (id: string, title: string, screen = "") =>
    write(
      `prd/${id}.md`,
      `---
id: ${id}
kind: story
parent: itm_epic
sources: [${screen}]
evidence: [${insight}]
---
# ${title}
Booking with family members.

## Acceptance criteria
- Show related visits
`,
    )
  for (let i = 0; i < 18; i++) await addStory(`itm_00${i}`, `Prepare linked visits ${i + 1}`)
  await addStory("itm_01M91ANQXKGHTFJTHMWAZ7E490", story, "scr_home")
  await addStory("itm_01M91BXW85R9QQN98PNMG490C0", "See requirements before booking linked visits")
}

// The App links a product only on a Mac that has MakeKit, as the person's own copy of it decides.
const makekit = await createMakekitFinder(homedir())()

test.skipIf(!chrome || !makekit)(
  "Canvas keeps the selected booking control while following an exact MakeKit claim and retaining a different excerpt",
  async () => {
    const repo = await tmpRepo()
    const sourceDir = join(repo.root, "vitalbook")
    const duplicate = join(repo.root, "duplicate")
    let cockpit: Cockpit | undefined
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
      await bookingExample(sourceDir)
      await cp(sourceDir, duplicate, { recursive: true })
      const findingPath = join(
        sourceDir,
        "research",
        "insights",
        "ins-01M919HB79NG55BJYJA1ZFE70T.md",
      )
      await Bun.write(
        findingPath,
        (await Bun.file(findingPath).text()).replace(
          "implications: []",
          `  - "${source}#c999"\nimplications: []`,
        ),
      )
      repo.env.QUALITYLAYER_CHROME = chrome as string
      repo.env.QUALITYLAYER_SESSION = "booking-roundtrip-owner"
      const started = await repo.run([
        "task",
        "start",
        "Compare departures for linked visits",
        "--app",
      ])
      expect(started.code, JSON.stringify(started.json)).toBe(0)
      const slug = String(started.json.task)
      const dir = await seedPlanWithArtifact(repo, slug)
      await Bun.write(join(dir, file), html)
      const ctx = realCtx({ env: repo.env, cwd: repo.repo })
      const checkout = await resolveRepo(ctx)
      if (!checkout.ok) throw new Error(checkout.error.message)
      const task = await loadTask(ctx, checkout.data, slug)
      if (!task) throw new Error("Missing booking task")
      const peopleNote = "Private people-only feedback about booking for relatives."
      await addArtifactThread(ctx, task, file, {
        for: "person",
        remark: peopleNote,
        quote: story,
      })

      cockpit = await startCockpit(repo)
      const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id
      if (!id) throw new Error("Missing fixture task")
      const project = id.split("~")[0] ?? ""
      browser = await chromium.launch({ executablePath: chrome as string, headless: true })
      const context = await browser.newContext({ viewport: { width: 1440, height: 980 } })
      const page = await context.newPage()
      page.setDefaultTimeout(45_000)
      await openApp(page, cockpit, `/task/${encodeURIComponent(id)}/${encodeURIComponent(file)}`)
      await compareEditableCopy(page, cockpit, project, duplicate)
      const linked = await linkMakekit(cockpit, project, sourceDir)
      const product = await cockpit.json(`/api/projects/${encodeURIComponent(project)}/product`)
      const analysis = (
        product.research as { id: string; claims: { id: string; text: string }[] }[]
      ).find((record) => record.id === source)
      const privateClaim = analysis?.claims.find((claim) => claim.id === "c26")?.text
      const planClaim = analysis?.claims.find((claim) => claim.id === "c27")?.text
      if (!privateClaim || !planClaim) throw new Error("Booking claims changed")
      const taskRoute = `/task/${encodeURIComponent(id)}`
      const artifactRoute = `${taskRoute}/${encodeURIComponent(file)}`
      await openApp(page, cockpit, artifactRoute)
      await showVariations(page)
      await page.frameLocator(".av-live iframe").locator("#shared-times").click()
      await webExpect(page.getByLabel("Selected text")).toHaveValue(story)
      await chip(page, "Product context").click()
      await webExpect(page.getByLabel("Find related records")).toHaveValue(story)
      const storyHit = summary(page, `${story} · story`)
      await storyHit.locator("summary").click()
      await storyHit.getByRole("button", { name: "Related records" }).click()
      const findingHit = summary(page, finding)
      await findingHit.locator("summary").click()
      await findingHit.getByRole("button", { name: "Related records" }).click()
      const privateHit = summary(page, "claim c26")
      await privateHit.locator("summary").click()
      await webExpect(privateHit).toContainText(privateClaim)
      await privateHit.getByRole("button", { name: "Attach to request" }).click()
      await webExpect(page.getByTestId("quick-ask")).toBeVisible()
      await page.keyboard.press("Escape")

      await chip(page, "Back to Product results").click()
      await chip(page, "Back to Product results").click()
      await webExpect(storyHit.locator("summary")).toBeVisible()
      await webExpect(page.getByLabel("Selected text")).toHaveValue(story)
      const activation = await linkMakekit(cockpit, project, duplicate)
      expect(activation.active).not.toEqual(linked.active)
      await storyHit.locator("summary").click()
      await storyHit.getByRole("button", { name: "Related records" }).click()
      await webExpect(page.getByRole("region", { name: "Actions" })).toContainText(
        "no longer matches the active Product",
      )
      await webExpect(page.getByLabel("Selected text")).toHaveValue(story)
      await linkMakekit(cockpit, project, sourceDir)
      const otherStory = "See requirements before booking linked visits"
      await page.getByLabel("Find related records").fill(otherStory)
      await chip(page, "Search Product").click()
      const otherHit = summary(page, `${otherStory} · story`)
      await otherHit.locator("summary").click()
      await otherHit.getByRole("button", { name: "Related records" }).click()
      await webExpect(findingHit.locator("summary")).toBeVisible()
      await webExpect(page.getByLabel("Selected text")).toHaveValue(story)
      await chip(page, "Screen map").click()
      await chip(page, "Open Confirmed").click()
      const live = page.frameLocator(".av-live iframe")
      await webExpect(live.locator("#departures")).toBeVisible()
      const currentBooking = await live.locator("#booking").screenshot()

      await chip(page, "Back to map").click()
      await chip(page, "Add Confirmed to canvas").click()
      await chip(page, "Product context").click()
      const query = page.getByLabel("Find related records")
      await query.fill(story)
      await chip(page, "Search Product").click()
      await storyHit.locator("summary").click()
      await storyHit.getByRole("button", { name: "Related records" }).click()
      await findingHit.locator("summary").click()
      await findingHit.getByRole("button", { name: "Related records" }).click()
      const chosen = summary(page, "claim c27")
      await chosen.locator("summary").click()
      await webExpect(chosen).toContainText(planClaim)
      await chosen.getByRole("button", { name: "Include in Plan" }).click()
      await chip(page, "Use in Plan").click()
      await webExpect(chip(page, "Copy reference")).toBeVisible({ timeout: 45_000 })
      const frozen = (await readdir(join(dir, "artifacts"))).filter((name) =>
        name.startsWith("selection-"),
      )
      expect(frozen).toHaveLength(1)
      const proof = await Bun.file(join(dir, "artifacts", frozen[0] ?? "")).text()
      expect(proof).toContain(planClaim)
      expect(proof).not.toContain(privateClaim)
      expect(proof).not.toContain(peopleNote)
      expect(proof).toContain(sourceRevision(html))
      expect(proof).toContain("Confirmed")
      expect(proof).not.toContain("Choose")
      expect(await Bun.file(join(dir, file)).text()).toBe(html)
      const planFile = join(dir, "01-plan.md")
      const plan = await Bun.file(planFile).text()
      const marker = `<!-- ql:artifact artifacts/${frozen[0]} -->`
      await Bun.write(
        planFile,
        plan
          .replace("<!-- ql:artifact builder-editor -->", marker)
          .replace(
            "| A1 | Run the built binary with `--version` | it prints exactly the version in package.json and exits 0 |",
            "| A1 | Open the Confirmed booking and select Compare departures | The approved Compare departures action remains available |",
          ),
      )
      const asked = await repo.run(["gate", "open", "plan"])
      expect(asked.json.ok, JSON.stringify(asked.json).slice(0, 900)).toBe(true)
      const appRoute = (fragment: string) => `${cockpit?.base}/?in=app#${taskRoute}/${fragment}`
      await page.goto(appRoute("01-plan.md"))
      const planEvidence = page.getByRole("region", { name: "Product evidence" })
      await webExpect(planEvidence).toContainText(planClaim)
      await webExpect(planEvidence).not.toContainText(privateClaim)
      await webExpect(page.locator("main")).not.toContainText(peopleNote)
      await page.goto(`${cockpit.base}/?in=app#/product/${encodeURIComponent(project)}/prd`)
      const productSearch = page.getByRole("searchbox", { name: "Search Product map" })
      await webExpect(productSearch.locator("..")).toHaveCSS("height", "36px")
      await productSearch.fill("linked visits")
      await chip(page, story).press("Enter")
      await chip(page, finding).click()
      await webExpect(page.getByText(`Source unavailable · ${source}#c999`)).toBeVisible()
      await chip(page, privateClaim).press("Enter")
      await webExpect(page.locator(".ql-prod-source-claim")).toHaveText(privateClaim)
      await chip(page, story).click()
      const screen = chip(page, "Pick times together")
      await screen.evaluate((node) => node.scrollIntoView({ block: "center" }))
      await screen.focus()
      const productScroll = page.locator(".ql-prod-scroll")
      const before = await productScroll.evaluate((node) => node.scrollTop)
      expect(before).toBeGreaterThan(0)
      // The App notes the position with the next drawn frame, which a person has always seen.
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done(true))),
          ),
      )
      await screen.press("Enter")
      await chip(page, "Back to Product").click()
      await webExpect(productSearch).toHaveValue("linked visits")
      await webExpect(screen).toBeFocused()
      await webExpect(chip(page, finding)).toBeVisible()
      expect(
        Math.abs((await productScroll.evaluate((node) => node.scrollTop)) - before),
      ).toBeLessThan(3)
      await page
        .getByTestId("story-row-itm_01M91ANQXKGHTFJTHMWAZ7E490")
        .getByRole("button", { name: "Add to board", exact: true })
        .click()
      await webExpect(
        page.getByRole("dialog").getByRole("textbox", { name: "Outcome" }),
      ).toHaveValue(story)
      await page.getByRole("dialog").locator(".bb-context-link").click()
      await webExpect(chip(page, /Open card B-/)).toBeVisible()
      await chip(page, finding).click()
      await chip(page, planClaim).click()
      await page.getByLabel("Link insight to idea").selectOption("B-1")
      await chip(page, "Link to idea").click()
      await webExpect(page.getByRole("dialog")).toContainText(planClaim)
      await webExpect(page.getByRole("dialog")).not.toContainText(privateClaim)
      const board = await cockpit.json(`/api/projects/${encodeURIComponent(project)}/board`)
      expect(
        (board.cards as { context: { ref: string; text: string }[] }[])[0]?.context,
      ).toContainEqual(
        expect.objectContaining({ ref: expect.stringContaining(`${source}#c27`), text: planClaim }),
      )

      const localDesign = "booking-draft"
      const created = await cockpit.json(
        `/api/projects/${encodeURIComponent(project)}/artifacts/${localDesign}/design/init`,
        { method: "POST", body: JSON.stringify({ title: "Booking draft" }) },
      )
      expect(created.ok, JSON.stringify(created.error)).toBe(true)
      await page.goto(
        `${cockpit.base}/?in=app#/product/${encodeURIComponent(project)}/prd/itm_01M91BXW85R9QQN98PNMG490C0`,
      )
      await chip(page, "Link existing design").click()
      const picker = page.getByRole("dialog", { name: "Link existing design" })
      await picker.getByRole("combobox", { name: /^Design/ }).selectOption(localDesign)
      await picker.getByRole("combobox", { name: /^Screen/ }).selectOption("scr_home")
      await chip(page, "Link design").click()
      await webExpect(
        page
          .getByTestId("story-row-itm_01M91BXW85R9QQN98PNMG490C0")
          .getByRole("button", { name: "Home", exact: true }),
      ).toBeVisible()
      const built = await runAgent(repo, "", { build: true, stopAt: "final" })
      expect(built.final.json.ok, JSON.stringify(built.final.json).slice(0, 900)).toBe(true)
      await rename(sourceDir, join(repo.root, "unavailable"))
      await page.goto(appRoute("01-plan.md"))
      await artifactTools(page).click()
      await page.getByRole("menuitem", { name: "Add to the Board" }).click()
      await page.waitForURL((url) => url.hash.startsWith(`#/board/${encodeURIComponent(project)}/`))
      const card = page.getByRole("dialog")
      const openTask = card.getByRole("button", { name: /Review the change|Open workflow task/ })
      await webExpect(openTask).toBeVisible()
      const taskBoard = await cockpit.json(`/api/projects/${encodeURIComponent(project)}/board`)
      const boardCards = taskBoard.cards as { task?: string; title: string }[]
      expect(boardCards.find((entry) => entry.task === id)?.title).toBe(task.title)
      expect(JSON.stringify(taskBoard.sources)).not.toContain(frozen[0] ?? "missing-selection")
      await openTask.click()
      await page.waitForURL((url) => url.hash.startsWith(`#${taskRoute}`))
      await page
        .getByRole("navigation", { name: "The task’s steps" })
        .getByRole("button", { name: "Plan", exact: true })
        .click()
      await webExpect(planEvidence).toContainText(planClaim)
      await webExpect(planEvidence).not.toContainText(privateClaim)
      await webExpect(page.locator("main")).not.toContainText(peopleNote)
      const selectedPreview = page.getByTestId("artifact-preview").filter({ has: planEvidence })
      await webExpect(selectedPreview).toHaveAttribute("data-file", `artifacts/${frozen[0]}`)
      const encoded = /<img[^>]+src="data:image\/png;base64,([A-Za-z0-9+/=]+)"/.exec(proof)?.[1]
      if (!encoded) throw new Error("Missing frozen selection PNG")
      const { displayed, frozenPicture } = await selectedPreview
        .locator(".dg-prv-view img")
        .evaluate(async (img: HTMLImageElement, encoded: string) => {
          await img.decode()
          const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))
          const frozen = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
          async function pixels(image: CanvasImageSource, width: number, height: number) {
            const canvas = new OffscreenCanvas(width, height)
            const ctx = canvas.getContext("2d")
            if (!ctx) throw new Error("Unable to read the rendered selection pixels")
            ctx.drawImage(image, 0, 0)
            const data = ctx.getImageData(0, 0, width, height).data
            return {
              width,
              height,
              digest: Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data))),
            }
          }
          return {
            displayed: await pixels(img, img.naturalWidth, img.naturalHeight),
            frozenPicture: await pixels(frozen, frozen.width, frozen.height),
          }
        }, encoded)
      expect(displayed).toEqual(frozenPicture)
      const verifyTask = await loadTask(ctx, checkout.data, slug)
      if (!verifyTask) throw new Error("Missing Verify task")
      const surface = (await screenSurfaces(ctx, verifyTask)).find(
        (candidate) => candidate.reference === `artifacts/${frozen[0]}`,
      )
      if (!surface) throw new Error("Verify has no exact frozen screen reference")
      await recordScreen(
        ctx,
        verifyTask,
        {
          key: surface.key,
          url: "about:blank",
          width: surface.width,
          theme: "light",
          artifactDigest: surface.artifactDigest,
          buildRevision: await buildRevision(ctx, verifyTask),
          run: "booking-roundtrip",
          step: "A1",
          mode: "scripted",
          outcome: "captured",
        },
        currentBooking,
      )
      await page.goto(appRoute("03-verify.md"))
      const verify = page.getByTestId("screen-compare")
      const backToVerify = chip(page, "Back to Verify")
      await backToVerify.or(page.getByTestId("task-facts")).first().waitFor()
      if (await backToVerify.isVisible()) await backToVerify.click()
      // The recorded screen stands beside its design, one click below the page's facts.
      await openFact(page, "stop-screens")

      await webExpect(verify.getByRole("region", { name: "Product evidence" })).toContainText(
        planClaim,
      )
      await webExpect(verify).not.toContainText(privateClaim)
      await webExpect(verify).not.toContainText(peopleNote)
      await page.getByTestId("verify-annotate-toggle").click()
      await page.getByTestId("verify-screen-annotator-overlay").click()
      const annotation = "Use the approved Compare departures action after the confirmation."
      await page.getByRole("textbox", { name: "Your comment" }).fill(annotation)
      await chip(page, "Add pin").click()
      await webExpect(page.getByTestId("verify-annotation-tray")).toContainText(annotation)
      const posted = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" && response.url().endsWith("/verify-feedback"),
      )
      await chip(page, "Send 1 change").click()
      const feedback = await posted
      const threads = await cockpit.json(
        `/api/tasks/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(file)}/feedback/threads`,
      )
      expect(threads.threads).toMatchObject([
        { comments: [{ for: "person", quote: story, remark: peopleNote }] },
      ])
      expect(feedback.request().postData()).toContain(surface.key)
      expect(await feedback.json()).toMatchObject({
        ok: true,
        wake: { status: "queued-for-external" },
      })
      await webExpect(
        page.getByText("Feedback saved. It will reach the task owner when they reconnect."),
      ).toBeVisible()
      expect(
        (await readPendingWakes(ctx, verifyTask)).some(
          (item) =>
            item.trigger.kind === "feedback-batch" && item.trigger.summary?.includes(surface.key),
        ),
      ).toBe(true)
    } finally {
      await browser?.close()
      await cockpit?.stop()
      repo.cleanup()
    }
  },
)

test.skipIf(!chrome)(
  "a local Library section deep link round-trips through Board without rewriting its source",
  async () => {
    const repo = await tmpRepo()
    let cockpit: Cockpit | undefined
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
      const started = await repo.run(["task", "start", "Use the existing booking guide", "--app"])
      expect(started.code, JSON.stringify(started.json)).toBe(0)
      const taskFolder = await seedPlanWithArtifact(repo, String(started.json.task))
      await Bun.write(join(taskFolder, file), html)
      const draft = ".qualitylayer/artifacts/booking-guide/index.html"
      const config = JSON.stringify({
        v: 1,
        title: "Booking guide",
        purpose: "Read a shared section",
      })
      await Bun.write(
        join(repo.repo, ".qualitylayer/artifacts/booking-guide/artifact.json"),
        config,
      )
      await Bun.write(join(repo.repo, draft), html)
      cockpit = await startCockpit(repo)
      const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id
      if (!id) throw new Error("Missing fixture task")
      const project = id.split("~")[0] ?? ""
      const endpoint = `/api/projects/${encodeURIComponent(project)}/board`
      const board = await cockpit.json(endpoint)
      const idea = await cockpit.json(endpoint, {
        method: "POST",
        body: JSON.stringify({
          op: "create",
          title: "Review booking wording",
          revision: board.revision,
        }),
      })
      expect(idea.ok, JSON.stringify(idea.error)).toBe(true)
      browser = await chromium.launch({ executablePath: chrome as string, headless: true })
      const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 980 } })
      const ownerPage = await ownerContext.newPage()
      ownerPage.setDefaultTimeout(45_000)
      const target = `/artifact/${encodeURIComponent(project)}/${encodeURIComponent(draft)}/booking`
      const relativeLink = `#/artifact/${encodeURIComponent(project)}/${encodeURIComponent(draft)}/booking`
      await openApp(ownerPage, cockpit, target)
      await chip(ownerPage, "Back to Artifacts").click()
      const filter = ownerPage.getByRole("searchbox", { name: "Find an artifact" })
      await filter.fill("Booking guide")
      await chip(ownerPage, "Add Booking guide to favorites").click()
      await webExpect(ownerPage.getByRole("region", { name: "Favorites" })).toContainText(
        "Booking guide",
      )
      await ownerPage.goto(`${cockpit.base}/?in=app${relativeLink}`)
      await artifactTools(ownerPage).click()
      await ownerPage.getByRole("menuitem", { name: "Open on the Board" }).click()
      await chip(ownerPage, "Add to idea").click()
      await chip(ownerPage, /Review booking wording/).click()
      await webExpect(ownerPage.getByRole("dialog")).toBeVisible()
      await ownerPage
        .getByRole("dialog")
        .locator(".bb-context-link")
        .getByText("Booking guide", { exact: true })
        .click()
      await ownerPage.waitForURL((url) => url.hash === relativeLink)
      await webExpect(
        ownerPage
          .frameLocator("iframe.dg-frame")
          .getByRole("heading", { name: "Booking together" }),
      ).toBeVisible()
      const linked = await cockpit.json(endpoint)
      expect(linked.cards).toMatchObject([
        { context: [{ kind: "artifact", ref: draft, section: "booking" }] },
      ])
      const sharedPage = await ownerPage.context().newPage()
      await sharedPage.goto(`${cockpit.base}/?in=app${relativeLink}`)
      await webExpect(
        sharedPage
          .frameLocator("iframe.dg-frame")
          .getByRole("heading", { name: "Booking together" }),
      ).toBeVisible()
      await sharedPage.goto(
        `${cockpit.base}/?in=app#/task/${encodeURIComponent(id)}/${encodeURIComponent(file)}`,
      )
      await webExpect(
        sharedPage
          .frameLocator("iframe.dg-frame")
          .getByRole("heading", { name: "Booking together" }),
      ).toBeVisible()
      expect(await Bun.file(join(repo.repo, draft)).text()).toBe(html)
      expect(
        await Bun.file(
          join(repo.repo, ".qualitylayer/artifacts/booking-guide/artifact.json"),
        ).text(),
      ).toBe(config)
      expect(await Bun.file(join(taskFolder, file)).text()).toBe(html)
    } finally {
      await browser?.close()
      await cockpit?.stop()
      repo.cleanup()
    }
  },
)
