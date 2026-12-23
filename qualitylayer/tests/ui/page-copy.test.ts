import { expect, test } from "bun:test"
import type { ExportInput } from "../../src/core/export/types.ts"
import { pageFormatted } from "../../src/ui/export/page-copy.ts"

test("a drawn page is copied as the server writes it: one formatted text with its pictures", async () => {
  const asked: ExportInput[] = []
  const html = '<h1>Größe</h1><p><img src="data:image/png;base64,AAAA" alt="Screen"></p>'
  const formatted = await pageFormatted(
    { title: "Result", html: "<main>…</main>", width: 1280 },
    async (input) => {
      asked.push(input)
      return {
        name: "result.html",
        type: "text/html",
        base64: Buffer.from(html).toString("base64"),
      }
    },
  )
  expect(asked[0]).toMatchObject({ format: "markdown", copy: true, pages: [{ width: 1280 }] })
  expect(formatted).toEqual({ html, diagrams: 1, mockups: 0, lines: 0 })
})
