// A task's rare actions are the rows of one menu.

import type { Rtl } from "./dom.ts"

type Scope = { getByRole: (role: string, options: { name: string | RegExp }) => HTMLElement }

/** Pick a row of the task's More menu. */
export async function chooseFromMore(rtl: Rtl, view: Scope, name: string | RegExp) {
  rtl.fireEvent.click(view.getByRole("button", { name: "More" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name }))
}
