// Setup and Settings › Workflow on the in-memory demo: Setup's rows led by marks with no Level or
// Command line step, agents as the App's rows with one action, Open always offered, and the three
// milestones while it sets up; no Level card in Workflow.

import type { Page } from "@playwright/test"
import { accessible, expect, geometry, OPEN_SETUP, test } from "./fixtures.ts"

type Box = { top: number; bottom: number; left: number; right: number }
type Step = {
  id: string
  box: Box
  parts: { name: string; box: Box }[]
  /** Every element in the step that is drawn, outside the step's own box by more than a pixel. */
  outside: string[]
}

/** Each of Setup's steps with the boxes of its number, title, status and details. */
async function stepsOf(page: Page): Promise<Step[]> {
  return page.locator(".q-steps > [data-testid$=-step]").evaluateAll((nodes) => {
    const box = (node: Element) => {
      const { top, bottom, left, right } = node.getBoundingClientRect()
      return { top, bottom, left, right }
    }
    return nodes.map((node) => {
      const row = box(node)
      const parts = (["n", "t", "r", "d"] as const).flatMap((name) => {
        const part = node.querySelector(`:scope > .${name}`)
        return part === null ? [] : [{ name, box: box(part) }]
      })
      // A closed fold's rows (the "N more agents") are not drawn, whatever box the browser keeps.
      const folded = (child: Element) => {
        const fold = child.closest("details:not([open])")
        return fold !== null && child.closest("summary")?.parentElement !== fold
      }
      const outside = [...node.querySelectorAll("*")]
        .filter((child) => child.getBoundingClientRect().width > 0 && !folded(child))
        .filter((child) => {
          const rect = box(child)
          return (
            rect.top < row.top - 1 ||
            rect.bottom > row.bottom + 1 ||
            rect.left < row.left - 1 ||
            rect.right > row.right + 1
          )
        })
        .map(
          (child) =>
            `${child.tagName.toLowerCase()}.${child.className} "${child.textContent?.slice(0, 40)}"`,
        )
      return { id: (node as HTMLElement).dataset.testid ?? "", box: row, parts, outside }
    })
  })
}

const apart = (a: Box, b: Box) =>
  a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1

/**
 * A customer once photographed Setup's rows printed over each other. Each step's mark, title,
 * status and details stay inside the step's own row, the title and status never overlap, the
 * details sit below them, and one step ends before the next begins.
 */
async function stepsStayApart(page: Page, first: string[] = []): Promise<void> {
  const steps = await stepsOf(page)
  // There is no Command line row: Open installs the command line.
  const always = ["agents-step", "prompts-step", "projects-step"]
  expect(steps.map((step) => step.id)).toEqual([...first, ...always])
  for (const [at, step] of steps.entries()) {
    expect(step.outside, `${step.id}: drawn outside its own row`).toEqual([])
    const part = (name: string) => step.parts.find((p) => p.name === name)?.box
    const [title, status, details] = [part("t"), part("r"), part("d")]
    if (title === undefined) throw new Error(`${step.id} has no title`)
    if (status !== undefined)
      expect(apart(title, status), `${step.id}: title and status overlap`).toBe(true)
    for (const above of [title, status])
      if (above !== undefined && details !== undefined)
        expect(
          details.top,
          `${step.id}: details start above the title line`,
        ).toBeGreaterThanOrEqual(above.bottom - 1)
    const next = steps[at + 1]
    if (next !== undefined)
      expect(step.box.bottom, `${step.id} runs into ${next.id}`).toBeLessThanOrEqual(
        next.box.top + 1,
      )
  }
}

/** Nothing of the installer's or the agents' plumbing reaches the page (onboarding redesign, 19 Dec 2026). */
async function noPlumbing(page: Page): Promise<void> {
  await expect(page.getByTestId("command-line-step")).toHaveCount(0)
  await expect(page.getByText("/hooks")).toHaveCount(0)
  await expect(page.getByText(/Preparing|Placing the binary|Betterleaks|OpenGrep/)).toHaveCount(0)
}

// The states a new customer meets, one after the other: agents installed but signed out, and
// everything done. Each is drawn in full and measured, with axe on every one.
test("Setup with agents signed out: Sign in on each row, no tick, and Open still enabled", async ({
  page,
}) => {
  await page.goto("/app-demo/?screen=setup&state=signed-out")
  const agents = page.getByTestId("agents-step")
  for (const agent of ["claude-code", "codex"]) {
    const row = agents.locator(`[data-agent=${agent}]`)
    await expect(row).toContainText("Not signed in")
    await expect(row.getByRole("button", { name: "Sign in" })).toBeEnabled()
  }
  // An agent counts only when its sign-in is known good: the step asks, it never ticks.
  await expect(agents.locator(":scope > .n")).toHaveClass(/\byou\b/)
  await expect(agents.getByTestId("agents-ready")).toHaveCount(0)
  await expect(page.getByText("You can sign in to an agent later.")).toBeVisible()
  await expect(page.getByRole("button", { name: OPEN_SETUP })).toBeEnabled()
  await noPlumbing(page)
  await stepsStayApart(page)
  await geometry(page)
  await accessible(page)
})

test("Setup with every step done: Claude Code ready, Open runs three milestones and opens the App", async ({
  page,
}) => {
  await page.goto("/app-demo/?screen=setup&state=done")
  await expect(page.locator(".q-steps .n.ok")).toHaveCount(3)
  await expect(page.getByTestId("agents-ready")).toContainText("Claude Code ready")
  await noPlumbing(page)
  await stepsStayApart(page)
  await geometry(page)
  await accessible(page)
  // Setting up: the footer fills as a bar under Security checks, Command line and Connecting agents.
  await page.getByRole("button", { name: OPEN_SETUP }).click()
  const milestones = page.getByRole("list", { name: "Setting up QualityLayer" })
  await expect(milestones.getByRole("listitem")).toHaveText([
    /^Security checks/,
    /^Command line/,
    /^Connecting agents/,
  ])
  await expect(page.getByRole("button", { name: /Setting up…|Opening…/ })).toBeDisabled()
  await noPlumbing(page)
  // Then the App opens on the person's own Home, with no tour over it.
  await expect(page.getByTestId("setup")).toHaveCount(0, { timeout: 10_000 })
  await expect(page.getByTestId("new-user-tour")).toHaveCount(0)
})
