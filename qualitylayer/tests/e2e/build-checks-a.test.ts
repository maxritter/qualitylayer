// The second session: from `/ql implement <task>` to `shipped`, in the terminal, from any checkout
// of the repository. No test pushes or calls `gh` for real.
// The suite is split across build*.test.ts files so the runner can run the parts side by side;
// their shared helpers are in tests/helpers/buildSuite.ts.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, unlink } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { openCopyAs } from "../helpers/task-menu.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder, type Rung } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// One scripted walk for the file: each test starts from a copy of one of its stops.
const walk = ladder({ rungs: ["plan", "planned", "implement"] })

let repo: TmpRepo
let app: Cockpit | undefined
afterEach(async () => {
  await app?.kill()
  app = undefined
  repo.cleanup()
})

/** The task as the scripted agent left it at `rung`, in a repository of this test's own. */
async function at(rung: Rung) {
  const walked = await walk.at(rung)
  repo = walked.repo
  return walked.trace
}

const chrome = findChrome()
test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "the App and outside agent reopen exact check evidence after a stale Notes save and a missing projection",
  async () => {
    const trace = await at("implement")
    const folder = taskFolder(repo.repo, trace.taskSlug)
    const notes = join(folder, "agents", "02-implement.md")
    const sidecar = join(folder, "records", "checks.md")
    const legacy = "- T1 · 0123abc · `bun test` · exit 1 · 2.3s"
    const buffer = (await Bun.file(notes).text()).replace(
      "## Notes",
      `## Checks\n\n${legacy}\n\n## Notes`,
    )
    await Bun.write(notes, buffer)
    await Bun.write(
      join(repo.repo, "example.test.ts"),
      'import { test } from "bun:test"\ntest("example", () => {})\n',
    )
    expect((await repo.run(["check", "all"])).json.passed).toBe(true)
    expect(await Bun.file(notes).text()).toBe(buffer)
    expect((await repo.run(["check", "all"])).json.results).toMatchObject([{ reused: true }])
    const initial = await Bun.file(sidecar).text()
    expect(initial).toContain("reused: nothing changed since it passed at")
    expect(initial).toContain(`## Earlier checks\n\n${legacy}`)
    const staleSave = buffer.replace("## Notes\n", "## Notes\n\nAn editor saved its own notes.\n")
    await Bun.write(notes, staleSave)
    expect(await Bun.file(sidecar).text()).toBe(initial)
    await unlink(sidecar)
    const brief = (await repo.run(["brief", "implement"])).json
    expect(JSON.stringify(brief)).toContain("records/checks.md")
    expect(await Bun.file(sidecar).text()).toBe(initial)
    await unlink(sidecar)

    app = await startCockpit(repo)
    const task = ((await app.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
      (item) => item.slug === trace.taskSlug,
    )
    expect(task).toBeDefined()
    const browser = await launchChrome(chrome as string, { window: { width: 1280, height: 900 } })
    try {
      const page = await browser.open(
        `${app.base}/?token=${app.token}#/task/${encodeURIComponent(task?.id ?? "")}`,
      )
      await page.waitFor("document.querySelector('[data-testid=task-view]')")
      if (
        await page.evaluate(
          "document.querySelector('[data-testid=task-view]')?.dataset.rail === 'closed'",
        )
      )
        await page.click('[data-testid="sidebar-button"]')
      await page.click("#rs-tab-files")
      await page.waitFor("document.querySelector('button[data-record-path=\"records/checks.md\"]')")
      await page.click('button[data-record-path="records/checks.md"]')
      await page.waitFor(
        "document.querySelector('[data-testid=record-reader]')?.textContent.includes('Earlier checks')",
      )
      expect(
        await page.evaluate("document.querySelector('[data-testid=record-reader]').textContent"),
      ).toContain("reused: nothing changed")
      expect(await Bun.file(sidecar).text()).toBe(initial)
      expect(await Bun.file(notes).text()).toBe(staleSave)
      expect((await repo.run(["check", "all"])).json.passed).toBe(true)
      await page.waitFor(
        "document.querySelector('[data-testid=record-reader]')?.textContent.split('reused: nothing changed').length === 3",
      )
      const evidence = process.env.QUALITYLAYER_B11_EVIDENCE
      if (evidence) {
        await mkdir(evidence, { recursive: true })
        for (const theme of ["light", "dark"] as const) {
          await page.evaluate(
            `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
          )
          await Bun.write(join(evidence, `checks-reader-${theme}.png`), await page.screenshot())
        }
      }
      await page.click('[data-testid=task-head] [aria-label="Back to the step"]')
      await page.waitFor("document.activeElement?.dataset.recordPath === 'records/checks.md'")
      await page.press("Enter")
      await page.waitFor(
        "document.querySelector('[data-testid=record-reader]')?.textContent.includes('Earlier checks')",
      )
      await page.click('[data-testid=task-head] [aria-label="Back to the step"]')
      await page.click('[data-testid="document-row"][data-step="implement"]')
      await page.waitFor(
        "document.querySelector('[data-testid=doc-reader]') && document.querySelector('[data-testid=task-more]')",
      )
      await page.evaluate(
        "Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })",
      )
      await openCopyAs(page)
      await page.waitFor("document.querySelector('[data-testid=copy-for-agent]')")
      await page.click('[data-testid="copy-for-agent"]')
      await page.waitFor("document.querySelector('[aria-label=\"Text to copy\"]')")
      const copied = await page.evaluate<string>(
        "document.querySelector('[aria-label=\"Text to copy\"]').value",
      )
      expect(copied).toContain("An editor saved its own notes.")
      expect(copied).toContain(legacy)
      expect(copied).toContain("# Checks (records/checks.md)")
      expect(copied).toContain("reused: nothing changed since it passed at")
      expect(copied.split(legacy)).toHaveLength(2)
    } finally {
      await browser.close()
    }
  },
)

describe("build: checks and the build log", () => {
  test("the build log is written when Implement starts, never with the plan", async () => {
    const trace = await at("planned")
    expect(
      await Bun.file(join(taskFolder(repo.repo, trace.taskSlug), "02-implement.md")).exists(),
    ).toBe(false)
    // The build session writes the cards. Since 12.9 (098a48754) workflow records are committed
    // only by the person's choice: the log reaches no commit, with the Plan or otherwise.
    await runAgent(repo, "", { build: true, stopAt: "implement" })
    const committed = (await repo.git(["log", "--all", "--name-only", "--format="])).split("\n")
    expect(committed).not.toContain(`docs/plans/${trace.taskSlug}/02-implement.md`)
    const folder = taskFolder(repo.repo, trace.taskSlug)
    const log = await Bun.file(join(folder, "agents", "02-implement.md")).text()
    expect(log).toContain("## Notes")
    expect(log).not.toContain("## Checks")
    expect(log).not.toContain("## Checkpoints")
    // The people's file holds neither the notes nor the checks.
    const people = await Bun.file(join(folder, "02-implement.md")).text()
    for (const heading of ["## Notes", "## Checks", "## Delivered"])
      expect(people).not.toContain(heading)
    // Verify's record is its own file, written when Verify starts.
    expect(log).not.toContain("## Verification")
    expect(
      await Bun.file(join(taskFolder(repo.repo, trace.taskSlug), "03-verify.md")).exists(),
    ).toBe(false)
  })

  test("check runs only what the approved Plan names, and records it", async () => {
    const trace = await at("implement")
    await mkdir(join(repo.repo, "tests"), { recursive: true })
    await Bun.write(
      join(repo.repo, "tests", "cli.test.ts"),
      'import { test } from "bun:test"\n\ntest("cli", () => {})\n',
    )
    const slice = await repo.run(["check", "slice", "2"])
    expect(slice.json).toMatchObject({ ok: true, scope: "slice 2", passed: true })
    const card = await repo.run(["check", "task", "t2"])
    expect(card.json).toMatchObject({ ok: true, scope: "T2", passed: true })
    expect((await repo.run(["check", "slice", "9"])).json.ok).toBe(false)
    expect((await repo.run(["check", "sideways"])).json.ok).toBe(false)
    // An agent's edit of an approved command is not run by QualityLayer.
    const details = join(taskFolder(repo.repo, trace.taskSlug), "agents", "01-plan.md")
    await Bun.write(
      details,
      (await Bun.file(details).text()).replace(
        "**Project checks:** `bun test`",
        "**Project checks:** `bun test` · `touch pwned`",
      ),
    )
    const all = await repo.run(["check", "all"])
    expect(all.json.run_yourself).toEqual(["touch pwned"])
    expect(await Bun.file(join(repo.repo, "pwned")).exists()).toBe(false)
    const log = await Bun.file(
      join(taskFolder(repo.repo, trace.taskSlug), "records", "checks.md"),
    ).text()
    expect(log).toContain("`touch pwned` · not run by QualityLayer: changed after approval")
  })

  // An expired token or a refused connection says nothing about the code: the record says
  // "environment", the command runs once more, and the reply says how to report it.
  test("check is refused before the Plan is approved", async () => {
    await at("plan")
    const refused = await repo.run(["check", "all"])
    expect(refused.json.ok).toBe(false)
    expect(String((refused.json.error as { message: string }).message)).toContain(
      "checks run once the Plan is approved",
    )
  })
})
