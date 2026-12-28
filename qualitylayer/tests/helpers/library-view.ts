// The Artifacts list's View menu in a component test: pick one of its choices, or read which ones are on.

import type { Rtl } from "./dom.ts"

export async function openLibraryView(rtl: Rtl): Promise<HTMLElement> {
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "View" }))
  return rtl.screen.findByTestId("library-view-menu")
}

/** Picks a choice by its words; a place's count after its name does not matter. */
export async function pickLibraryView(rtl: Rtl, name: string): Promise<void> {
  const menu = await openLibraryView(rtl)
  const item = [
    ...menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]'),
  ].find((choice) => choice.textContent?.replace(/\d+$/, "") === name)
  if (item === undefined) throw new Error(`the View menu has no ${name}`)
  rtl.fireEvent.click(item)
  await rtl.waitFor(() => {
    if (rtl.screen.queryByTestId("library-view-menu") !== null)
      throw new Error("the View menu is still open")
  })
}

/** The words of the choices that are on: the sorting, then the layout. */
export async function chosenLibraryView(rtl: Rtl): Promise<string[]> {
  const menu = await openLibraryView(rtl)
  const chosen = [...menu.querySelectorAll('[aria-checked="true"]')].map(
    (item) => item.textContent ?? "",
  )
  rtl.fireEvent.keyDown(menu, { key: "Escape" })
  await rtl.waitFor(() => {
    if (rtl.screen.queryByTestId("library-view-menu") !== null)
      throw new Error("the View menu is still open")
  })
  return chosen
}
