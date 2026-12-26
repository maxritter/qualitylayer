// A box that scrolls is a stop for the keyboard and one that shows everything is not, as it is laid
// out in a real browser; axe finds nothing in either state.
import { accessible, expect, test } from "./fixtures.ts"

const component = `/@fs${new URL("../../src/ui/components/ui/scroll-stop.tsx", import.meta.url).pathname}`

const LONG = Array.from({ length: 60 }, (_, n) => `line ${n + 1}`).join("\n")

test("Tab reaches a box while it scrolls and passes it once it does not", async ({ page }) => {
  await page.goto("/app-demo/")
  await page.evaluate(async (module) => {
    const entry = await (await fetch("/qualitylayer-cockpit-demo.tsx")).text()
    const dependency = (name: string) => {
      const found = [...entry.matchAll(/from "([^"]+)"/g)].find((match) =>
        match[1]?.includes(`/${name}.js`),
      )?.[1]
      if (!found) throw new Error(`Demo dependency ${name} is missing`)
      return found
    }
    const { createElement: h, useState } = (await import(dependency("react"))).default
    const { createRoot } = (await import(dependency("react-dom_client"))).default
    const { ScrollPre, scrollStop } = await import(module)
    const box = { overflow: "auto", maxHeight: 120, width: 320, margin: 0 }
    function Page() {
      const [code, setCode] = useState("one line")
      const [rows, setRows] = useState(["a row"])
      Object.assign(window, { setCode, setRows })
      return h(
        "div",
        null,
        h("input", { "aria-label": "Before", key: "before" }),
        h(
          "div",
          { key: "code", id: "code", style: { width: 320 } },
          h(ScrollPre, { name: "Code", className: "code" }, code),
        ),
        h(
          "section",
          { key: "rows", ref: scrollStop, "aria-label": "Rows", style: box },
          rows.map((row: string, at: number) => h("p", { key: at }, row)),
        ),
        h("input", { "aria-label": "After", key: "after" }),
      )
    }
    document.body.innerHTML =
      '<style>.code{overflow:auto;max-height:120px;margin:0}</style><main id="mount" style="padding:20px"></main>'
    createRoot(document.querySelector("#mount")).render(h(Page))
  }, component)
  const before = page.getByLabel("Before")
  const after = page.getByLabel("After")
  const code = page.locator("pre.code")
  const rows = page.getByRole("region", { name: "Rows" })
  const set = (name: "setCode" | "setRows", value: string | string[]) =>
    page.evaluate(
      ([name, value]) =>
        (window as unknown as Record<string, (value: unknown) => void>)[name as string]?.(value),
      [name, value] as const,
    )

  // Nothing scrolls: Tab goes from one field to the other.
  await before.focus()
  await page.keyboard.press("Tab")
  await expect(after).toBeFocused()
  await expect(page.getByRole("group", { name: "Code" })).toHaveCount(0)
  // A click still puts the keyboard in it, for the keys it takes itself.
  await rows.click()
  await expect(rows).toBeFocused()
  await accessible(page)

  // More text and more rows arrive, with no box changing its own largest size.
  await set("setCode", LONG)
  await set("setRows", LONG.split("\n"))
  await expect(page.getByRole("group", { name: "Code" })).toBeVisible()
  await expect(rows).toHaveAttribute("tabindex", "0")
  await accessible(page)
  await before.focus()
  await page.keyboard.press("Tab")
  await expect(code).toBeFocused()
  await page.keyboard.press("PageDown")
  await expect.poll(() => code.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await page.keyboard.press("Tab")
  await expect(rows).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect.poll(() => rows.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await page.keyboard.press("Tab")
  await expect(after).toBeFocused()

  // The rows get room, then one long line scrolls the code sideways only.
  await rows.evaluate((el) => {
    el.style.maxHeight = "none"
  })
  await set("setCode", "wide ".repeat(80))
  await expect(rows).toHaveAttribute("tabindex", "-1")
  await expect(code).toHaveAttribute("tabindex", "0")
  await page.locator("#code").evaluate((el) => {
    el.style.width = "6000px"
  })
  await expect(code).toHaveAttribute("tabindex", "-1")
  await before.focus()
  await page.keyboard.press("Tab")
  await expect(after).toBeFocused()
  await accessible(page)
})
