// Implement lists no recorded checks above its document: a running check's progress is in the header's
// status panel (task-moments). Verify's own checks are the board (task-verify-page.spec.ts).

import { expect, test } from "./fixtures.ts"
import { openMoment } from "./task-helpers.ts"

test("implement lists no recorded checks above its document", async ({ page }) => {
  await openMoment(page, "now")
  await expect(page.getByTestId("interaction-agent-turn")).toHaveCount(0)
  await expect(page.getByText("Recorded checks")).toHaveCount(0)
  await expect(page.getByText("reused: nothing changed since they passed")).toHaveCount(0)
})
