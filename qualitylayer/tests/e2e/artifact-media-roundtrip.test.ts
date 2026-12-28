import { expect, test } from "bun:test"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { showVariations } from "../helpers/artifactView.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
async function entered(view: Page) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await view.locator('[data-testid="tour"] button.skip').isVisible())
      await view.locator('[data-testid="tour"] button.skip').click()
    if (await view.locator('[data-testid="blocked"] .foot button').isVisible())
      await view.locator('[data-testid="blocked"] .foot button').click()
    if (await view.locator('[data-testid="artifact-page"]').isVisible()) return
    await view.waitForTimeout(100)
  }
  throw new Error("The actual App artifact viewer did not open")
}

test.skipIf(!chrome)(
  "A8 reopens a deck and data page, preserving the kit, notes and source after wording edits",
  async () => {
    const repo = await tmpRepo()
    const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
    let server: Awaited<ReturnType<typeof startCockpit>> | undefined
    try {
      const kit = '---\ncolors:\n  accent: "#19395a"\n  accent-dark: "#bddcff"\n---\n# Booking\n'
      await Bun.write(join(repo.repo, "DESIGN.md"), kit)
      const guide = String((await repo.run(["artifact", "guide"])).json.instructions)
      expect(guide).toContain("presenter notes")
      expect(guide).toContain("units")
      const scaffold = await repo.run([
        "artifact",
        "new",
        "visits-starter",
        "--purpose",
        "Review the schedule",
      ])
      expect(scaffold.json.ok).toBe(true)
      const starter = await Bun.file(join(repo.repo, "docs/artifacts/visits-starter.html")).text()
      const primary = starter.match(/--ql-accent:\s*(#[\da-f]+);/i)?.[1]
      expect(primary).toBe("#19395a")
      expect(starter).toContain("--ql-accent: #bddcff;")
      const made = await repo.run(["task", "start", "Check the visit schedule"])
      const folder = await seedPlanWithArtifact(repo, String(made.json.task))
      const pages = [
        {
          name: "deck",
          width: 1600,
          body: '<section id="visits" style="width:1600px;height:900px"><h1>Review visits</h1><p>First slide</p><aside hidden>Presenter notes: confirm availability</aside></section><section id="next"><h1>Next slide</h1></section>',
        },
        {
          name: "data",
          width: 1200,
          body: '<section id="visits"><h1>Review visits</h1><table><caption>Source: appointment log · Q4</caption><tbody><tr><th>Visits</th><td>12,350 visits</td></tr><tr><th>Missing</th><td>No data</td></tr></tbody></table></section>',
        },
      ]
      const html = (width: number, body: string) =>
        '<!doctype html><html><head><title>Visits</title><meta name="viewport" content="width=' +
        width +
        '"><style>body{margin:0;font:24px/1.5 system-ui}h1{color:var(--ql-accent)}:root{--ql-accent:' +
        primary +
        "}</style></head><body>" +
        body +
        "</body></html>"
      for (const sample of pages)
        await Bun.write(
          join(folder, "artifacts", `${sample.name}.html`),
          html(sample.width, sample.body),
        )
      server = await startCockpit(repo)
      const id = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]?.id
      if (!id) throw Error("No task")
      const view = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
      view.setDefaultTimeout(45_000)
      for (const sample of pages) {
        const file = `artifacts/${sample.name}.html`
        const original = html(sample.width, sample.body)
        const url = await pairedUrl(
          server.base +
            "/?token=" +
            server.token +
            "&in=app#/task/" +
            encodeURIComponent(id) +
            "/" +
            encodeURIComponent(file),
        )
        await view.goto(url)
        await entered(view)
        const frame = view.frameLocator('[data-testid="artifact-page"] iframe.dg-frame')
        await webExpect(frame.locator("h1").first()).toHaveText("Review visits")
        await webExpect(frame.locator("h1").first()).toHaveCSS("color", "rgb(25, 57, 90)")
        await showVariations(view)
        await view.getByRole("button", { name: "Review visits", exact: true }).click()
        await view.getByLabel("Selected text").fill("Your visits")
        await view.getByRole("button", { name: "Apply text", exact: true }).click()
        await webExpect(view.getByRole("region", { name: "Inside", exact: true })).toContainText(
          "Your visits",
        )
        expect(await Bun.file(join(folder, file)).text()).toBe(
          original.replace("Review visits", "Your visits"),
        )
        await view.reload()
        await entered(view)
        await webExpect(frame.locator("h1").first()).toHaveText("Your visits")
        await webExpect(frame.locator("h1").first()).toHaveCSS("color", "rgb(25, 57, 90)")
        if (sample.name === "deck") {
          await webExpect(frame.locator("#visits")).toHaveCSS("width", "1600px")
          await webExpect(frame.locator("#visits")).toHaveCSS("height", "900px")
          await webExpect(frame.locator("aside")).toBeHidden()
          await webExpect(frame.locator("#next")).toHaveText("Next slide")
        } else {
          await webExpect(frame.locator("caption")).toContainText("appointment log · Q4")
          await webExpect(frame.getByRole("cell").first()).toHaveText("12,350 visits")
          await webExpect(frame.getByRole("cell").last()).toHaveText("No data")
        }
      }
      expect(await Bun.file(join(repo.repo, "DESIGN.md")).text()).toBe(kit)
    } finally {
      await browser.close()
      await server?.stop()
      repo.cleanup()
    }
  },
)
