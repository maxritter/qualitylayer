// Amber marks the person's move on small marks only (DESIGN.md, Max, 6 November 2026): no card, list, block or
// band wears an amber frame, header band or fill. App Model: Home, Start the build (agent-build-ready), the pull
// request's Your turn, a waiting outside build, the permission request, the start-up bar. The check reads the
// computed border, fill and shadow of each surface in the demo, in the theme the project runs. The Your turn step
// line, the Review-changed notice and the changed-file note wear no fill either; the last two keep a 2px amber bar.

import type { Page } from "@playwright/test"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { expect, test } from "./fixtures.ts"

const B = "/app-demo/"

type Surface = {
  name: string
  url: string
  selector: string
  /** Opens or clicks to the surface before it is measured. */
  before?: (page: Page) => Promise<void>
}

/** The right rail opens on Files; the Agent tab's cards sit under Conversation. */
const openConversation = (page: Page) => page.getByRole("tab", { name: CONVERSATION_TAB }).click()

const SURFACES: Surface[] = [
  { name: "Home Needs you", url: `${B}#/home`, selector: ".hf-queue" },
  {
    name: "Start the build",
    url: `${B}?moment=impl-start&story#/task/demo`,
    selector: '[data-testid="task-agent-build-ready"]',
    before: openConversation,
  },
  {
    name: "pull request Your turn",
    url: `${B}?moment=pr-threads&story#/task/demo`,
    selector: ".ir-step-turn.pr-turn",
  },
  {
    name: "a waiting outside build",
    url: `${B}?moment=impl-outside-waits&story#/task/demo`,
    selector: ".q-outside-card.waiting",
    before: openConversation,
  },
  { name: "permission request", url: `${B}?run=waiting#/task/demo`, selector: ".cv-ask" },
  { name: "start-up bar", url: `${B}?run=asking#/task/demo`, selector: ".q-startup" },
]

/** What an amber frame, band or fill is: a coloured edge, a tint, or a spread shadow in the hue of the amber. */
async function amberOn(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((selector) => {
    const probe = document.createElement("canvas")
    probe.width = probe.height = 1
    const cx = probe.getContext("2d", { willReadFrequently: true })
    const amber = (color: string, minAlpha = 40): boolean => {
      if (!cx || color === "transparent") return false
      cx.clearRect(0, 0, 1, 1)
      cx.fillStyle = "#000"
      cx.fillStyle = color
      cx.fillRect(0, 0, 1, 1)
      const [r = 0, g = 0, b = 0, a = 0] = cx.getImageData(0, 0, 1, 1).data
      if (a < minAlpha) return false
      const hi = Math.max(r, g, b) / 255
      const lo = Math.min(r, g, b) / 255
      const delta = hi - lo
      if (delta < 0.2) return false
      const light = (hi + lo) / 2
      const sat = delta / (1 - Math.abs(2 * light - 1))
      const R = r / 255
      const G = g / 255
      let hue = 0
      if (hi === R) hue = 60 * (((G - b / 255) / delta) % 6)
      else if (hi === G) hue = 60 * ((b / 255 - R) / delta + 2)
      else hue = 60 * ((R - G) / delta + 4)
      if (hue < 0) hue += 360
      return hue >= 28 && hue <= 50 && sat > 0.5
    }
    const found: string[] = []
    const nodes = [...document.querySelectorAll<HTMLElement>(selector)]
    for (const node of nodes) {
      for (const el of [
        node,
        ...node.querySelectorAll<HTMLElement>("header, .q-calls-h, .qu-cols"),
      ]) {
        const css = getComputedStyle(el)
        const sides = [
          css.borderTopColor,
          css.borderRightColor,
          css.borderBottomColor,
          css.borderLeftColor,
        ]
        if (
          sides.some(
            (side, i) =>
              amber(side) &&
              Number.parseFloat(
                css[`border${["Top", "Right", "Bottom", "Left"][i]}Width` as "borderTopWidth"],
              ) > 0,
          )
        )
          found.push(`${el.className}: amber border`)
        if (amber(css.backgroundColor, 12)) found.push(`${el.className}: amber fill`)
        if (
          css.boxShadow !== "none" &&
          /rgba?\(/.test(css.boxShadow) &&
          amber(css.boxShadow.match(/rgba?\([^)]*\)/)?.[0] ?? "transparent")
        )
          found.push(`${el.className}: amber shadow`)
        if (
          css.outlineStyle !== "none" &&
          Number.parseFloat(css.outlineWidth) > 0 &&
          amber(css.outlineColor)
        )
          found.push(`${el.className}: amber outline`)
      }
    }
    return found
  }, selector)
}

/**
 * The two surfaces the demo does not reach (the Your turn step line, which only a `who="you"` StepLine draws,
 * and the Review-changed notice, which needs a disclosure that changes after it mounted) are drawn from the
 * component's own markup, so the check reads the production CSS rather than a copy of it.
 */
async function drawn(page: Page, html: string, selector: string) {
  await page.goto(`${B}#/home`)
  await expect(page.locator(".hf-queue").first()).toBeVisible()
  return page.evaluate(
    ({ html, selector }) => {
      const host = document.createElement("div")
      host.innerHTML = html
      document.body.append(host)
      const probe = document.createElement("canvas")
      probe.width = probe.height = 1
      const cx = probe.getContext("2d", { willReadFrequently: true })
      const amber = (color: string): boolean => {
        if (!cx || color === "transparent") return false
        cx.clearRect(0, 0, 1, 1)
        cx.fillStyle = "#000"
        cx.fillStyle = color
        cx.fillRect(0, 0, 1, 1)
        const [r = 0, g = 0, b = 0, a = 0] = cx.getImageData(0, 0, 1, 1).data
        if (a < 12) return false
        const hi = Math.max(r, g, b) / 255
        const lo = Math.min(r, g, b) / 255
        const delta = hi - lo
        if (delta < 0.2) return false
        const sat = delta / (1 - Math.abs(hi + lo - 1))
        const R = r / 255
        const G = g / 255
        let hue = 0
        if (hi === R) hue = 60 * (((G - b / 255) / delta) % 6)
        else if (hi === G) hue = 60 * ((b / 255 - R) / delta + 2)
        else hue = 60 * ((R - G) / delta + 4)
        if (hue < 0) hue += 360
        return hue >= 28 && hue <= 50 && sat > 0.5
      }
      const el = host.querySelector<HTMLElement>(selector)
      const css = el ? getComputedStyle(el) : null
      const side = (name: "Top" | "Right" | "Bottom" | "Left") =>
        css
          ? {
              width: Number.parseFloat(css[`border${name}Width` as "borderTopWidth"]),
              amber: amber(css[`border${name}Color` as "borderTopColor"]),
            }
          : { width: 0, amber: false }
      const mark = host.querySelector<HTMLElement>(".q-m-you")
      const result = {
        found: el !== null,
        fillAmber: css ? amber(css.backgroundColor) : false,
        top: side("Top"),
        right: side("Right"),
        bottom: side("Bottom"),
        left: side("Left"),
        markAmber: mark ? amber(getComputedStyle(mark).borderTopColor) : null,
      }
      host.remove()
      return result
    },
    { html, selector },
  )
}

test.describe("no amber bands or fills", () => {
  test("the Your turn step line is a neutral row; only its mark is amber", async ({ page }) => {
    const line = await drawn(
      page,
      '<div class="q-step you"><div class="who"><i class="q-m q-m-you"></i><b class="state">Your turn</b></div></div>',
      ".q-step.you",
    )
    expect(line.found).toBe(true)
    expect(line.fillAmber).toBe(false)
    expect([line.top, line.right, line.left].filter((edge) => edge.amber)).toEqual([])
    expect(line.bottom.amber).toBe(false)
    expect(line.markAmber).toBe(true)
  })
  test("the Not verified notice has no fill and no amber bar", async ({ page }) => {
    const notice = await drawn(
      page,
      '<section class="review-final-disclosure"><p role="alert" class="review-disclosure-changed">This list changed; read it again before approving.</p></section>',
      ".review-disclosure-changed",
    )
    expect(notice.found).toBe(true)
    expect(notice.fillAmber).toBe(false)
    expect(notice.left.amber).toBe(false)
    expect([notice.top, notice.right, notice.bottom].filter((edge) => edge.width > 0)).toEqual([])
  })
  test("the changed-file note in the code review has no fill: a 2px amber left bar", async ({
    page,
  }) => {
    const note = await drawn(
      page,
      '<p role="status" class="rw-note rw-note-changed">This file changed. You\'re viewing an earlier version.</p>',
      ".rw-note-changed",
    )
    expect(note.found).toBe(true)
    expect(note.fillAmber).toBe(false)
    expect(note.left).toEqual({ width: 2, amber: true })
    expect([note.top, note.right, note.bottom].filter((edge) => edge.width > 0)).toEqual([])
  })
})

test.describe("no amber frames", () => {
  test("the probe sees amber where it belongs: on the small Your turn chip", async ({ page }) => {
    await page.goto(`${B}#/home`)
    await expect(page.locator('.hf-chip[data-tone="you"]').first()).toBeVisible()
    expect(await amberOn(page, '.hf-chip[data-tone="you"]')).not.toEqual([])
  })
  for (const surface of SURFACES) {
    test(`${surface.name} has no amber frame, band or fill`, async ({ page }) => {
      await page.goto(surface.url)
      await surface.before?.(page)
      const target = page.locator(surface.selector).first()
      await expect(target).toBeVisible()
      expect(await amberOn(page, surface.selector)).toEqual([])
    })
  }
})
