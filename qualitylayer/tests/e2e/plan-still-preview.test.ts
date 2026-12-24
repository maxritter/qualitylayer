import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { parseArtifactReference } from "../../src/core/artifact/reference.ts"
import { artifactReferenceRevision } from "../../src/core/artifact/reference-source.ts"
import { sourceRevision } from "../../src/core/artifact/workspace.ts"
import { planAssetFile } from "../../src/core/plan-assets.ts"
import { realCtx } from "../../src/ctx.ts"
import { freezeSelection } from "../../src/server/canvas-selection.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { BUILDER_EDITOR_ARTIFACT, seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect as browserExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()

test.skipIf(!chrome)(
  "the live Plan shows a frozen selection and its evidence without an idle frame",
  async () => {
    const repo = await tmpRepo()
    const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
    const view = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    let cockpit: Awaited<ReturnType<typeof startCockpit>> | undefined
    try {
      repo.env.QUALITYLAYER_CHROME = chrome as string
      const started = await repo.run(["task", "start", "Frozen booking selection"])
      expect(started.code).toBe(0)
      const folder = await seedPlanWithArtifact(repo, String(started.json.task))
      const planFile = join(folder, "01-plan.md")
      await view.setContent(
        '<main style="padding:40px;background:#dbeafe"><h1>Booking for Leo</h1><p>Confirm the patient before paying.</p></main>',
      )
      const image = (await view.locator("main").screenshot()).toString("base64")
      const selection = freezeSelection(
        {
          name: "Booking for Leo",
          frame: "chosen",
          revision: "example",
          width: 1280,
          theme: "light",
          source: "original",
          section: "confirmation",
        },
        {
          image: `data:image/png;base64,${image}`,
          digest: sourceRevision(image),
          packedRevision: "example",
        },
        [
          {
            ref: "product:sample",
            title: "Name the patient",
            role: "principle",
            text: "Show the selected person on every booking step.",
          },
        ],
      )
      const reference = `artifacts/${selection.name}.html#confirmation`
      const regular = "artifacts/builder-editor.html#saved"
      const fallback = "artifacts/builder-editor.html#saving"
      await Bun.write(join(folder, "artifacts", `${selection.name}.html`), selection.html)
      await Bun.write(
        planFile,
        (await Bun.file(planFile).text()).replace(
          "<!-- ql:artifact builder-editor -->\n<!-- /ql:artifact -->",
          [reference, regular, fallback]
            .map((ref) => `<!-- ql:artifact ${ref} -->\n<!-- /ql:artifact -->`)
            .join("\n\n"),
        ),
      )
      const ordinary = parseArtifactReference(regular)
      if (!ordinary) throw new Error("Missing ordinary reference")
      const ctx = realCtx({ env: repo.env, cwd: repo.repo })
      const originalRevision = await artifactReferenceRevision(
        ctx,
        { taskDir: folder, repoRoot: repo.repo },
        ordinary,
      )
      const regularPicture = planAssetFile(ordinary, originalRevision)
      await mkdir(join(folder, "assets"))
      await view.setContent(BUILDER_EDITOR_ARTIFACT)
      const regularPng = await view.locator("#saved").screenshot()
      await Bun.write(join(folder, regularPicture), regularPng)
      expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
      cockpit = await startCockpit(repo)
      const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string }[]
      const id = tasks[0]?.id as string
      const still = `/api/tasks/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(reference)}/plan-still`
      const accepted = await cockpit.api(still)
      expect(accepted.headers.get("content-type")).toBe("image/png")
      expect(Buffer.from(await accepted.arrayBuffer()).toString("base64")).toBe(image)
      const unselected = still.replace("%23confirmation", "%23another")
      expect((await cockpit.api(unselected)).status).toBe(404)
      const ordinaryResponse = await cockpit.api(
        still.replace(encodeURIComponent(reference), encodeURIComponent(regular)),
      )
      expect(Buffer.from(await ordinaryResponse.arrayBuffer()).toString("base64")).toBe(
        regularPng.toString("base64"),
      )
      expect(
        (
          await cockpit.api(
            still.replace(encodeURIComponent(reference), encodeURIComponent(fallback)),
          )
        ).status,
      ).toBe(204)

      await view.goto(
        await pairedUrl(
          `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/01-plan.md`,
        ),
      )
      const preview = view
        .getByTestId("artifact-preview")
        .filter({ has: view.getByRole("button", { name: /Enlarge/ }) })
        .first()
      await view
        .locator('[data-testid="tour"] button.skip')
        .click({ timeout: 1500 })
        .catch(() => undefined)
      await view
        .locator('[data-testid="blocked"] .foot button')
        .click({ timeout: 1500 })
        .catch(() => undefined)
      await browserExpect(preview).toBeVisible({ timeout: 45_000 })
      await browserExpect(preview.locator('img[src^="blob:"]').first()).toBeVisible()
      await browserExpect(preview.locator("iframe")).toHaveCount(0)
      await browserExpect(preview.getByRole("region", { name: "Product evidence" })).toContainText(
        "Show the selected person on every booking step.",
      )
      const enlarge = preview.getByRole("button", { name: /Enlarge/ })
      await enlarge.focus()
      await view.keyboard.press("Enter")
      const overlay = view.getByTestId("artifact-preview-overlay")
      await browserExpect(overlay).toBeVisible()
      await browserExpect(overlay.frameLocator("iframe").locator("#confirmation")).toContainText(
        "Show the selected person on every booking step.",
      )
      await view.keyboard.press("Escape")
      await browserExpect(overlay).toHaveCount(0)
      await browserExpect(enlarge).toBeFocused()
      await browserExpect(preview.locator("iframe")).toHaveCount(0)
      if (process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR)
        await view.screenshot({
          path: join(process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR, "plan-retained-still.png"),
        })

      await Bun.write(
        join(folder, "artifacts", `${selection.name}.html`),
        selection.html.replace("every booking step", "confirmation only"),
      )
      expect((await cockpit.api(still)).status).toBe(404)
      expect((await cockpit.api(`${still}?evidence=1`)).status).toBe(404)
    } finally {
      await browser.close()
      await cockpit?.stop()
      repo.cleanup()
    }
  },
)

test.skipIf(!chrome)(
  "A9 Confirmed and Plan → Embedded designs open from stills, accept anchored notes and restore scroll",
  async () => {
    const repo = await tmpRepo()
    const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
    let server: Awaited<ReturnType<typeof startCockpit>> | undefined
    try {
      repo.env.QUALITYLAYER_CHROME = chrome as string
      const started = await repo.run(["task", "start", "Check the exact two screens"])
      const folder = await seedPlanWithArtifact(repo, String(started.json.task))
      const plan = join(folder, "01-plan.md")
      const sections = [
        ["confirmed", "Confirmed", "Back to walks"],
        ["embedded", "Plan · Embedded designs", "Open design"],
      ] as const
      const html =
        "<html><title>Booking</title><style>body{margin:0}section{padding:48px;height:340px}button{padding:18px}</style><body>" +
        sections
          .map(
            ([key, title, button]) =>
              '<section id="' +
              key +
              '" data-screen-label="' +
              title +
              '" data-ql-state="' +
              title +
              '"><h1>' +
              title +
              "</h1><button>" +
              button +
              "</button></section>",
          )
          .join("") +
        "</body></html>"
      await Bun.write(join(folder, "artifacts", "booking.html"), html)
      await Bun.write(
        plan,
        (await Bun.file(plan).text()).replace(
          "<!-- ql:artifact builder-editor -->\n<!-- /ql:artifact -->",
          sections
            .map(
              ([key]) =>
                "<!-- ql:artifact artifacts/booking.html#" + key + " -->\n<!-- /ql:artifact -->",
            )
            .join("\n\n"),
        ),
      )
      expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
      server = await startCockpit(repo)
      const id = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]?.id
      if (!id) throw Error("Missing task")
      const view = await browser.newPage({ viewport: { width: 1440, height: 950 } })
      view.setDefaultTimeout(45_000)
      await view.goto(
        await pairedUrl(
          server.base +
            "/?token=" +
            server.token +
            "&in=app#/task/" +
            encodeURIComponent(id) +
            "/01-plan.md",
        ),
      )
      for (const selector of [
        '[data-testid="tour"] button.skip',
        '[data-testid="blocked"] .foot button',
      ])
        await view
          .locator(selector)
          .click({ timeout: 1000 })
          .catch(() => {})
      const screens = view.getByTestId("stop-document").getByTestId("artifact-preview")
      await browserExpect(screens).toHaveCount(2)
      for (const [key, title, label] of sections) {
        const preview = screens.and(view.locator('[data-focus-section="' + key + '"]'))
        await preview.scrollIntoViewIfNeeded()
        await browserExpect(preview.locator(".shot img")).toBeVisible({ timeout: 45_000 })
        await browserExpect(preview.locator("iframe")).toHaveCount(0)
        const shot = preview.locator(".shot")
        await shot.scrollIntoViewIfNeeded()
        const top = () => shot.evaluate((el) => Math.round(el.getBoundingClientRect().top))
        const before = await top()
        await shot.click()
        const overlay = view.getByTestId("artifact-preview-overlay")
        const frame = overlay.frameLocator("iframe")
        await browserExpect(frame.locator("#" + key + " h1")).toHaveText(title)
        await browserExpect(frame.locator("#" + key)).toBeVisible()
        await overlay.getByTestId("annotate-mode-arm").click()
        // The page hears of the mode by message; its crosshair says a click now marks a place.
        const target = frame.getByRole("button", { name: label })
        await browserExpect(target).toHaveCSS("cursor", "crosshair")
        await target.click()
        const ask = view.getByTestId("quick-ask")
        await browserExpect(ask).toBeVisible()
        await ask
          .locator("textarea")
          .first()
          .fill("Check this label on " + title)
        await view.keyboard.press("Escape")
        await browserExpect(ask).toHaveCount(0)
        if (await overlay.isVisible()) {
          await overlay.getByTestId("annotate-mode-use").click()
          await browserExpect(overlay.getByTestId("annotate-mode-arm")).toHaveAttribute(
            "aria-pressed",
            "false",
          )
          await overlay.getByTestId("annotate-mode-use").press("Escape")
        }
        await browserExpect(overlay).toHaveCount(0)
        await browserExpect(shot).toBeFocused()
        await browserExpect.poll(top).toBe(before)
      }
      expect(await Bun.file(join(folder, "artifacts", "booking.html")).text()).toBe(html)
    } finally {
      await browser.close()
      await server?.stop()
      repo.cleanup()
    }
  },
)
