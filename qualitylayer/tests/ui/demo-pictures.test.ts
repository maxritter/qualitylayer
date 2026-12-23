import { expect, test } from "bun:test"
import { refusedExportSvg } from "../../src/ui/demo/pictures.ts"

test("the demo's drawn evidence follows the embedding App's light and dark color scheme", () => {
  const svg = refusedExportSvg()
  expect(svg).toContain("@media(prefers-color-scheme:dark)")
  expect(svg).toContain("--picture-bg:#ffffff")
  expect(svg).toContain("--picture-bg:#0a0a0a")
  expect(svg).toContain('fill="var(--picture-bg)"')
  expect(svg).not.toMatch(/(?:fill|stroke)="#(?:fff|f6f7f9|111317|1c2230)"/)
  expect(svg).toContain("Illustrative: drawn for this demo, not captured from a run")
})
