import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { goToStep, openMoment, openStartChoice } from "./task-helpers.ts"

const shots = process.env.QUALITYLAYER_BUILD_FLOW_SHOTS

/**
 * The demo answers `/api/schedules` with no schedules. This one wraps the demo's answers so the
 * demo task has a build scheduled for later, and records what the page asks of the schedule.
 */
async function withScheduledBuild(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const asked: string[] = []
    ;(window as unknown as { scheduleAsked: string[] }).scheduleAsked = asked
    const entry = {
      taskId: "platform~demo",
      taskSlug: "demo",
      taskTitle: "Usage-based billing",
      repoId: "platform",
      repoRoot: "/repo",
      agent: "claude-code",
      model: "opus",
      effort: "high",
      works: "checkout",
      startAt: Date.now() + 3 * 60 * 60 * 1000,
      createdAt: Date.now(),
      state: "scheduled",
    }
    let inner: typeof fetch = window.fetch.bind(window)
    const answer = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })
    const wrapped = (input: RequestInfo | URL, init?: RequestInit) => {
      const href = input instanceof Request ? input.url : String(input)
      const path = new URL(href, window.location.href).pathname
      if (path.startsWith("/api/schedules")) {
        const method = (init?.method ?? "GET").toUpperCase()
        asked.push(`${method} ${path}`)
        if (path === "/api/schedules/start-now")
          return Promise.resolve(answer({ ok: true, schedule: { ...entry, state: "started" } }))
        return Promise.resolve(answer({ ok: true, schedules: [entry] }))
      }
      return inner(input, init)
    }
    Object.defineProperty(window, "fetch", {
      configurable: true,
      get: () => wrapped,
      set: (next: typeof fetch) => {
        inner = next
      },
    })
  })
}

test("a scheduled build's header Start build is the schedule's Start now, not a second start", async ({
  page,
}) => {
  await withScheduledBuild(page)
  await openMoment(page, "impl-start")
  await goToStep(page, /Implement/)
  await expect(page.getByTestId("scheduled-build-card")).toBeVisible()
  const banner = page.getByTestId("task-ask")
  await expect(banner).toHaveAttribute("data-kind", "build-start")
  if (shots) await page.screenshot({ path: `${shots}/scheduled-header.png` })
  await banner.getByRole("button", { name: "Start build", exact: true }).click()
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { scheduleAsked: string[] }).scheduleAsked),
    )
    .toContain("POST /api/schedules/start-now")
  // No second way in: the Start the build dialog stays closed.
  await expect(page.getByTestId("implement-start")).toHaveCount(0)
})

test("a toast never covers an open dialog's actions", async ({ page }) => {
  // A laptop's window: the dialog reaches the bottom of the window, where toasts sit.
  await page.setViewportSize({ width: 1280, height: 720 })
  await openStartChoice(page, "impl-start")
  const dialog = page.getByRole("dialog")
  // Copying the project folder in the dialog says so in a toast while the dialog stays open.
  await dialog.getByRole("radio", { name: "In my own agent", exact: true }).click()
  await dialog
    .getByRole("button", { name: /project folder/i })
    .first()
    .click()
  const toast = page.locator("[data-sonner-toast]").first()
  await expect(toast).toBeVisible()
  await dialog.getByRole("radio", { name: "In the App", exact: true }).click()
  const start = dialog.getByRole("button", { name: "Start the build", exact: true })
  await expect(start).toBeVisible()
  await expect(toast).toBeVisible()
  const box = await toast.boundingBox({ timeout: 1000 })
  if (box === null) throw new Error("Missing toast bounds")
  if (shots) await page.screenshot({ path: `${shots}/toast-with-dialog.png` })
  for (const action of [
    start,
    dialog.getByRole("button", { name: "Cancel", exact: true }),
    dialog.getByRole("button", { name: "Close", exact: true }),
  ]) {
    const button = await action.boundingBox()
    if (button === null) throw new Error("Missing action bounds")
    const overlaps =
      box.x < button.x + button.width &&
      button.x < box.x + box.width &&
      box.y < button.y + button.height &&
      button.y < box.y + box.height
    expect(overlaps).toBe(false)
  }
})
