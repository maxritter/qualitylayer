import { describe, expect, test } from "bun:test"
import { DEMO_PAGES, isDemoPage } from "../../src/ui/demo/pages/index.ts"
import { DONE_MEANS } from "../../src/ui/demo/task/story-data.ts"

const pages = await Promise.all(
  Object.entries(DEMO_PAGES).map(async ([name, load]) => ({
    name,
    stop: name.split("/")[1] ?? "",
    html: await load(),
  })),
)
/** What a person reads: no styles, scripts or embedded files. */
const words = (html: string) =>
  html
    .replace(/<(style|script)>[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")

describe("the demo's drawn pages", () => {
  test("cover every stop of the demo's stories", () => {
    expect(pages.map((page) => page.name).sort()).toEqual([
      "export-timeout/reproduce",
      "export-timeout/root-cause",
      "export-timeout/verify",
      "invoice-dates/plan",
      "invoice-dates/verify",
      "pull-requests/report",
      "usage-billing/plan",
      "usage-billing/plan-capped",
      "usage-billing/verify",
      "usage-billing/verify-serving",
      "usage-export/review",
      "usage-export/review-own",
    ])
    expect(isDemoPage("usage-billing/implement")).toBe(false)
    expect(isDemoPage("constructor")).toBe(false)
  })

  test.each(pages)("$name stands on its own and follows the page rules", ({ html, stop }) => {
    expect(html.length).toBeLessThan(400 * 1024)
    expect(html).toStartWith("<!doctype html>")
    // Nothing is loaded from anywhere, and the theme comes from the App.
    expect(html).not.toMatch(/(?:src|href)="(?!data:)/)
    expect(html).not.toMatch(/url\((?!data:)/)
    expect(html).toContain("ql:artifact-mode")
    const authored = html.replace(/data:[^"')]+/g, "")
    expect(authored).not.toMatch(/\d(?:d|s|l)?vh\b|position:(?:fixed|sticky)/)
    // The rows are QualityLayer's; a stop without Done means has no place for them.
    const proof = html.match(/<section[^>]*data-ql-proof[^>]*><\/section>/g) ?? []
    expect(proof).toHaveLength(/^(reproduce|review|report)/.test(stop) ? 0 : 1)
    // A comment finds its section again by id, and an export names each side of a switch.
    const sections = html.match(/<section[^>]*>/g) ?? []
    for (const section of sections) {
      expect(section).toContain("id=")
      if (!section.includes("data-ql-proof")) expect(section).toContain("data-screen-label=")
    }
    for (const view of html.match(/<div[^>]*data-view="[^>]*>/g) ?? [])
      expect(view).toContain("data-ql-view=")
    expect(words(html)).not.toMatch(/[—–]|\{\{|undefined/)
  })

  test("the cap the person asks for is in the Plan only after the comment", async () => {
    const capped = words(await DEMO_PAGES["usage-billing/plan-capped"]())
    expect(words(await DEMO_PAGES["usage-billing/plan"]())).not.toContain("429")
    expect(capped).toContain("50 % above the limit")
    expect(capped).toContain("At 225,000 requests")
  })

  test("a review of the person's own branch has no comments to post", async () => {
    expect(words(await DEMO_PAGES["usage-export/review"]())).toContain("Comment to post")
    expect(words(await DEMO_PAGES["usage-export/review-own"]())).not.toMatch(
      /Comment to post|dana-k/,
    )
  })

  test("the pages never write the rows QualityLayer fills in", async () => {
    const result = words(await DEMO_PAGES["usage-billing/verify"]())
    for (const point of DONE_MEANS) expect(result).not.toContain(point.text)
  })
})
