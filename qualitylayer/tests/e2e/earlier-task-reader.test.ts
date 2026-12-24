import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, symlinkSync } from "node:fs"
import { dirname, join } from "node:path"
import { resolveRepo, taskDir, taskRuntimeDir } from "../../src/core/paths.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { type Fs, realCtx } from "../../src/ctx.ts"
import { filesIn } from "../../src/files.ts"
import { TOUR_CONTENT_REVISION } from "../../src/ui/tour/session.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const skip = chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"
const PLAN = "The earlier Plan stays as written."
const AGENT_NOTE = "The earlier agent's note stays as written."

async function hashes(fs: Fs, dir: string) {
  if (!(await fs.exists(dir))) return null
  return Object.fromEntries(
    (await filesIn(fs, dir, true)).map((name) => [
      name,
      createHash("sha256")
        .update(readFileSync(join(dir, name)))
        .digest("hex"),
    ]),
  )
}

test.skipIf(skip)(
  "the compiled App lists and reads earlier people and agent documents without changing the task",
  async () => {
    if (!chrome) throw new Error("The earlier task Reader check requires Chromium")
    const world = await tmpRepo()
    const ctx = realCtx({ env: world.env, cwd: world.repo })
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw new Error("Fixture repo resolution failed")
    const examples = [
      {
        slug: "2026-01-01-seven-step-archive",
        title: "Earlier seven-step archive",
        layout: "seven",
        files: {
          "02-research.md": "# Research\n\nA fixture finding.\n",
          "03-plan.md": `# Plan\r\n\r\n${PLAN}\r\n`,
          "04-outline.md": "# Outline\n\nThe original sequence.\n",
          "05-implement.md": "# Implement\n\nThe original build.\n",
          "06-verify.md": "# Verify\n\nThe original check.\n",
          "07-review.md": "# Review\n\nThe original review.\n",
        },
      },
      {
        slug: "2026-01-02-two-file-archive",
        title: "Earlier two-file archive",
        layout: "two-file",
        files: {
          "03-plan.md": "# Plan\n\nThe people's copy.\n",
          "agents/03-plan.md": `# Plan notes\n\n${AGENT_NOTE}\n`,
        },
      },
      {
        slug: "2026-01-03-pages-archive",
        title: "Earlier pages archive",
        layout: "pages",
        files: {
          "02-plan.md": "# Plan\n\nThe earlier Pages plan.\n",
          "04-verify.md": "# Verify\n\nThe earlier Pages verification.\n",
          "agent/01-discuss-details.md": "# Details\n\nThe historical agent record.\n",
        },
      },
    ] as const
    await registerProject(ctx, repo.data)
    const docSets: {
      dir: string
      runtime: string
      title: string
      id: string
      files: Record<string, string>
    }[] = []
    for (const example of examples) {
      const dir = taskDir(world.repo, example.slug)
      const runtime = taskRuntimeDir(ctx, repo.data.id, example.slug)
      const files = {
        "01-discuss.md": `---\ntitle: ${example.title}\ntype: feature\nlayout: ${example.layout}\nstage: plan\n---\n\n# Initial discussion\n`,
        ...example.files,
      }
      for (const [name, value] of Object.entries(files)) {
        const path = join(dir, name)
        mkdirSync(dirname(path), { recursive: true })
        await Bun.write(path, value)
      }
      // A historical gate receipt must not become actionable or be marked as shown by a read.
      mkdirSync(runtime, { recursive: true })
      await Bun.write(
        join(runtime, "gate.json"),
        JSON.stringify({
          id: "historical",
          target: "final",
          revision: "old",
          opened: 1,
          decision: "pending",
        }),
      )
      docSets.push({
        title: example.title,
        dir,
        runtime,
        files,
        id: `${repo.data.id}~${example.slug}`,
      })
    }
    const [seven, two] = docSets
    if (!seven || !two) throw new Error("The earlier task fixtures were not created")
    if (process.platform !== "win32") {
      const outside = join(world.repo, "outside-fixture.md")
      await Bun.write(outside, "Outside the task.\n")
      symlinkSync(outside, join(seven.dir, "08-outside.md"))
      symlinkSync(outside, join(two.dir, "agents", "07-review.md"))
      const outsideFolder = join(world.repo, "outside-agent")
      mkdirSync(outsideFolder)
      await Bun.write(join(outsideFolder, "01-discuss-details.md"), "Outside the task.\n")
      await Bun.write(join(outsideFolder, "07-review.md"), "Outside the task.\n")
      symlinkSync(outsideFolder, join(seven.dir, "agent"), "dir")
      symlinkSync(outsideFolder, join(seven.dir, "agents"), "dir")
    }
    const snapshot = async () => ({
      tasks: await Promise.all(
        docSets.map(async ({ dir, runtime }) => ({
          docs: await hashes(ctx.fs, dir),
          runtime: await hashes(ctx.fs, runtime),
        })),
      ),
      viewing: await hashes(ctx.fs, join(ctx.home, "viewing")),
    })
    const before = await snapshot()
    const server = await startCockpit(world)
    const browser = await chromium.launch({ executablePath: chrome })
    try {
      for (const { id, files } of docSets) {
        const detail = (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
          earlier: boolean
          gate: object | null
          docs: { name: string; exists: boolean; approved: boolean }[]
          agents: string[]
        }
        expect(detail.earlier).toBe(true)
        expect(detail.gate).toBeNull()
        expect(detail.docs.map((file) => file.name)).toEqual(Object.keys(files).sort())
        expect(detail.docs.every((file) => file.exists && !file.approved)).toBe(true)
        expect(detail.agents).toEqual(
          Object.keys(files)
            .filter((name) => name.startsWith("agents/"))
            .map((name) => name.slice("agents/".length)),
        )
        for (const [name, value] of Object.entries(files)) {
          const doc = await server.json(
            `/api/tasks/${encodeURIComponent(id)}/doc/${encodeURIComponent(name)}`,
          )
          expect(doc.markdown).toBe(value)
        }
      }
      if (process.platform !== "win32") {
        for (const [id, name] of [
          [seven.id, "08-outside.md"],
          [seven.id, "agent/01-discuss-details.md"],
          [seven.id, "agents/07-review.md"],
          [two.id, "agents/07-review.md"],
        ] as const) {
          const outside = await server.api(
            `/api/tasks/${encodeURIComponent(id)}/doc/${encodeURIComponent(name)}`,
          )
          expect(outside.ok).toBe(false)
          expect(await outside.text()).not.toContain("Outside the task.")
        }
      }
      for (const [width, height, target, file, content] of [
        [1440, 900, seven, "03-plan.md", PLAN],
        [1024, 720, two, "agents/03-plan.md", AGENT_NOTE],
      ] as const) {
        const page = await browser.newPage({ viewport: { width, height } })
        page.setDefaultTimeout(45_000)
        const errors: string[] = []
        const changed: string[] = []
        page.on("pageerror", (error) => errors.push(error.message))
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(message.text())
        })
        page.on("request", (request) => {
          const path = new URL(request.url()).pathname
          if (
            request.method() !== "GET" &&
            ((path.startsWith("/api/tasks/") && !path.endsWith("/viewing")) ||
              path.startsWith("/api/agent-runs"))
          )
            changed.push(`${request.method()} ${path}`)
        })
        await page.route(/^https?:\/\//, (route) =>
          new URL(route.request().url()).origin === server.base
            ? route.continue()
            : route.abort("internetdisconnected"),
        )
        await page.addInitScript((revision) => {
          if (window === window.top) localStorage.setItem("ql-tour-content-revision-v1", revision)
        }, TOUR_CONTENT_REVISION)
        await page.goto(await pairedUrl(`${server.base}/?token=${server.token}&in=app#/`))
        await webExpect(page.getByTestId("shell")).toBeVisible()
        const showList = page.getByRole("button", { name: /^Show the task list/ })
        if (await showList.isVisible()) await showList.click()
        const sidebar = page.getByTestId("sidebar")
        await sidebar.getByRole("button", { name: "Show shipped 3", exact: true }).click()
        await sidebar.getByRole("button", { name: new RegExp(target.title) }).click()
        await webExpect(page.getByTestId("earlier-banner")).toContainText("It cannot be continued")
        await webExpect(page.getByRole("navigation", { name: "The task’s steps" })).toHaveCount(0)
        const files = page.getByRole("tab", { name: "Files", exact: true })
        if (!(await files.isVisible()))
          await page.getByRole("button", { name: "Show the sidebar", exact: true }).click()
        await files.click()
        const pane = page.getByTestId("files-tab")
        await webExpect(pane.getByTestId("document-row")).toHaveCount(
          Object.keys(target.files).length,
        )
        await pane.getByRole("button", { name: new RegExp(`${file.replace(".", "\\.")}$`) }).click()
        await webExpect(page.getByTestId("document-workspace")).toHaveAttribute(
          "data-full-size",
          "true",
        )
        await webExpect(page.getByTestId("doc-reader")).toContainText(content)
        await webExpect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0)
        const proof = process.env.QUALITYLAYER_EARLIER_TASK_PROOF_DIR
        if (proof) {
          mkdirSync(proof, { recursive: true })
          await page.screenshot({ path: join(proof, `earlier-reader-${width}.png`) })
        }
        expect(errors).toEqual([])
        expect(changed).toEqual([])
        await page.close()
      }
      const after = await snapshot()
      expect(after).toEqual(before)
      const proof = process.env.QUALITYLAYER_EARLIER_TASK_PROOF_DIR
      if (proof)
        await Bun.write(
          join(proof, "CONTENT-HASHES.json"),
          JSON.stringify({ before, after }, null, 2),
        )
    } finally {
      await browser.close()
      await server.kill()
      world.cleanup()
    }
  },
)
