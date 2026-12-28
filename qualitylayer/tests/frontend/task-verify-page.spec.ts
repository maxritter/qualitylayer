// Verify in the browser on the demo adapter (Workflow model: verify-checking.html): the list of its
// checks and reviewers while agents work, every row closed. The agents check and fix on their own, so
// the page asks nothing; the one decision is a question above it.

import { expect, test } from "./fixtures.ts"
import { openMoment } from "./task-helpers.ts"

test("the one decision stands as a question above the page", async ({ page }) => {
  await openMoment(page, "verify-asked")
  await expect(page.getByTestId("task-ask")).toContainText("A question for you")
  await expect(page.getByText("How should Verify go on?")).toBeVisible()
})
