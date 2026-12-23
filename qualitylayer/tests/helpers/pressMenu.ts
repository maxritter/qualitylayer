import type { Rtl } from "./dom.ts"

/** Open the "…" menu behind `trigger` and choose `item`, the way a person does. */
export async function pressMenu(rtl: Rtl, trigger: string, item: string): Promise<void> {
  const page = rtl.within(document.body)
  rtl.fireEvent.click(page.getByRole("button", { name: trigger }))
  rtl.fireEvent.click(await page.findByRole("menuitem", { name: item }))
}
