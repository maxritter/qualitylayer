// Artifacts: what a page says about itself (title, purpose, what changed, the parts to jump to), where a
// task's and a project's artifacts live and how they are listed, the line that keeps them out of git,
// and comments on a spot of an artifact: kept, counted, heard by the agent and resolved.

import { describe, expect, test } from "bun:test"
import { artifactMeta, fillArtifact, labelParts, withMeta } from "../../src/core/artifact/format.ts"
import {
  type ArtifactHome,
  artifactsInPlan,
  commentsHolder,
  createArtifact,
  excludeArtifacts,
  findArtifact,
  listArtifacts,
  showArtifact,
} from "../../src/core/artifact/store.ts"
import { artifactPath } from "../../src/core/docs/visuals.ts"
import {
  addArtifactComment,
  artifactComments,
  putDrafts,
  readComments,
} from "../../src/core/gate/comments.ts"
import { memCtx } from "../helpers/memCtx.ts"

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=1440">
<title>One Page per Step</title>
<meta name="description" content="How the five step documents map to the App">
<meta name="ql:changed" content="Implement, Verify &amp; Review now sit beside their files.">
</head><body>
<section id="t1" data-screen-label="0 The model"><h2>The model</h2></section>
<div data-screen-label="no id here"></div>
<div class="frame" data-screen-label="3 Plan · 03-plan.md" id="e3"></div>
</body></html>`

const taskHome: ArtifactHome = {
  scope: "task",
  dir: "/repo/docs/plans/t",
  runtimeDir: "/fake-home/test/.qualitylayer/projects/p/tasks/t",
}
const projectHome: ArtifactHome = { scope: "project", root: "/repo", repoId: "p" }

describe("what an artifact says about itself", () => {
  test("the title, the purpose, what changed, its width and the labelled parts with an id", () => {
    expect(artifactMeta(PAGE)).toEqual({
      title: "One Page per Step",
      purpose: "How the five step documents map to the App",
      changed: "Implement, Verify & Review now sit beside their files.",
      width: 1440,
      group: null,
      groupFolded: false,
      sections: [
        { label: "0 The model", id: "t1" },
        { label: "3 Plan · 03-plan.md", id: "e3" },
      ],
    })
  })

  test("a page names the heading the page picker lists it under, and whether that group starts closed", () => {
    const grouped = `<title>Quiet Home</title><meta name="ql:group" content="Home &amp; shell">`
    expect(artifactMeta(grouped).group).toBe("Home & shell")
    expect(artifactMeta(grouped).groupFolded).toBe(false)
    const folded = `${grouped}<meta name="ql:group-folded" content="true">`
    expect(artifactMeta(folded).groupFolded).toBe(true)
    expect(
      artifactMeta(`<title>x</title><meta name="ql:group-folded" content="true">`).groupFolded,
    ).toBe(false)
  })

  test("a page without a title is called by its name; a label's number reads apart", () => {
    expect(artifactMeta("<html><body>x</body></html>", "settings-page").title).toBe("Settings page")
    expect(labelParts("3 Plan · 03-plan.md")).toEqual({ n: "3", text: "Plan · 03-plan.md" })
    expect(labelParts("1b Full screen")).toEqual({ n: "1b", text: "Full screen" })
    expect(labelParts("Overview")).toEqual({ n: null, text: "Overview" })
  })

  test("what changed is replaced in place, or added to the head, escaped", () => {
    const once = withMeta(PAGE, "ql:changed", 'The "dashed" lines are bolder')
    expect(artifactMeta(once).changed).toBe('The "dashed" lines are bolder')
    expect(once.match(/ql:changed/g)).toHaveLength(1)
    const bare = withMeta(
      "<html><head><title>x</title></head><body></body></html>",
      "ql:changed",
      "y",
    )
    expect(artifactMeta(bare).changed).toBe("y")
  })

  test("a template gets the name and purpose, and a description when it had none", () => {
    const filled = fillArtifact(
      "<html><head><title>{{TITLE}}</title></head><body></body></html>",
      "Settings",
      "The <new> page",
    )
    expect(artifactMeta(filled)).toMatchObject({ title: "Settings", purpose: "The <new> page" })
  })
})

describe("where artifacts live", () => {
  test("a fence may name a task's artifact, nothing else", () => {
    const fence = (body: string) => ({
      kind: "artifact" as const,
      lang: "artifact",
      body,
      line: 1,
      endLine: 3,
    })
    expect(artifactPath(fence("artifacts/settings.html"))).toEqual({
      path: "artifacts/settings.html",
    })
    expect("error" in artifactPath(fence("../settings.html"))).toBe(true)
    expect("error" in artifactPath(fence("artifacts/sub/settings.html"))).toBe(true)
  })

  test("a new artifact goes into the task's artifacts/ or the project's docs/artifacts/, once", async () => {
    const { ctx, fs } = memCtx()
    const made = await createArtifact(
      ctx,
      taskHome,
      "settings",
      "<title>{{TITLE}}</title>",
      "The settings",
    )
    expect(made.ok && made.data.file).toBe("artifacts/settings.html")
    expect(fs.files.get("/repo/docs/plans/t/artifacts/settings.html")).toContain(
      "<title>Settings</title>",
    )
    const again = await createArtifact(ctx, taskHome, "settings", "", "")
    expect(again.ok).toBe(false)
    const outside = await createArtifact(
      ctx,
      projectHome,
      "onboarding",
      "<title>{{TITLE}}</title>",
      "",
    )
    expect(outside.ok && outside.data.path).toBe("/repo/docs/artifacts/onboarding.html")
    expect((await createArtifact(ctx, projectHome, "Bad Name", "", "")).ok).toBe(false)
  })

  test("artifacts are kept out of git by one line each in the common exclude file", async () => {
    const { ctx, fs } = memCtx()
    await fs.writeFile("/repo/.git/info/exclude", "# git's own\n*.log")
    expect(await excludeArtifacts(ctx, "/repo/.git", "task")).toBe(true)
    expect(await excludeArtifacts(ctx, "/repo/.git", "task")).toBe(false)
    expect(await excludeArtifacts(ctx, "/repo/.git", "project")).toBe(true)
    expect(fs.files.get("/repo/.git/info/exclude")).toBe(
      "# git's own\n*.log\n# QualityLayer: artifacts are personal and stay out of Git\n/docs/plans/*/artifacts/\n# QualityLayer: artifacts are personal and stay out of Git\n/docs/artifacts/\n",
    )
  })

  test("a task lists its artifacts, newest first, with comments and the Plan's one", async () => {
    const { ctx, fs } = memCtx()
    await fs.writeFile("/repo/docs/plans/t/artifacts/one-page.html", PAGE)
    await fs.writeFile("/repo/docs/plans/t/artifacts/the-flow.html", "<title>the-flow</title>")
    await fs.writeFile("/repo/docs/plans/t/artifacts/notes.txt", "not an artifact")
    fs.mtimes.set("/repo/docs/plans/t/artifacts/one-page.html", 2_000)
    fs.mtimes.set("/repo/docs/plans/t/artifacts/the-flow.html", 1_000)
    const comments = [
      { id: "a", doc: "artifacts/one-page.html", quote: "", remark: "x", created: 1 },
      { id: "b", doc: "artifacts/one-page.html", quote: "", remark: "y", created: 2, resolved: 3 },
    ]
    const listed = await listArtifacts(ctx, taskHome, {
      comments,
      plan: "## Interface\n\n```artifact\nartifacts/one-page.html\n```\n",
      thumb: () => "k1",
    })
    expect(
      listed.map((d) => [d.file, d.title, d.comments, d.inPlan ?? false, d.thumb, d.updated]),
    ).toEqual([
      ["artifacts/one-page.html", "One Page per Step", 1, true, "k1", 2_000],
      ["artifacts/the-flow.html", "the-flow", 0, false, "k1", 1_000],
    ])
    expect((await findArtifact(ctx, taskHome, "the-flow"))?.file).toBe("artifacts/the-flow.html")
  })

  test("Artifacts says Shown in the Plan for the artifact the Plan's marker names, and only for it", async () => {
    const { ctx, fs } = memCtx()
    await fs.writeFile("/repo/docs/plans/t/artifacts/orders-options.html", PAGE)
    await fs.writeFile("/repo/docs/plans/t/artifacts/orders.html", PAGE)
    const listed = await listArtifacts(ctx, taskHome, {
      comments: [],
      plan: "<!-- ql:artifact orders -->\n<!-- /ql:artifact -->\n",
    })
    const by = (file: string) => listed.find((d) => d.file === file)
    expect(by("artifacts/orders-options.html")?.inPlan).toBeUndefined()
    expect(by("artifacts/orders.html")).toMatchObject({ inPlan: true })
    expect(artifactsInPlan("").size).toBe(0)
  })

  test("the Plan names its artifact by a fence or by its ql:artifact marker", () => {
    expect([
      ...artifactsInPlan(
        "<!-- ql:artifact settings -->\nSettings\n<!-- /ql:artifact -->\n```artifact\nartifacts/old.html\n```",
      ),
    ]).toEqual(["artifacts/old.html", "artifacts/settings.html"])
  })

  test("artifact show marks it updated now, with what changed", async () => {
    const { ctx, fs, clock } = memCtx()
    await fs.writeFile("/repo/docs/artifacts/a.html", PAGE)
    const entry = await findArtifact(ctx, projectHome, "a")
    if (entry === null) throw new Error("no artifact")
    clock.set(9_000)
    expect(await showArtifact(ctx, entry, "Bolder lines")).toEqual({ updated: 9_000 })
    expect(fs.mtimes.get("/repo/docs/artifacts/a.html")).toBe(9_000)
    const [listed] = await listArtifacts(ctx, projectHome, { comments: [] })
    expect(listed).toMatchObject({ changed: "Bolder lines", updated: 9_000, scope: "project" })
  })
})

describe("comments on an artifact", () => {
  test("a project's artifact takes no new comment: standalone artifact feedback is read-only history", async () => {
    const { ctx } = memCtx()
    const holder = commentsHolder(ctx, projectHome)
    expect(holder.runtimeDir).toBe("/fake-home/test/.qualitylayer/projects/p/artifacts")
    await expect(
      addArtifactComment(ctx, holder, "docs/artifacts/a.html", "Bolder lines", { x: 120, y: 340 }),
    ).rejects.toThrow("Standalone artifact feedback is retired")
    expect(await artifactComments(ctx, holder, "docs/artifacts/a.html")).toEqual([])
  })

  test("saving a document's drafts leaves a task's artifact comments be", async () => {
    const { ctx } = memCtx()
    const holder = commentsHolder(ctx, taskHome)
    await addArtifactComment(ctx, holder, "artifacts/a.html", "Keep me", { x: 1, y: 2 })
    await putDrafts(ctx, holder, "artifacts/a.html", [])
    expect((await readComments(ctx, holder)).map((c) => c.remark)).toEqual(["Keep me"])
  })
})
