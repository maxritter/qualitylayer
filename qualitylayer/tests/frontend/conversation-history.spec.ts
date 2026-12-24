import { mkdir, writeFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"

// Per-action screenshots and snapshots pushed the constrained traversal past its deadline.
// Keep the action trace and the separately configured screenshot on failure.
test.use({ trace: { mode: "retain-on-failure", screenshots: false, snapshots: false } })

const TURNS = 2000
const INITIAL_EVENTS = 300
const EVENTS_PER_PAIR = 2
const LIMIT = { drawnTurns: 40, nodes: 600 }
const PAIR_WAIT_MS = 5_000

test("all 2,000 Conversation pairs remain reachable through Show earlier and Turns navigation with bounded DOM", async ({
  page,
}) => {
  // Full-history functionality has its own deadline; it is outside the timed performance command.
  test.setTimeout(180_000)
  const errors: string[] = []
  const visited: number[] = []
  let earlierReads = 0
  let maxDrawnTurns = 0
  let maxNodes = 0
  page.on("pageerror", (error) => errors.push(error.message))
  const log = page.getByRole("log", { name: "Claude Code conversation" })
  const marks = page.getByRole("navigation", { name: "Turns" })
  const bounds = async () => {
    const measured = await log.evaluate((node) => ({
      drawnTurns: node.querySelectorAll(".cv-turn").length,
      nodes: node.querySelectorAll("*").length,
    }))
    maxDrawnTurns = Math.max(maxDrawnTurns, measured.drawnTurns)
    maxNodes = Math.max(maxNodes, measured.nodes)
    expect(measured.drawnTurns).toBeLessThan(LIMIT.drawnTurns)
    expect(measured.nodes).toBeLessThan(LIMIT.nodes)
  }
  const pair = async (number: number, navigated = false) => {
    // Let the viewport settle inside the browser so each pair needs one Playwright evaluation.
    const { measured, peakTurns, peakNodes } = await page.evaluate(
      async ({ number, navigated, total, limit, waitMs }) => {
        const read = () => {
          const log = document.querySelector('[role="log"]')
          const marks = document.querySelector('nav[aria-label="Turns"]')
          const turns = [...(log?.querySelectorAll(".cv-turn") ?? [])]
          const turn = turns.find((node) =>
            node.querySelector(".cv-you")?.textContent?.startsWith(`Question ${number}:`),
          )
          const visible = (node: Element | null | undefined) => {
            if (!node) return false
            const box = node.getBoundingClientRect()
            return (
              box.width > 0 && box.height > 0 && getComputedStyle(node).visibility === "visible"
            )
          }
          const mark = (n: number) =>
            [...(marks?.querySelectorAll("button") ?? [])].find((node) =>
              node.getAttribute("aria-label")?.includes(`Question ${n}:`),
            )
          const atEnd = !!log && log.scrollHeight - log.scrollTop - log.clientHeight <= 32
          const answer = turn?.querySelector(".cv-say")
          return {
            question: visible(turn?.querySelector(".cv-you")),
            answer: visible(answer) && !!answer?.textContent?.startsWith(`Answer ${number}:`),
            focus: !navigated || mark(number) === document.activeElement,
            // At the end, the latest mark stays current while keys follow the focused mark.
            current: mark(atEnd ? total : number)?.getAttribute("aria-current") === "true",
            drawnTurns: turns.length,
            nodes: log?.querySelectorAll("*").length ?? 0,
          }
        }
        let measured = read()
        let peakTurns = measured.drawnTurns
        let peakNodes = measured.nodes
        const ready = () =>
          measured.question &&
          measured.answer &&
          measured.focus &&
          measured.current &&
          measured.drawnTurns < limit.drawnTurns &&
          measured.nodes < limit.nodes
        const deadline = performance.now() + waitMs
        while (!ready() && performance.now() < deadline) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 4))
          measured = read()
          peakTurns = Math.max(peakTurns, measured.drawnTurns)
          peakNodes = Math.max(peakNodes, measured.nodes)
        }
        return { measured, peakTurns, peakNodes }
      },
      { number, navigated, total: TURNS, limit: LIMIT, waitMs: PAIR_WAIT_MS },
    )
    maxDrawnTurns = Math.max(maxDrawnTurns, peakTurns)
    maxNodes = Math.max(maxNodes, peakNodes)
    expect(
      {
        question: measured.question,
        answer: measured.answer,
        focus: measured.focus,
        current: measured.current,
        bounded: measured.drawnTurns < LIMIT.drawnTurns && measured.nodes < LIMIT.nodes,
      },
      `Conversation pair ${number}`,
    ).toEqual({ question: true, answer: true, focus: true, current: true, bounded: true })
  }
  try {
    await page.route("**/*", (route) =>
      new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort(),
    )
    await page.goto(`/app-demo/?moment=now&run=plan-ready&turns=${TURNS}#/task/demo`)
    // A server that starts without its cache reloads the page while it prepares the packages. A
    // script running in the page would break, so nothing is measured before the page has settled.
    await expect(log.getByText(`Question ${TURNS}:`).first()).toBeVisible({ timeout: 60_000 })
    await page.waitForLoadState("networkidle")
    await pair(TURNS)

    const earlier = page.getByRole("button", { name: /^Show \d+ earlier messages$/ })
    let remaining = TURNS * EVENTS_PER_PAIR - INITIAL_EVENTS
    while (remaining > 0) {
      await log.evaluate((node) => {
        node.scrollTop = 0
      })
      await expect(earlier).toHaveText(`Show ${remaining} earlier messages`)
      await earlier.click()
      earlierReads++
      remaining = Math.max(0, remaining - INITIAL_EVENTS)
      if (remaining > 0) await expect(earlier).toHaveText(`Show ${remaining} earlier messages`)
      else await expect(earlier).toHaveCount(0)
      await bounds()
    }
    expect(earlierReads).toBe(13)

    await marks.locator('button[tabindex="0"]').press("Home")
    for (let number = 1; number <= TURNS; number++) {
      await pair(number, true)
      visited.push(number)
      if (number < TURNS) await page.keyboard.press("ArrowDown")
    }
    expect(visited).toEqual(Array.from({ length: TURNS }, (_, index) => index + 1))
    await marks.locator('button[tabindex="0"]').press("Home")
    await pair(1, true)
    await marks.locator('button[tabindex="0"]').press("End")
    await pair(TURNS, true)
    expect(errors).toEqual([])
  } finally {
    const path = test.info().outputPath("conversation-full-history.json")
    await mkdir(test.info().outputDir, { recursive: true })
    await writeFile(
      path,
      JSON.stringify(
        { earlierReads, visitedPairs: visited.length, maxDrawnTurns, maxNodes, errors },
        null,
        2,
      ),
    )
    await test.info().attach("conversation-full-history", {
      path,
      contentType: "application/json",
    })
  }
})
