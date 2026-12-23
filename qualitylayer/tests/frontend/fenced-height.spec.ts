import { expect, test } from "./fixtures.ts"
import { ACCOUNT_WIREFRAME, mountDocument } from "./stop-document.ts"

// Desktop width only: QualityLayer is not used on a phone (Max, 24 November 2026).
for (const width of [1440]) {
  for (const theme of ["light", "dark"] as const) {
    test(`a document's wireframe recovers an early measurement at ${width} ${theme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
      await page.addInitScript(
        ({ theme }) => {
          if (window === window.top) {
            localStorage.setItem("qualitylayer-theme", theme)
            localStorage.setItem("qualitylayer-rail", "false")
            localStorage.setItem("qualitylayer-nav", "true")
            localStorage.setItem("qualitylayer-folded", JSON.stringify(["web"]))
            const audit = { dropped: 0, requests: 0, received: [] as number[] }
            ;(window as typeof window & { heightAudit?: typeof audit }).heightAudit = audit
            const dropped = new WeakSet<MessageEventSource>()
            addEventListener(
              "message",
              (event) => {
                const frame = document.querySelector<HTMLIFrameElement>(
                  'iframe[title="Account billing mode"]',
                )
                if (event.source !== frame?.contentWindow) return
                if (event.data?.type === "fixture:measure-received") audit.requests++
                if (event.data?.type !== "qualitylayer:height" || !event.source) return
                if (!dropped.has(event.source)) {
                  dropped.add(event.source)
                  audit.dropped++
                  event.stopImmediatePropagation()
                } else audit.received.push(event.data.height)
              },
              true,
            )
            return
          }
          // Model the initial observer notification being lost; later genuine resizes still work.
          const Observer = window.ResizeObserver
          window.ResizeObserver = class extends Observer {
            constructor(callback: ResizeObserverCallback) {
              let initial = true
              super((entries, observer) => {
                if (initial) {
                  initial = false
                  return
                }
                callback(entries, observer)
              })
            }
          }
          addEventListener("message", (event) => {
            if (event.source === parent && event.data?.type === "qualitylayer:measure")
              parent.postMessage({ type: "fixture:measure-received" }, "*")
          })
        },
        { theme },
      )
      await mountDocument(page, { markdown: ACCOUNT_WIREFRAME, theme })
      const visual = page.getByTestId("wireframe").first()
      const frame = visual.locator("iframe")
      const content = frame.contentFrame()
      await expect(
        content.getByRole("heading", { name: "Account billing", exact: true }),
      ).toBeVisible()
      const contentHeight = await content.locator("body").evaluate((body) => body.scrollHeight)
      expect(contentHeight).toBeGreaterThan(280)
      await expect
        .poll(async () =>
          Number(await frame.evaluate((element) => element.style.height.replace("px", ""))),
        )
        .toBe(contentHeight)
      const audit = await page.evaluate(
        () =>
          (
            window as typeof window & {
              heightAudit?: { dropped: number; requests: number; received: number[] }
            }
          ).heightAudit,
      )
      expect(audit?.dropped).toBe(1)
      expect(audit?.requests).toBeGreaterThan(0)
      expect(audit?.received).toContain(contentHeight)
      const geometry = await visual.evaluate((element) => {
        const frame = element.querySelector("iframe")!
        const scaled = frame.getBoundingClientRect()
        const viewport = frame.parentElement!.parentElement!.getBoundingClientRect()
        return {
          height: scaled.height,
          available: viewport.height,
          frameWidth: frame.clientWidth,
        }
      })
      expect(Math.abs(geometry.height - geometry.available)).toBeLessThanOrEqual(1)
      expect(geometry.frameWidth).toBe(840)
      await expect(
        content.getByRole("button", { name: "Preview invoices", exact: true }),
      ).toBeVisible()
    })
  }
}
