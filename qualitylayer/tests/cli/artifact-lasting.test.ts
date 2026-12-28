// `qualitylayer artifact` and lasting artifacts, through the real binary: `artifact new --on` drafts on a
// lasting artifact of the project (a copy that remembers where it came from), `--folder` starts a
// multi-file draft, `artifact keep` makes a draft a lasting artifact (or keeps it only on this computer),
// `artifact list` shows the project's lasting artifacts, and `--page` picks a page of a folder artifact for
// `artifact show` and `artifact shot`.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome } from "../../src/server/render.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(() => {
  repo?.cleanup()
})

const page = (title: string, body = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>\n`
const ARTIFACTS = ".qualitylayer/artifacts"

/** A repository with the App Model kept as a lasting artifact, and a task that has reached the Plan. */
async function withTask() {
  repo = await tmpRepo()
  repo.env.CLAUDE_CODE_SESSION_ID = "artifact-lasting-fixture"
  await Bun.write(
    join(repo.repo, ARTIFACTS, "app-model", "artifact.json"),
    `${JSON.stringify({ v: 1, title: "App Model", purpose: "Every screen." })}\n`,
  )
  await Bun.write(join(repo.repo, ARTIFACTS, "app-model", "index.html"), page("Home"))
  await Bun.write(
    join(repo.repo, ARTIFACTS, "app-model", "settings.html"),
    page("Settings", '<link rel="stylesheet" href="style.css">'),
  )
  await Bun.write(join(repo.repo, ARTIFACTS, "app-model", "style.css"), "body { color: black }\n")
  await Bun.write(join(repo.repo, ARTIFACTS, "broken", "artifact.json"), "{nope")
  const trace = await runAgent(repo, "add a settings page", { stopAt: "plan", ui: true })
  return { dir: taskFolder(repo.repo, trace.taskSlug), slug: trace.taskSlug }
}

describe("artifact new --on", () => {
  test("an explicit title still intentionally changes only the copied entry", async () => {
    const { dir } = await withTask()
    const made = await repo.run([
      "artifact",
      "new",
      "renamed-copy",
      "--on",
      "app-model/settings",
      "--title",
      "Grouped settings",
    ])
    expect(made.json.ok).toBe(true)
    expect(await Bun.file(join(dir, "artifacts/renamed-copy/settings.html")).text()).toContain(
      "<title>Grouped settings</title>",
    )
    expect(await Bun.file(join(repo.repo, ARTIFACTS, "app-model/settings.html")).text()).toContain(
      "<title>Settings</title>",
    )
  })

  test("a page of a lasting artifact becomes a draft that says where it came from", async () => {
    const { dir, slug } = await withTask()
    const made = await repo.run([
      "artifact",
      "new",
      "settings-groups",
      "--on",
      "app-model/settings",
      "--purpose",
      "Settings with groups",
      "--task",
      slug,
    ])
    expect(made.json, JSON.stringify(made.json)).toMatchObject({
      ok: true,
      scope: "task",
      task: slug,
      artifact: "settings-groups",
      file: "artifacts/settings-groups/settings.html",
      draft_on: { artifact: "app-model", page: "settings.html" },
      fence: "```artifact\nartifacts/settings-groups/settings.html\n```",
    })
    // The page and the stylesheet it uses.
    expect((made.json.copied as string[]).sort()).toEqual(["settings.html", "style.css"])
    expect(String(made.json.message)).toContain("qualitylayer artifact show settings-groups")
    expect(String(made.json.message)).toContain("App Model")
    const draft = join(dir, "artifacts", "settings-groups")
    const html = await Bun.file(join(draft, "settings.html")).text()
    expect(html).toContain("<title>Settings</title>")
    expect(html).toContain('<meta name="description" content="Settings with groups">')
    const config = JSON.parse(await Bun.file(join(draft, "artifact.json")).text())
    expect(config.draftOn).toMatchObject({ artifact: "app-model", page: "settings.html" })
    expect(Object.keys(config.draftOn.base).sort()).toEqual(["settings.html", "style.css"])
    // Copied artifacts stay out of git, like every draft.
    expect(await repo.git(["check-ignore", join(draft, "settings.html")])).toContain("settings")
  })

  test("several pages, comma-separated, land in one draft; a missing page writes nothing", async () => {
    const { dir } = await withTask()
    const refused = await repo.run([
      "artifact",
      "new",
      "both-pages",
      "--on",
      "app-model/index,missing",
    ])
    expect(refused.json.ok).toBe(false)
    expect(await Bun.file(join(dir, "artifacts/both-pages/index.html")).exists()).toBe(false)
    const made = await repo.run([
      "artifact",
      "new",
      "both-pages",
      "--on",
      "app-model/index,settings",
    ])
    expect(made.json.ok, JSON.stringify(made.json)).toBe(true)
    expect(made.json.file).toBe("artifacts/both-pages/index.html")
    expect((made.json.copied as string[]).sort()).toEqual([
      "index.html",
      "settings.html",
      "style.css",
    ])
  })

  test("without a page it copies the whole artifact, files included", async () => {
    const { dir } = await withTask()
    const made = await repo.run(["artifact", "new", "app-redo", "--on", "app-model"])
    expect(made.json.ok, JSON.stringify(made.json)).toBe(true)
    expect(made.json.file).toBe("artifacts/app-redo/index.html")
    expect((made.json.copied as string[]).sort()).toEqual([
      "index.html",
      "settings.html",
      "style.css",
    ])
    expect(await Bun.file(join(dir, "artifacts", "app-redo", "style.css")).text()).toBe(
      "body { color: black }\n",
    )
    expect(await Bun.file(join(dir, "artifacts", "app-redo", "index.html")).text()).toBe(
      await Bun.file(join(repo.repo, ARTIFACTS, "app-model", "index.html")).text(),
    )
    // It lists with the draft's pages and what it drafts on; the project's lasting artifacts come with it.
    const listed = await repo.run(["artifact", "list"])
    const mine = (
      listed.json.task_artifacts as {
        name: string
        pages: string[]
        draft_on: { artifact: string }
      }[]
    ).find((d) => d.name === "app-redo")
    expect(mine?.pages).toEqual(["index.html", "settings.html"])
    expect(mine?.draft_on.artifact).toBe("app-model")
    const lasting = listed.json.lasting_artifacts as Record<string, unknown>[]
    expect(lasting.map((d) => d.name)).toEqual(["app-model", "broken"])
    expect(lasting[0]).toMatchObject({
      name: "app-model",
      title: "App Model",
      purpose: "Every screen.",
      entry: "index.html",
      pages: ["index.html", "settings.html"],
      // The form a Plan marker takes, beside the file's own path.
      marker: ".qualitylayer/artifacts/app-model/index.html",
    })
    expect(lasting[1]).toMatchObject({ name: "broken", broken: true })
    expect(String(lasting[1]?.reason)).toContain("JSON")
  })

  test("names the problem when it cannot draft on what was asked", async () => {
    await withTask()
    const ghost = await repo.run(["artifact", "new", "x", "--on", "ghost"])
    expect(ghost.json.ok).toBe(false)
    expect((ghost.json.error as { message: string }).message).toContain("ghost")
    const nopage = await repo.run(["artifact", "new", "x", "--on", "app-model/nowhere"])
    expect((nopage.json.error as { message: string }).message).toContain("no page nowhere.html")
    const bare = await repo.run(["artifact", "new", "x", "--on"])
    expect((bare.json.error as { message: string }).message).toContain(
      "--on <artifact>[/<page>[,<page>…]]",
    )
    const wire = await repo.run(["artifact", "new", "x", "--on", "app-model", "--wire"])
    expect((wire.json.error as { message: string }).message).toContain("--wire")
    const project = await repo.run(["artifact", "new", "x", "--on", "app-model", "--project"])
    expect(project.json).toMatchObject({
      ok: true,
      scope: "project",
      file: "docs/artifacts/x/index.html",
    })
    expect((await repo.run(["artifact", "new", "x", "--on", "app-model"])).json.ok).toBe(true)
    const again = await repo.run(["artifact", "new", "x", "--on", "app-model"])
    expect((again.json.error as { message: string }).message).toContain("already exists")
  })

  test("outside a task --on creates a personal project copy without a workflow", async () => {
    repo = await tmpRepo()
    await Bun.write(
      join(repo.repo, ARTIFACTS, "app-model", "artifact.json"),
      `${JSON.stringify({ v: 1, title: "App Model", purpose: "" })}\n`,
    )
    await Bun.write(join(repo.repo, ARTIFACTS, "app-model", "index.html"), page("Home"))
    const copied = await repo.run(["artifact", "new", "x", "--on", "app-model"])
    expect(copied.json).toMatchObject({
      ok: true,
      scope: "project",
      file: "docs/artifacts/x/index.html",
    })
    expect((await repo.run(["status"])).json.task).toBeNull()
    // The project's lasting artifacts are still listed.
    const listed = await repo.run(["artifact", "list"])
    expect((listed.json.lasting_artifacts as { name: string }[]).map((d) => d.name)).toEqual([
      "app-model",
    ])
    // A draft of the same name comes first; its path names the lasting one.
    await repo.run(["artifact", "new", "app-model"])
    const checked = async (name: string) => (await repo.run(["artifact", "check", name])).stdout
    expect(await checked("app-model")).toContain("docs/artifacts/app-model.html")
    expect(await checked(`${ARTIFACTS}/app-model`)).toContain(`${ARTIFACTS}/app-model/index.html`)
  })
})

describe("artifact new --folder", () => {
  test("starts a folder with an index.html to draw in, and show and shot take --page", async () => {
    const { dir } = await withTask()
    const made = await repo.run(["artifact", "new", "board", "--folder", "--purpose", "A flow"])
    expect(made.json, JSON.stringify(made.json)).toMatchObject({
      ok: true,
      scope: "task",
      file: "artifacts/board/index.html",
      fence: "```artifact\nartifacts/board/index.html\n```",
    })
    expect(String(made.json.message)).toMatch(/pages/)
    const html = await Bun.file(join(dir, "artifacts", "board", "index.html")).text()
    expect(html).toContain("<title>Board</title>")
    expect(html).toContain('<meta name="description" content="A flow">')
    expect((await repo.run(["artifact", "new", "board", "--folder"])).json.ok).toBe(false)
    expect((await repo.run(["artifact", "new", "board"])).json.ok).toBe(false)

    await Bun.write(join(dir, "artifacts", "board", "second.html"), page("Second"))
    const shown = await repo.run([
      "artifact",
      "show",
      "board",
      "--page",
      "second",
      "--changed",
      "two",
    ])
    expect(shown.json, JSON.stringify(shown.json)).toMatchObject({
      ok: true,
      artifact: "board",
      file: "artifacts/board/second.html",
      page: "second.html",
    })
    expect(await Bun.file(join(dir, "artifacts", "board", "second.html")).text()).toContain(
      '<meta name="ql:changed" content="two">',
    )
    expect(await Bun.file(join(dir, "artifacts", "board", "index.html")).text()).not.toContain(
      "ql:changed",
    )
    const entry = await repo.run(["artifact", "show", "board"])
    expect(entry.json.file).toBe("artifacts/board/index.html")
    const nopage = await repo.run(["artifact", "show", "board", "--page", "nope"])
    expect((nopage.json.error as { message: string }).message).toContain(
      "board has no page nope.html (it has index.html, second.html)",
    )
    // An artifact that is one page has no pages to choose from.
    await repo.run(["artifact", "new", "single"])
    const single = await repo.run(["artifact", "show", "single", "--page", "x"])
    expect((single.json.error as { message: string }).message).toContain("one page")
    // The page is checked before any picture is drawn.
    const shot = await repo.run(["artifact", "shot", "board", "--page", "nope"], {
      env: { QUALITYLAYER_CHROME: "none" },
    })
    expect((shot.json.error as { message: string }).message).toContain("no page nope.html")
    const bare = await repo.run(["artifact", "show", "board", "--page"])
    expect((bare.json.error as { message: string }).message).toContain("--page")
  })

  test.skipIf(findChrome((n) => process.env[n]) === null)(
    "artifact shot draws the page it was given, named after it",
    async () => {
      const { dir } = await withTask()
      await repo.run(["artifact", "new", "board", "--folder"])
      await Bun.write(join(dir, "artifacts", "board", "second.html"), page("Second", "<p>Two</p>"))
      const shot = await repo.run([
        "artifact",
        "shot",
        "board",
        "--page",
        "second",
        "--width",
        "600",
      ])
      expect(shot.json, JSON.stringify(shot.json)).toMatchObject({ ok: true, page: "second.html" })
      expect(String(shot.json.picture)).toMatch(/board-second-light-600\.png$/)
      expect(await Bun.file(String(shot.json.picture)).exists()).toBe(true)
    },
  )
})

describe("artifact keep", () => {
  test("a folder draft becomes a lasting artifact of the project, in the repository", async () => {
    const { dir } = await withTask()
    await repo.run(["artifact", "new", "add-project", "--folder", "--purpose", "Two steps"])
    await Bun.write(join(dir, "artifacts", "add-project", "second.html"), page("Name and color"))
    const kept = await repo.run([
      "artifact",
      "keep",
      "add-project",
      "--title",
      "Add a project",
      "--purpose",
      "Choose a folder, then name it.",
    ])
    expect(kept.json, JSON.stringify(kept.json)).toMatchObject({
      ok: true,
      name: "add-project",
      where: "repository",
      path: `${ARTIFACTS}/add-project`,
    })
    expect(String(kept.json.message)).toContain("--on add-project")
    expect(String(kept.json.message)).toContain("this task's changes and pull request")
    const lasting = join(repo.repo, ARTIFACTS, "add-project")
    expect(await Bun.file(join(lasting, "second.html")).exists()).toBe(true)
    expect(JSON.parse(await Bun.file(join(lasting, "artifact.json")).text())).toMatchObject({
      v: 1,
      title: "Add a project",
      purpose: "Choose a folder, then name it.",
      entry: "index.html",
    })
    // It is the project's artifact now, and the draft in the task stays as it is.
    const listed = await repo.run(["artifact", "list"])
    expect((listed.json.lasting_artifacts as { name: string }[]).map((d) => d.name)).toContain(
      "add-project",
    )
    expect(await Bun.file(join(dir, "artifacts", "add-project", "index.html")).exists()).toBe(true)
    // The name is taken; nothing is overwritten.
    const again = await repo.run(["artifact", "keep", "add-project"])
    expect(again.json.ok).toBe(false)
    expect((again.json.error as { message: string }).message).toContain("already exists")
  })

  test("a single page keeps its own title and purpose, or only on this computer", async () => {
    const { dir } = await withTask()
    await repo.run(["artifact", "new", "sketch", "--purpose", "The first sketch"])
    const mac = await repo.run(["artifact", "keep", "sketch", "--only-here"])
    expect(mac.json, JSON.stringify(mac.json)).toMatchObject({
      ok: true,
      name: "sketch",
      where: "mac",
      path: "docs/artifacts/sketch.html",
    })
    const html = await Bun.file(join(repo.repo, "docs", "artifacts", "sketch.html")).text()
    expect(html).toContain("<title>Sketch</title>")
    expect(html).toContain('<meta name="description" content="The first sketch">')
    // git sees nothing of an artifact kept only here.
    expect(await repo.git(["status", "--porcelain", "docs/artifacts"])).toBe("")
    expect(await Bun.file(join(dir, "artifacts", "sketch.html")).exists()).toBe(true)
    const kept = await repo.run(["artifact", "keep", "sketch"])
    expect(kept.json.ok, JSON.stringify(kept.json)).toBe(true)
    expect(
      JSON.parse(await Bun.file(join(repo.repo, ARTIFACTS, "sketch", "artifact.json")).text()),
    ).toMatchObject({ title: "Sketch", purpose: "The first sketch", entry: "index.html" })
    expect((await repo.run(["artifact", "keep", "ghost"])).json.ok).toBe(false)
  })

  test("a project draft kept without a task names a commit, not a task's pull request", async () => {
    repo = await tmpRepo()
    expect((await repo.run(["artifact", "new", "sketch"])).json.scope).toBe("project")
    const kept = await repo.run(["artifact", "keep", "sketch"])
    expect(kept.json, JSON.stringify(kept.json)).toMatchObject({ ok: true, where: "repository" })
    const message = String(kept.json.message)
    expect(message).toContain("when the person commits it")
    expect(message.replace("every task of the project", "")).not.toContain("task")
  })
})

describe("the usage lines", () => {
  test("name the new flags and commands", async () => {
    repo = await tmpRepo()
    const usage = await repo.run(["artifact"])
    expect(usage.json.ok).toBe(false)
    const message = (usage.json.error as { message: string }).message
    for (const part of [
      "--on <artifact>[/<page>[,<page>…]]",
      "--folder",
      "artifact keep <name> [--only-here]",
      "artifact show <name> [--project] [--task <slug>] [--page <page>]",
      "artifact shot <name> [--page <page>]",
    ])
      expect(message).toContain(part)
  })
})
