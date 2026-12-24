import { expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()

const drawn = (page: Page) => page.getByTestId("review-workspace").locator(".rw-host")

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "while an agent builds, Code opens beside its progress, stands still, and takes a comment to it",
  async () => {
    const repo = await tmpRepo()
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    let server: Awaited<ReturnType<typeof startCockpit>> | undefined
    const session = randomUUID()
    const env = {
      CLAUDE_CODE_SESSION_ID: session,
      QUALITYLAYER_SESSION: session,
      QUALITYLAYER_AGENT: "claude-code",
    }
    const file = join(repo.repo, "src", "meter.ts")
    /** The agent's own edit, as its hook reports it. */
    const wrote = async (content: string) => {
      await mkdir(join(file, ".."), { recursive: true })
      await Bun.write(file, content)
      const reported = await repo.run(["hook", "activity"], {
        env,
        input: JSON.stringify({
          session_id: session,
          cwd: repo.repo,
          hook_event_name: "PostToolUse",
          tool_name: "Write",
          tool_use_id: randomUUID(),
          tool_input: { file_path: file, content },
          tool_response: { success: true },
        }),
      })
      expect(reported.code).toBe(0)
    }
    try {
      const trace = await runAgent(repo, "add a --version flag", {
        build: true,
        stopAt: "implement",
        env,
      })
      server = await startCockpit(repo)
      const { tasks } = await server.json("/api/tasks")
      const id = (tasks as { id: string; slug: string }[]).find(
        (task) => task.slug === trace.taskSlug,
      )?.id
      if (!id) throw new Error("Fixture task not read back")
      browser = await chromium.launch({ executablePath: chrome ?? undefined, headless: true })
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
      await page.addLocatorHandler(page.locator('[data-testid="tour"] button.skip'), (button) =>
        button.click(),
      )
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      await page.goto(
        await pairedUrl(
          `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/implement`,
        ),
      )
      const shots = process.env.QUALITYLAYER_CODE_SHOTS
      const shot = async (name: string) => {
        if (shots) await page.screenshot({ path: join(shots, `${name}.png`) })
      }
      await webExpect(page.getByTestId("stage-list")).toBeVisible()
      const before = await page.getByTestId("code-switch").count()

      await wrote("export const limit = 10\nexport const window = 5\n")
      const toCode = page.getByTestId("code-switch").getByRole("button", { name: /^Code · / })
      await webExpect(toCode).toBeVisible({ timeout: 45_000 })
      expect(before).toBe(0)
      await shot("1-progress")
      await toCode.click()
      const workspace = page.getByTestId("review-workspace")
      await webExpect(workspace.getByRole("button", { name: "Progress" })).toBeVisible()
      await workspace.getByTitle("src/meter.ts").first().click()
      await webExpect(drawn(page)).toContainText("limit = 10")

      // The agent writes on: the open lines stay, and a line says what is newer.
      await wrote("export const limit = 20\nexport const window = 5\n")
      const newer = page.getByTestId("newer-version")
      await webExpect(newer).toHaveText("Newer version of 1 file · Show newest", {
        timeout: 45_000,
      })
      await webExpect(drawn(page)).toContainText("limit = 10")
      await shot("2-newer")
      await newer.getByRole("button", { name: "Show newest" }).click()
      await webExpect(drawn(page)).toContainText("limit = 20")
      await webExpect(newer).toHaveCount(0)

      // Viewed, then committed with the same text: still viewed.
      await workspace.getByRole("checkbox", { name: "Mark src/meter.ts viewed" }).check()
      const progress = await page.getByTestId("review-progress").textContent()
      await repo.git(["add", "-A"])
      await repo.git(["commit", "-m", "feat: step 1"])
      await wrote("export const limit = 20\nexport const window = 5\n")
      await Bun.sleep(4_000)
      await webExpect(newer).toHaveCount(0)
      expect(await page.getByTestId("review-progress").textContent()).toBe(progress as string)

      // A comment on a line is stored for the agent outside the App, which takes it between steps.
      const lines = workspace.getByLabel("Ask the agent about lines of src/meter.ts")
      await lines.fill("1")
      await lines.press("Enter")
      const field = page.getByTestId("quick-ask")
      await field.getByRole("textbox").fill("Name this requestLimit.")
      await shot("3-comment")
      await field.getByRole("textbox").press("Enter")
      await webExpect(page.getByTestId("quick-ask-status")).toContainText("Queued")
      const next = await repo.run(["next"], { env })
      expect(JSON.stringify(next.json)).toContain("comments take")
      const taken = await repo.run(["comments", "take"], { env })
      const [comment] = taken.json.comments as { id: string; remark: string; build: object }[]
      expect(comment).toMatchObject({
        remark: "Name this requestLimit.",
        build: { kind: "diff", id: "src/meter.ts", line: 1 },
      })
      await wrote("export const requestLimit = 20\nexport const window = 5\n")
      await repo.run(
        ["comments", "resolve", String(comment?.id), "--answer", "Renamed to requestLimit."],
        { env },
      )
      await webExpect(newer).toBeVisible({ timeout: 45_000 })
      await newer.getByRole("button", { name: "Show newest" }).click()
      const thread = page.getByTestId("comment-thread")
      await webExpect(thread).toContainText("Renamed to requestLimit.")
      await webExpect(thread).toContainText("done")
      await shot("4-answered")
      await workspace.getByRole("button", { name: "Progress" }).click()
      await webExpect(page.getByTestId("review-workspace")).toHaveCount(0)
      expect(errors).toEqual([])
    } finally {
      await browser?.close()
      await server?.kill()
      repo.cleanup()
    }
  },
  240_000,
)
