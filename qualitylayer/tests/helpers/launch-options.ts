// New task and Start the build fold the agent's model and effort under one "Options" line. A check
// that picks a model or an effort opens it first with these helpers, whatever state it is in.

import type { Locator } from "@playwright/test"

const FOLD = "details.q-launch-options-fold, details.q-start-context"

/** Opens the Options line inside `root` unless it is open. */
export async function openOptions(root: Locator): Promise<void> {
  for (const fold of await root.locator(FOLD).all())
    if ((await fold.getAttribute("open")) === null) await fold.locator("summary").click()
}
