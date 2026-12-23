import { expect, test } from "bun:test"
import { parseExportInput } from "../../src/server/export-files-validate.ts"

const page = { title: "Home", html: "<p>Hi</p>", width: 1280 }
const input = (pages: unknown[]) => ({ format: "html", title: "Export", name: "export", pages })

test("export pages accept a document or a screen state and section, never both", () => {
  for (const ok of [
    page,
    { ...page, kind: "document" },
    { ...page, section: "Hero_1", state: "empty" },
    { ...page, width: 240 },
    { ...page, width: 4000 },
  ])
    expect(() => parseExportInput(input([ok]))).not.toThrow()
  for (const bad of [
    null,
    { ...page, title: 3 },
    { ...page, title: "t".repeat(501) },
    { ...page, html: undefined },
    { ...page, width: 239 },
    { ...page, width: 4001 },
    { ...page, width: 1280.5 },
    { ...page, width: "1280" },
    { ...page, kind: "slide" },
    { ...page, section: "1hero" },
    { ...page, section: "hero", kind: "document" },
    { ...page, state: "  " },
    { ...page, state: "s".repeat(41) },
    { ...page, state: 1 },
    { ...page, state: "empty", kind: "document" },
  ])
    expect(() => parseExportInput(input([bad]))).toThrow("Invalid export page")
})
