// `artifact check` on a task's draft of a lasting artifact checks every page the draft changed;
// `--page` narrows it to one. A green check that skipped the changed page would be false evidence.

import { expect, test } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { realCtx } from "../../src/ctx.ts"
import { config, denyArtifactFixtureHttp, page, world } from "../helpers/lastingWorld.ts"

const MODEL = ".qualitylayer/artifacts/app-model"
const valid = (title: string) => page(title).replace("<html>", '<html lang="en">')

test("a draft's check covers each page it changed, and --page narrows it", async () => {
  const w = await world({ offline: true })
  try {
    const repo = await w.repo("changed-pages")
    await repo.write({
      [`${MODEL}/artifact.json`]: config({ entry: "index.html" }),
      [`${MODEL}/index.html`]: valid("Home"),
      [`${MODEL}/settings.html`]: valid("Settings"),
      [`${MODEL}/detail.html`]: valid("Details"),
    })
    await repo.commit("App Model")
    const task = await repo.task("regroup the settings")
    // The session's task, as the binary's `--task` or a bound session gives it.
    const ctx = realCtx({
      cwd: repo.dir,
      env: {
        HOME: join(w.root, "home"),
        QUALITYLAYER_HOME: w.home,
        PATH: process.env.PATH ?? "",
        QUALITYLAYER_CHROME: "none",
        QUALITYLAYER_TASK: task.slug,
      },
    })
    denyArtifactFixtureHttp(ctx)
    const made = await artifactCmd(ctx, ["new", "redo", "--on", "app-model"])
    expect(made.ok, JSON.stringify(made)).toBe(true)
    expect(made.ok && (made.data as { scope: string }).scope).toBe("task")
    const check = async (...flags: string[]) => {
      const checked = await artifactCmd(ctx, ["check", "redo", ...flags])
      if (!checked.ok) throw new Error(checked.error.message)
      return checked.data as {
        valid: boolean
        page?: string
        pages?: { page: string; valid: boolean; sections: { id: string }[] }[]
        findings: { page?: string; rule: string }[]
      }
    }
    const draft = join(task.dir, "artifacts", "redo")
    const edit = async (file: string, id: string) => {
      const html = await readFile(join(draft, file), "utf8")
      await writeFile(
        join(draft, file),
        html.replace("<body>", `<body><section id="${id}" data-screen-label="${id}">New</section>`),
      )
    }

    // Nothing changed yet: the entry page, as before.
    expect((await check()).page).toBe("index.html")

    // One changed page is the page checked, in the single page's shape.
    await edit("settings.html", "groups")
    const one = await check()
    expect(one.page).toBe("settings.html")
    expect(one.pages).toBeUndefined()

    // Two changed pages are both checked; the untouched entry page is not.
    await edit("detail.html", "more")
    const both = await check()
    expect(both.pages?.map((each) => each.page).sort()).toEqual(["detail.html", "settings.html"])
    expect(both.pages?.find((each) => each.page === "detail.html")?.sections).toEqual([
      expect.objectContaining({ id: "more" }),
    ])
    expect(both.valid).toBe(true)

    // A finding on one changed page fails the whole check and names its page.
    await writeFile(
      join(draft, "detail.html"),
      (await readFile(join(draft, "detail.html"), "utf8")).replace(
        "</body>",
        '<img src="https://example.com/x.png" alt="x"></body>',
      ),
    )
    const broken = await check()
    expect(broken.valid).toBe(false)
    expect(broken.findings.filter((finding) => finding.rule === "local-assets")).toEqual([
      expect.objectContaining({ page: "detail.html" }),
    ])

    // --page narrows the check to the page named.
    expect((await check("--page", "index")).page).toBe("index.html")
  } finally {
    await w.cleanup()
  }
})
