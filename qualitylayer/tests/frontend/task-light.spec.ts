// A small change in the browser, on the demo adapter, at the App Model's moments verify-light and
// impl-start-light: one build step and one independent review that also adds the missing tests, no
// Security review and no Second opinion. In Verify the two lanes that do not apply are not run and the
// project checks are done; on the start card the build session starts on the small-change model
// (Sonnet 5.6). At desktop and small desktop, light and dark.

import { openOptions } from "../helpers/launch-options.ts"
import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openMoment, openStartChoice } from "./task-helpers.ts"

const STEP = "[data-testid=step-page]"

test("verify-light: Security and the Second opinion do not run; one independent review checks", async ({
  page,
}) => {
  await openMoment(page, "verify-light")
  const board = page.getByTestId("stage-list")
  await expect(board).toBeVisible()
  await expect(board.getByText("Polish")).toHaveCount(0)
  // The lanes that do not apply to this plan are not run: no row for them.
  await expect(board.getByText("Security review")).toHaveCount(0)
  await expect(board.getByText("Second opinion")).toHaveCount(0)
  await expect(
    board.getByTestId("stage-item").filter({ hasText: "Project checks" }),
  ).toHaveAttribute("data-state", "done")
  const judge = board.getByTestId("stage-item").filter({ hasText: "Independent review" })
  await expect(judge).toHaveAttribute("data-state", "working")
  await expect(page.getByText("6 simplifications")).toHaveCount(0)
  await geometry(page)
  await accessibleWithin(page, STEP)
})

test("impl-start-light: a small change starts its build session on Sonnet 5.6, with its subagents named", async ({
  page,
}) => {
  await openStartChoice(page, "impl-start-light")
  const card = page.getByTestId("implement-start")
  await expect(card).toBeVisible()
  await expect(card.getByTestId("start-flow-line")).toHaveCount(0)
  // The agent, the build session's model and its effort stand open on the card, with the subagent default.
  await expect(card.getByRole("combobox", { name: "Build: build model" })).toContainText(
    "Sonnet 5.6",
  )
  await expect(card.getByRole("combobox", { name: "Build: effort" })).toBeVisible()
  // The subagent model waits in a closed fold that names it; opening it shows the pick.
  const fold = card.getByTestId("subagent-fold")
  await expect(fold).toHaveJSProperty("open", false)
  await expect(fold.locator("summary small")).toContainText("Sonnet 5.6")
  await fold.locator("summary").click()
  await expect(card.getByRole("combobox", { name: "Build subagent model" })).toContainText(
    "Sonnet 5.6",
  )
  await expect(card).not.toContainText("Workers")
  await geometry(page)
  await accessibleWithin(page, "[data-testid=implement-start]")
})

test("impl-start: a full task starts its build session on Opus 5.6, without repeating the workflow", async ({
  page,
}) => {
  await openStartChoice(page, "impl-start")
  await expect(page.getByTestId("implement-start")).toBeVisible()
  const card = page.getByTestId("implement-start")
  await expect(card.getByTestId("start-flow-line")).toHaveCount(0)
  await openOptions(card)
  await expect(card.getByRole("combobox", { name: "Build: build model" })).toBeVisible()
  await expect(card.getByRole("combobox", { name: "Build: build model" })).toContainText("Opus 5.6")
  await expect(card.getByTestId("start-note")).toHaveCount(0)
})
