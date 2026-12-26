import { expect, test } from "bun:test"
import { canvasIndex, changeCanvasStyle } from "../../src/core/artifact/canvas-source.ts"

test("literal styles use declared properties only and preserve neighboring controls", () => {
  const html = '<html><body><h1 style="color:green">Welcome</h1><h1>Another</h1></body></html>'
  const first = canvasIndex(html).screens[0]?.elements[0]?.id ?? ""
  const changed = changeCanvasStyle(html, first, "text-align", "center")
  expect(changed).toContain("color:green")
  expect(changed).toContain("text-align:center")
  expect(changed).toContain("<h1>Another</h1>")
  expect(() => changeCanvasStyle(html, first, "background", "url(test)")).toThrow()
  expect(() => changeCanvasStyle(html, first, "text-align", "left;position:absolute")).toThrow()
})
test("the canvas leaves a complex style and the space inside an element to other tools", () => {
  const change = (style: string, property: string, value: string) => () => {
    const html = `<html><body><p style="${style}">hello</p></body></html>`
    const id = canvasIndex(html).screens[0]?.elements[0]?.id ?? ""
    return changeCanvasStyle(html, id, property, value)
  }
  expect(change("background:url(a.png)", "text-align", "center")).toThrow("complex style")
  expect(change("font-family:'Inter'", "margin-top", "16px")).toThrow("complex style")
  expect(change("color:red", "padding-top", "16px")).toThrow("Choose alignment or spacing")
  expect(change("color:red", "margin-top", "16px")()).toContain("color:red;margin-top:16px")
})
test("thumbnail cache budgets decoded pixels and retains recently reused screens", async () => {
  const { PictureCache } = await import("../../src/ui/artifact/canvas/picture-cache.ts")
  const cache = new PictureCache()
  const png = (width: number, height: number) => {
    const bytes = Buffer.alloc(24)
    bytes.writeUInt32BE(width, 16)
    bytes.writeUInt32BE(height, 20)
    return `data:image/png;base64,${bytes.toString("base64")}`
  }
  const sample = png(2000, 2000)
  cache.store("one", sample)
  cache.store("two", sample)
  expect(cache.read("one")).toBe(sample)
  cache.store("three", sample)
  expect(cache.peek("two")).toBeUndefined()
  expect(cache.peek("one")).toBe(sample)
  cache.store("giant", png(4000, 4000))
  expect(cache.peek("giant")).toBeUndefined()
  cache.clear()
  expect(cache.peek("three")).toBeUndefined()
})

test("editing a paragraph preserves characters after column 200, repeated spaces and newlines", async () => {
  const { changeCanvasText } = await import("../../src/core/artifact/canvas-source.ts")
  const paragraph = `Paid  today\n${"statement ".repeat(26)}KEEP-TAIL`
  const html = `<main><p>${paragraph}</p></main>`
  const item = canvasIndex(html).screens[0]?.elements[0]
  if (!item) throw Error("Missing paragraph")
  expect(changeCanvasText(html, item.id, item.text.replace("Paid", "Done"))).toBe(
    html.replace("Paid", "Done"),
  )
  const long = canvasIndex(`<p>${"x".repeat(501)}</p>`).screens[0]?.elements[0]
  expect(long?.editable).toBe(false)
})
